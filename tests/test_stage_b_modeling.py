import pytest
from studio_core import ledger
from studio_core.contracts import CompareCase, PinRequest, ResolveRequest, RunRequest
from studio_core.formulas import compile_formula, compile_formula_detailed
from studio_core.modeling import MAX_ELASTICITY_ASSUMPTIONS, Model, pin
from studio_core.views import resolve, show_project
from studio_core.workspace import Workspace, json_bytes

MODEL = "models/operating/model.json"


@pytest.fixture
def project(tmp_path):
    workspace = Workspace(tmp_path)
    workspace.init({"slug": "topic", "project_id": "project-id"})
    return workspace.project("topic")


def model(project, **content):
    project.put(MODEL, content)
    return Model(project, "operating")


def values(run, key):
    return run["outputs"][key]["value"]


def test_reversed_operating_dependencies_and_one_period_cycle(project):
    periods = ["2024A", "2025A", "2026E", "2027E", "2028E"]
    engine = model(
        project,
        calendar={"period_ids": periods, "actual_through": "2025A"},
        assumptions=[{"id": "guide", "unit": "%", "default_value": 30}],
        nodes=[
            {"id": "revenue", "actuals": "100", "forecast": "200"},
            {"id": "gross_profit", "actuals": "40", "forecast": "revenue * gross_margin"},
            {
                "id": "gross_margin",
                "unit": "%",
                "actuals": "gross_profit / revenue",
                "forecast": "guide",
                "period_expressions": {"2027E": "gross_profit / revenue"},
            },
            {"id": "healthy", "expression": "revenue + 1"},
        ],
    )
    result = engine.run(RunRequest())
    assert values(result, "gross_margin") == dict(zip(periods, [40, 40, 30, None, 30], strict=True))
    assert values(result, "gross_profit") == dict(zip(periods, [40, 40, 60, None, 60], strict=True))
    assert values(result, "healthy") == dict(zip(periods, [101, 101, 201, 201, 201], strict=True))
    assert {(d["code"], d["node_id"], d["period_id"]) for d in result["diagnostics"]} == {
        ("cycle_detected", "gross_profit", "2027E"),
        ("cycle_detected", "gross_margin", "2027E"),
    }
    assert engine.orders[0] is engine.orders[1]
    assert engine.orders[2] is engine.orders[4]
    graph = result["graph"]
    pair = [
        edge
        for edge in graph["edges"]
        if {edge["source"], edge["target"]} == {"gross_margin", "gross_profit"}
    ]
    assert len(pair) == 2 and all(edge["numeric_cycle"] and edge["cross_period_reversal"] for edge in pair)
    assert {edge["target"]: edge["periods"] for edge in pair} == {
        "gross_profit": periods[2:],
        "gross_margin": ["2024A", "2025A", "2027E"],
    }
    assert graph["layers"] == [["guide", "revenue"], ["gross_profit", "gross_margin", "healthy"]]
    assert engine.run(RunRequest())["graph"] == graph


@pytest.mark.parametrize("bad_formula", ["", None, 3, "7 +"])
def test_dispatch_precedence_and_explicit_invalid_override(project, bad_formula):
    periods = ["old", "one", "two", "three"]
    engine = model(
        project,
        calendar={"period_ids": periods, "actual_through": "old"},
        nodes=[
            {
                "id": "value",
                "expression": "7",
                "actuals": "1",
                "forecast": "2",
                "period_expressions": {"one": "3", "two": bad_formula, "ghost": "9"},
            },
            {"id": "fallback", "expression": "4", "actuals": None, "period_expressions": []},
            {"id": "partial", "actuals": "9"},
            {"id": "scalar_0", "kind": "scalar", "expression": "5", "forecast": "0"},
        ],
    )
    result = engine.run(RunRequest())
    assert values(result, "value") == dict(zip(periods, [1, 3, None, 2], strict=True))
    assert values(result, "fallback") == dict.fromkeys(periods, 4)
    assert values(result, "partial") == dict(zip(periods, [9, None, None, None], strict=True))
    assert values(result, "scalar_0") == 5
    codes = {(d["code"], d.get("node_id"), d.get("period_id")) for d in result["diagnostics"]}
    assert ("unknown_period_expression", "value", "ghost") in codes
    assert ("invalid_period_expressions", "fallback", None) in codes
    assert ("calendar_required_for_period_dispatch", "scalar_0", None) in codes
    assert ("invalid_expression" if bad_formula == "7 +" else "expression_missing", "value", "two") in codes


@pytest.mark.parametrize("actual_through", [None, "outside"])
def test_forecast_with_no_valid_actual_through(project, actual_through):
    result = model(
        project,
        calendar={"period_ids": ["p1", "p2"], "actual_through": actual_through},
        nodes=[{"id": "value", "actuals": "1", "forecast": "2"}],
    ).run(RunRequest())
    assert values(result, "value") == {"p1": 2, "p2": 2}
    assert "actual_through_required" in {d["code"] for d in result["diagnostics"]}


def test_no_calendar_falls_back_to_scalar_expression_and_rejects_explicit_series(project):
    result = model(
        project,
        calendar={"period_ids": ["p", "p"]},
        nodes=[
            {"id": "scalar_0", "expression": "5", "actuals": "0"},
            {"id": "series_0", "kind": "series", "expression": "6", "forecast": "1"},
        ],
    ).run(RunRequest())
    assert values(result, "scalar_0") == 5 and values(result, "series_0") == {}
    assert [d["code"] for d in result["diagnostics"]] == [
        "invalid_calendar",
        "calendar_required_for_period_dispatch",
        "calendar_required_for_period_dispatch",
        "calendar_required",
    ]


def test_lag_initial_only_adds_early_dependencies_and_scalars_are_evaluated_once(project):
    formula = "lag(prior, 2, initial=seed) + diff(value, 1) + growth(other, 1)"
    assert compile_formula(formula)[1] == {"seed", "value", "other"}
    assert compile_formula_detailed(formula)[1:] == ({"seed", "value", "other"}, {"prior"})
    result = model(
        project,
        calendar={"period_ids": ["p0", "p1", "p2"]},
        nodes=[
            {"id": "scalar_anchor", "kind": "scalar", "expression": "early"},
            {"id": "early", "expression": "scalar_anchor + 1", "period_expressions": {"p0": "5"}},
            {"id": "rec", "expression": "lag(rec, 1, initial=seed) + 1"},
            {"id": "seed", "expression": "rec + 2", "period_expressions": {"p0": "10"}},
            {"id": "lagged", "expression": "lag(early, 1, initial=0)"},
            {"id": "hidden_node", "expression": "0", "chart_role": "hidden"},
        ],
    ).run(RunRequest())
    assert result["diagnostics"] == []
    assert values(result, "rec") == {"p0": 11, "p1": 12, "p2": 13}
    assert values(result, "scalar_anchor") == 5
    assert values(result, "early") == {"p0": 5, "p1": 6, "p2": 6}
    graph = result["graph"]
    assert next(n for n in graph["nodes"] if n["id"] == "rec")["self_lagged"]
    assert next(n for n in graph["nodes"] if n["id"] == "hidden_node")["hidden"]
    assert {"source": "early", "target": "lagged", "kind": "lagged", "periods": None} in graph["edges"]
    assert all(e["source"] != e["target"] for e in graph["edges"])
    initial = next(e for e in graph["edges"] if (e["source"], e["target"]) == ("seed", "rec"))
    assert initial["periods"] == ["p0"] and initial["cross_period_reversal"]


def test_shared_cumulative_ast_uses_each_nodes_display_scale(project):
    result = model(
        project,
        calendar={"period_ids": ["p1", "p2"]},
        assumptions=[{"id": "x", "default_value": 14, "currency": "USD"}],
        nodes=[
            {"id": "usd", "expression": "cum_sum(round(x))", "currency": "USD"},
            {"id": "tens", "expression": "cum_sum(round(x))", "unit": "USD", "scale": 10},
        ],
    ).run(RunRequest())
    assert result["diagnostics"] == []
    assert values(result, "usd") == {"p1": 14, "p2": 28}
    assert values(result, "tens") == {"p1": 1, "p2": 2}


def test_waterfall_with_actuals_sum_and_product_in_the_same_bridge(project):
    engine = model(
        project,
        calendar={"period_ids": ["2024A", "2026E", "2027E"], "actual_through": "2024A"},
        assumptions=[{"id": "filed", "default_value": 7}, {"id": "sales", "default_value": 10}],
        nodes=[
            {
                "id": "total",
                "actuals": "filed",
                "forecast": "sales * 3",
                "period_expressions": {"2026E": "sales + 2"},
            },
            {"id": "bare", "expression": "filed"},
        ],
    )
    run = engine.run(RunRequest(overrides={"sales": 11}, waterfall=["total", "bare"]))
    bridge = run["waterfall"]["total"]
    assert bridge["kind"] == "mixed"
    actual, addition, product = bridge["periods"]
    assert actual == {
        "period_id": "2024A",
        "kind": None,
        "start": None,
        "end": None,
        "steps": [],
        "reason": "non_decomposable_period",
    }
    assert (addition["kind"], addition["start"], addition["end"]) == ("sum", 0, 13)
    assert [step["change"] for step in addition["steps"]] == [11, 2]
    assert (product["kind"], product["start"], product["end"]) == ("product", 30, 33)
    assert [step["change"] for step in product["steps"]] == [3, 0]
    assert [(d["code"], d["node_id"]) for d in run["diagnostics"]] == [
        ("waterfall_expression_unsupported", "bare")
    ]
    assert all(
        entry["reason"] == "non_decomposable_period" and not entry["steps"]
        for entry in run["waterfall"]["bare"]["periods"]
    )


def test_qualitative_nodes_survive_every_consumer_and_skip_requested_grids(project):
    project.put("base/tables/numbers.csv", {"csv": "value\n3\n", "metadata": {}})
    engine = model(
        project,
        calendar={"period_ids": ["p1", "p2"]},
        inputs=[{"id": "filed", "table_ref": "numbers", "value_column": "value"}],
        assumptions=[{"id": "a", "default_value": 2}, {"id": "b", "default_value": 4}],
        nodes=[
            {"id": "driver", "expression": "a + b"},
            {
                "id": "毛利",
                "kind": "qualitative",
                "mechanism": "Pricing pressure",
                "open_question": "What breaks first?",
                "depends_on": ["filed", "driver"],
                "affects": ["a", "filed", "unknown"],
                "source_refs": ["filing#margin"],
                "unit": "ignored",
                "currency": "USD",
                "scale": 100,
            },
            {"id": "safe", "expression": "where(False, 毛利, driver)", "chart_role": "primary"},
            {"id": "unsafe", "expression": "where(True, 毛利, driver)"},
        ],
        views=[{"id": "default_view"}, {"id": "explicit", "outputs": ["毛利", "safe"]}],
        checks=[
            {"id": "safe_check", "expression": "where(True, True, 毛利)"},
            {"id": "unsafe_check", "expression": "毛利"},
        ],
    )
    run = engine.run(
        RunRequest.model_validate(
            {
                "waterfall": ["毛利"],
                "elasticity": {"target_node_id": "毛利"},
                "sensitivity": {
                    "x": {"assumption_id": "a", "values": [3]},
                    "y": {"assumption_id": "b", "values": [6]},
                    "node_id": "毛利",
                },
            }
        )
    )
    assert run["outputs"]["毛利"] == {
        "label": "毛利",
        "kind": "qualitative",
        "unit": None,
        "currency": None,
        "scale": 1,
        "chart_role": None,
        "value": None,
    }
    assert values(run, "safe") == {"p1": 6, "p2": 6}
    assert values(run, "unsafe") == {"p1": None, "p2": None}
    assert run["sensitivity"] is None and run["elasticity"] is None and run["waterfall"] == {}
    diagnostics = run["diagnostics"]
    assert {d["view"] for d in diagnostics if d["code"] == "qualitative_target_unsupported"} == {
        "sensitivity",
        "elasticity",
        "waterfall",
    }
    assert {
        (d.get("node_id"), d.get("check_id"), d["period_id"])
        for d in diagnostics
        if d["code"] == "qualitative_node_referenced"
    } == {
        ("unsafe", None, "p1"),
        ("unsafe", None, "p2"),
        (None, "unsafe_check", "p1"),
        (None, "unsafe_check", "p2"),
    }
    assert {d["detail"] for d in diagnostics if d["code"] == "unknown_graph_ref"} == {"filed", "unknown"}
    cycle = next(d for d in diagnostics if d["code"] == "qualitative_graph_cycle")
    assert cycle["node_ids"] == ["a", "driver", "毛利"] and cycle["severity"] == "warning"
    graph = {record["id"]: record for record in run["graph"]["nodes"]}
    assert graph["a"]["layer"] == graph["driver"]["layer"] == graph["毛利"]["layer"]
    assert graph["filed"]["layer"] < graph["毛利"]["layer"] < graph["safe"]["layer"]
    assert graph["driver"]["category"] == "driver" and graph["safe"]["category"] == "output"
    assert graph["毛利"]["source_refs"] == ["filing#margin"] and not graph["毛利"]["has_error"]
    assert any(e["kind"] == "qualitative" and e.get("qualitative_cycle") for e in run["graph"]["edges"])

    compare = engine.compare([CompareCase(), CompareCase(overrides={"a": 3})])
    assert compare["diagnostics"] == []
    assert compare["output_differences"]["毛利"]["delta_from_first"] == [None, None]
    assert [r["outputs"]["毛利"] for r in compare["scenarios"]] == [run["outputs"]["毛利"]] * 2
    pin(project, "operating", PinRequest(snapshot_id="draft"))
    markdown = "\n".join(
        f'::model-view{{ref="{ref}"}}'
        for ref in (
            "operating#毛利",
            "operating#default_view",
            "operating#explicit",
            "snap:operating/draft#毛利",
        )
    )
    resolved = resolve(project, ResolveRequest(markdown=markdown))
    direct, default, explicit, frozen = [view["data"] for view in resolved["views"]]
    assert direct["output"] == frozen["output"] == run["outputs"]["毛利"]
    assert "毛利" not in default["outputs"] and explicit["outputs"]["毛利"]["kind"] == "qualitative"
    project.put("research/overview.md", markdown)
    assert not any(
        d["code"] == "model_view_not_found" for d in show_project(project, check=True)["diagnostics"]
    )


def write_belief(project, bid, record):
    path = project.paths(f"ledger/beliefs/{bid}.json")[0]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(record if isinstance(record, bytes) else json_bytes(record))


def test_lazy_belief_index_isolates_invalid_files_and_preserves_revision_states(project, monkeypatch):
    beliefs = {
        "old": {
            "kind": "my_call",
            "evidence_status": "contested",
            "counter_evidence": [
                {"counter_evidence": "Original"},
                {"counter_evidence": "New contradictory data"},
            ],
        },
        "middle": {"supersedes": "old"},
        "tip": {"supersedes": "middle", "title": "Latest view"},
        "open": {"kind": "open_question", "evidence_status": "verified"},
        "cycle_a": {"supersedes": "cycle_b"},
        "cycle_b": {"supersedes": "cycle_a"},
        "fork_a": {"supersedes": "fork"},
        "fork_b": {"supersedes": "fork"},
        "fork": {"supersedes": "origin"},
        "origin": {},
    }
    for bid, record in beliefs.items():
        write_belief(project, bid, {"belief_id": bid, **record})
    write_belief(project, "empty", {})
    write_belief(project, "broken", b"{")
    write_belief(project, "wrong", {"belief_id": "other"})
    write_belief(project, "array", b"[]")

    scans = []
    ids = project.ids

    def track(*patterns):
        scans.extend(patterns)
        return ids(*patterns)

    monkeypatch.setattr(project, "ids", track)
    no_links = model(project, assumptions=[{"id": "a", "belief_refs": False, "default_value": 2}])
    assert no_links.run(RunRequest())["diagnostics"][0]["code"] == "invalid_belief_refs"
    assert scans == []
    engine = model(
        project,
        assumptions=[
            {
                "id": "a",
                "default_value": 2,
                "mechanism": "Link assumptions to evidence",
                "belief_refs": ["old", "old", "empty", "broken", "wrong", "array", "missing", 3, "../bad"],
            }
        ],
        nodes=[{"id": "毛利", "kind": "qualitative", "belief_refs": ["open", "cycle_a", "origin", "fork"]}],
    )
    run = engine.run(RunRequest())
    assert engine.run(RunRequest())["belief_alerts"] == run["belief_alerts"]
    assert scans == ["ledger/beliefs/*.json"]
    assert [d["code"] for d in run["diagnostics"]] == ["invalid_belief_ref", "invalid_belief_ref"]
    first = run["graph"]["nodes"][0]
    assert first["mechanism"] == "Link assumptions to evidence"
    assert first["belief_refs"] == ["old", "empty", "broken", "wrong", "array", "missing"]
    alerts = {(a["belief_id"], a["code"]): a for a in run["belief_alerts"]}
    assert len(alerts) == 11
    for key in ("empty", "broken", "wrong", "array"):
        assert alerts[key, "belief_corrupted"]["severity"] == "warning"
    assert alerts["missing", "belief_missing"]["severity"] == "warning"
    revised, contested = alerts["old", "belief_superseded"], alerts["old", "belief_contested"]
    assert (revised["superseded_by"], revised["latest_belief_id"], revised["latest_belief_title"]) == (
        "middle",
        "tip",
        "Latest view",
    )
    assert revised["severity"] == contested["severity"] == "high"
    assert "New contradictory data" in contested["summary"] and "Original" not in contested["summary"]
    assert contested["target_uri"] == "rs://topic/model/operating#assumption=a"
    assert contested["belief_uri"] == "rs://topic/belief/old"
    question = alerts["open", "belief_unverified"]
    assert (question["kind"], question["evidence_status"], question["severity"]) == (
        "open_question",
        "verified",
        "info",
    )
    assert question["target_uri"] == "rs://topic/model/operating#node=毛利"
    for bid, issue in (
        ("cycle_a", "revision_cycle"),
        ("origin", "revision_fork"),
        ("fork", "revision_fork"),
    ):
        assert alerts[bid, "belief_superseded"]["chain_issue"] == issue
        assert alerts[bid, "belief_superseded"]["latest_belief_id"] is None


def test_both_pin_paths_exclude_live_fields_and_keep_qualitative_snapshots_immutable(project):
    ledger.create_belief(project, {"belief_id": "b", "kind": "my_call", "evidence_status": "verified"})
    engine = model(
        project,
        assumptions=[{"id": "rate", "default_value": 2, "belief_refs": ["b"]}],
        nodes=[{"id": "q", "kind": "qualitative", "belief_refs": ["b"]}, {"id": "n", "expression": "rate"}],
    )
    live = engine.run(RunRequest(elasticity=True))
    inline = pin(project, "operating", PinRequest(snapshot_id="implicit"))
    supplied = pin(
        project,
        "operating",
        PinRequest.model_validate(
            {
                "snapshot_id": "supplied",
                "outputs": ["q"],
                "run": live,
            }
        ),
    )
    for snapshot in (inline, supplied):
        assert {"graph", "belief_alerts", "elasticity"}.isdisjoint(snapshot.content)
        assert snapshot.content["schema_version"] == "studio-snapshot/1"
        assert snapshot.content["outputs"]["q"] == live["outputs"]["q"]
    assert set(supplied.content["outputs"]) == {"q"}
    preimage = project.paths(supplied.aid)[0].read_bytes()
    ledger.update_belief(project, "b", {"evidence_status": "contested"})
    assert Model(project, "operating").run(RunRequest())["belief_alerts"]
    assert project.paths(supplied.aid)[0].read_bytes() == preimage
    embed = '::model-view{ref="snap:operating/supplied#q"}'
    assert resolve(project, ResolveRequest(markdown=embed))["views"][0]["data"]["etag"] == supplied.etag


def test_elasticity_nonmonotonic_signed_spread_and_decimal_precision(project):
    engine = model(
        project,
        assumptions=[{"id": "a", "default_value": 0, "range_hint": {"min": -4, "max": 4}}],
        nodes=[
            {"id": "curve", "expression": "100 - a ** 2", "chart_role": "valuation"},
            {"id": "precise", "expression": "10000000000000000000 + 0.01 * a"},
        ],
    )
    row = engine.run(RunRequest(elasticity=True))["elasticity"]["items"][0]
    assert (row["low_output"], row["high_output"], row["delta_low"], row["delta_high"]) == (
        84,
        84,
        -16,
        -16,
    )
    assert (row["swing_abs"], row["swing_pct"], row["status"], row["impact_rank"]) == (16, 0.16, "ok", 1)
    assert row["fragile"] and row["fragility_reasons"] == ["large_output_swing", "no_source_or_belief"]
    assert "share_of_swing" not in row
    scan = engine.run(RunRequest.model_validate({"elasticity": {"target_node_id": "precise"}}))[
        "elasticity"
    ]
    row = scan["items"][0]
    assert row["swing_abs"] == 0.08 and (row["delta_low"], row["delta_high"]) == (-0.04, 0.04)
    assert row["low_output"] == row["high_output"] and not row["fragile"]


@pytest.mark.parametrize(
    ("base", "hint", "low", "high", "bounds"),
    [
        (20, {"min": True, "max": 30}, 18, 22, "fallback_pct"),
        (-20, None, -22, -18, "fallback_pct"),
        (0, {"step": 2}, -2, 2, "fallback_zero"),
        (0, {"step": True}, -1, 1, "fallback_zero"),
        (20, {"min": 5, "max": 10}, 5, 20, "range_hint"),
    ],
)
def test_elasticity_bounds_in_display_percent_units(project, base, hint, low, high, bounds):
    scan = model(
        project,
        assumptions=[{"id": "rate", "unit": "%", "default_value": base, "range_hint": hint}],
        nodes=[{"id": "val", "expression": "rate", "unit": "%"}],
    ).run(RunRequest(elasticity=True))["elasticity"]
    row = scan["items"][0]
    assert (row["low_input"], row["high_input"], row["bounds_source"]) == (low, high, bounds)
    assert (row["low_output"], row["high_output"], scan["base_output"]) == (low, high, base)
    assert row["delta_low"] == low - base and row["delta_high"] == high - base
    assert row["swing_pct"] == ((high - low) / abs(base) if base else None)
    if not base:
        assert row["fragile"] and "top_impact_driver" in row["fragility_reasons"]


def test_elasticity_endpoint_units_failures_overrides_and_evidence(project):
    for bid, status in (("contested", "contested"), ("verified", "verified")):
        ledger.create_belief(project, {"belief_id": bid, "kind": "my_call", "evidence_status": status})
    project.put("models/operating/scenarios/stress.json", {"overrides": {"g": 8, "scale_a": 2}})
    engine = model(
        project,
        assumptions=[
            {"id": "g", "default_value": 2, "belief_refs": ["contested"]},
            {"id": "scale_a", "default_value": 1, "belief_refs": ["verified"]},
            {"id": "cny", "currency": "CNY", "default_value": 100, "source_refs": ["some"]},
            {"id": "usd", "currency": "USD", "default_value": 30, "stance_kind": "judgment"},
        ],
        nodes=[
            {"id": "flip", "expression": "where(g < 0, usd, cny * scale_a * (1 + g / 10))"},
            {"id": "both_failed", "expression": "where(g == 0, 1, 1 / 0)"},
            {"id": "empty_base", "expression": "1 / g"},
        ],
    )

    def run(target):
        return engine.run(
            RunRequest.model_validate(
                {
                    "scenario_id": "stress",
                    "overrides": {"g": 0, "scale_a": 4},
                    "elasticity": {"target_node_id": target},
                }
            )
        )["elasticity"]

    scan = run("flip")
    rows = {row["assumption_id"]: row for row in scan["items"]}
    g = rows["g"]
    assert scan["currency"] == "CNY" and scan["base_output"] == 400
    assert (g["low_status"], g["high_status"], g["status"]) == ("unit_mismatch", "ok", "partial")
    assert (g["low_output"], g["high_output"], g["delta_high"], g["swing_abs"]) == (None, 440, 40, 40)
    assert g["evidence_tier"] == "contested" and g["fragile"]
    assert "linked_belief_contested" in g["fragility_reasons"]
    assert rows["scale_a"]["evidence_tier"] == "strong" and not rows["scale_a"]["fragile"]
    assert rows["cny"]["evidence_tier"] == "partial"
    assert rows["usd"]["evidence_tier"] == "weak" and not rows["usd"]["fragile"]
    row = run("both_failed")["items"][-1]
    assert row["assumption_id"] == "g" and row["status"] == "failed" and row["impact_rank"] is None
    row = run("empty_base")["items"][0]
    assert row["assumption_id"] == "g" and row["swing_abs"] == 2 and row["swing_pct"] is None
    assert row["status"] == "ok" and row["delta_low"] is None


def test_elasticity_target_selection_period_and_budget(project):
    calendar = {"period_ids": ["old", "next", "last"], "actual_through": "old"}
    engine = model(
        project,
        calendar=calendar,
        nodes=[
            {"id": "hidden_node", "expression": "1", "chart_role": "hidden"},
            {"id": "qualitative_node", "kind": "qualitative", "chart_role": "valuation"},
            {"id": "primary_1", "expression": "2", "chart_role": "primary"},
            {"id": "primary_2", "expression": "3", "chart_role": "primary"},
            {"id": "hero", "expression": "4", "chart_role": "hero"},
            {"id": "value", "expression": "5", "kind": "scalar", "chart_role": "valuation"},
            {"id": "valuation_2", "expression": "6", "chart_role": "valuation"},
        ],
    )
    scan = engine.run(RunRequest(elasticity=True))["elasticity"]
    assert (scan["target_node_id"], scan["period_id"], scan["base_output"]) == ("value", None, 5)
    scan = engine.run(RunRequest.model_validate({"elasticity": {"target_node_id": "hero"}}))["elasticity"]
    assert scan["period_id"] == "next"
    for count, target in [(5, "hero"), (4, "primary_2"), (2, None)]:
        fallback = Model(project, "operating", definition={"nodes": list(engine.nodes.values())[:count]})
        scan = fallback.run(RunRequest(elasticity=True))["elasticity"]
        assert (scan["target_node_id"] if scan else None) == target
    expensive = model(
        project,
        assumptions=[{"id": f"a{i}", "default_value": 1} for i in range(MAX_ELASTICITY_ASSUMPTIONS + 1)],
        nodes=[{"id": "target", "expression": "a0"}],
    ).run(RunRequest(elasticity=True))
    assert expensive["elasticity"] is None and values(expensive, "target") == 1
    assert [d["code"] for d in expensive["diagnostics"]] == ["elasticity_budget_exceeded"]
