import pytest
from studio_core.contracts import CompareCase, PinRequest, ResolveRequest, RunRequest
from studio_core.modeling import Model, pin
from studio_core.views import resolve
from studio_core.workspace import Workspace, WorkspaceError


@pytest.fixture
def project(tmp_path):
    workspace = Workspace(tmp_path)
    workspace.init({"slug": "company"})
    return workspace.project("company")


def model(project, **content):
    project.put("models/operating/model.json", content)
    return Model(project, "operating")


def test_scalar_price_cut_and_competitor_follow_with_sensitivity_and_bridges(project):
    engine = model(
        project,
        assumptions=[
            {"id": "price", "default_value": 10, "unit": "USD/share"},
            {"id": "cost", "default_value": 4, "unit": "USD/share"},
            {"id": "volume", "default_value": 100, "unit": "shares"},
            {"id": "cut", "default_value": 20, "unit": "%"},
            {"id": "follow", "default_value": 0, "stance_kind": "working_assumption"},
        ],
        nodes=[
            {"id": "old_margin", "expression": "price - cost", "unit": "USD/share"},
            {"id": "new_margin", "expression": "price * (1 - cut) - cost", "unit": "USD/share"},
            {"id": "break_even", "expression": "volume * old_margin / new_margin", "unit": "shares"},
            {"id": "units", "expression": "where(follow > 0, volume, volume * 1.5)", "unit": "shares"},
            {"id": "profit", "expression": "new_margin * units", "currency": "USD"},
            {"id": "profit_change", "expression": "profit - old_margin * volume", "currency": "USD"},
        ],
    )
    run = engine.run(
        RunRequest.model_validate(
            {
                "overrides": {"follow": 1},
                "waterfall": ["profit", "profit_change"],
                "sensitivity": {
                    "node_id": "profit",
                    "x": {"assumption_id": "cut", "values": [0, 20, 60]},
                    "y": {"assumption_id": "follow", "values": [0, 1]},
                },
            }
        )
    )
    assert run["calendar"] == {}
    assert run["diagnostics"] == []
    assert run["outputs"]["break_even"]["value"] == 150
    assert run["outputs"]["profit"]["value"] == 400
    assert run["sensitivity"]["matrix"] == [[900, 600, 0], [600, 400, 0]]
    product = run["waterfall"]["profit"]["periods"][0]
    assert (product["start"], product["end"]) == (600, 400)
    assert [step["change"] for step in product["steps"]] == [0, -200]
    additive = run["waterfall"]["profit_change"]["periods"][0]
    assert [step["change"] for step in additive["steps"]] == [400, -600]
    assert engine.run(RunRequest())["run_id"] != run["run_id"]


def test_ordered_periods_recurrence_gaps_compare_and_snapshot(project):
    project.put(
        "base/tables/actual.csv",
        {
            "csv": "period,flow\n2024A,10\n2026E,30\n",
            "metadata": {
                "data_version": "cached",
                "columns": [{"col_id": "flow", "dtype": "number", "currency": "USD", "scale": 1000}],
            },
        },
    )
    engine = model(
        project,
        calendar={"period_ids": ["2024A", "2025E", "2026E"], "actual_through": "2024A"},
        inputs=[{"id": "filed", "table_ref": "actual", "value_column": "flow", "period_column": "period"}],
        assumptions=[
            {"id": "cash_0", "default_value": 100, "currency": "USD"},
            {"id": "fcf", "default_value": 20, "currency": "USD"},
        ],
        nodes=[
            {
                "id": "cash_close",
                "expression": "lag(cash_close, 1, initial=cash_0) + fcf",
                "kind": "series",
                "currency": "USD",
            },
            {"id": "prior", "expression": "lag(filed, 1)", "currency": "USD", "scale": 1000},
            {"id": "rolling", "expression": "cum_sum(fcf)", "currency": "USD"},
            {"id": "change", "expression": "diff(cash_close, 1)", "currency": "USD"},
            {"id": "growth_rate", "expression": "growth(cash_close, 1)", "unit": "%"},
        ],
        views=[{"id": "cash_trend", "chart_type": "line", "outputs": ["cash_close"]}],
        checks=[{"id": "cash_bridge", "expression": "change - fcf", "tolerance": 0, "currency": "USD"}],
    )
    scenario_path = "models/operating/scenarios/upside.json"
    project.put(scenario_path, {"overrides": {"fcf": 30}, "narrative": "Faster collections"})
    compare = engine.compare([CompareCase(), CompareCase(scenario_id="upside")])
    assert compare["output_differences"]["cash_close"]["2026E"]["delta_from_first"] == [0, 30]
    assert compare["narrative_comparison"][1]["narrative"] == "Faster collections"
    run = compare["scenarios"][1]
    assert run["outputs"]["cash_close"]["value"] == {"2024A": 130, "2025E": 160, "2026E": 190}
    assert run["outputs"]["prior"]["value"] == {"2024A": None, "2025E": 10, "2026E": None}
    assert run["outputs"]["rolling"]["value"]["2026E"] == 90
    assert run["outputs"]["growth_rate"]["value"]["2025E"] == pytest.approx(30 / 130 * 100)
    assert run["data_versions"] == {"base/tables/actual.csv": "cached"}
    assert any(
        d["code"] == "period_gap" and d.get("period_id") == "2026E" and d.get("node_id") == "prior"
        for d in run["diagnostics"]
    )

    request = PinRequest.model_validate({"snapshot_id": "first", "run": run, "outputs": ["cash_close"]})
    snapshot = pin(project, "operating", request)
    with pytest.raises(WorkspaceError, match="asset_already_exists"):
        pin(project, "operating", request)
    project.put(scenario_path, {"overrides": {"fcf": 40}})
    result = resolve(
        project,
        ResolveRequest(
            markdown=(
                '::model-view{ref="snap:operating/first#cash_trend"}\n'
                '::model-view{ref="operating#cash_close" scenario="upside"}'
            )
        ),
    )
    frozen, live = [view["data"] for view in result["views"]]
    assert frozen["etag"] == snapshot.etag
    assert frozen["outputs"]["cash_close"]["value"]["2026E"] == 190
    assert live["output"]["value"]["2026E"] == 220


def test_invalid_drafts_report_cell_errors_and_unaffected_nodes_continue(project):
    engine = model(
        project,
        assumptions=[
            {"id": "usd", "default_value": 1000, "currency": "USD"},
            {"id": "cny", "default_value": 2, "currency": "CNY", "scale": 1000},
            {"id": "rate", "default_value": 7},
        ],
        nodes=[
            {"id": "a", "expression": "a2 + 1"},
            {"id": "a2", "expression": "a + 2"},
            {"id": "bad_currency", "expression": "usd + cny"},
            {
                "id": "explicit_fx",
                "expression": 'fx(usd, rate, "CNY") + cny',
                "currency": "CNY",
                "scale": 1000,
            },
            {"id": "bad_syntax", "expression": "price +"},
            {"id": "bad_call", "expression": "usd.__class__"},
            {"id": "zero", "expression": "cny / 0"},
            {"id": "safe", "expression": "where(2 > 1, clamp(mean(4, 8), 0, 5), zero)"},
            {"id": "large", "expression": "2 ** 120"},
        ],
    )
    result = engine.run(RunRequest())
    assert result["outputs"]["safe"]["value"] == 5
    assert result["outputs"]["explicit_fx"]["value"] == 9
    for key, code in {
        "a": "cycle_detected",
        "a2": "cycle_detected",
        "bad_currency": "currency_mismatch",
        "bad_syntax": "invalid_expression",
        "bad_call": "unsupported_expression",
        "zero": "zero_denominator",
        "large": "exponent_out_of_range",
    }.items():
        assert result["outputs"][key]["value"] is None
        diagnostic = next(d for d in result["diagnostics"] if d.get("node_id") == key)
        assert diagnostic["code"] == diagnostic["reason"] == code
        if code == "cycle_detected":
            assert diagnostic["detail"] in {"a -> a2 -> a", "a2 -> a -> a2"}


def test_row_level_currency_scale_and_measure_qualifiers(project):
    project.put(
        "research/tables/evidence.csv",
        {
            "csv": (
                "metric,value,kind,units,scale,qualifier\n"
                "rev,10,FY_flow,USD,1000,\n"
                "arr,15,run_rate,USD,1000,\n"
                "contracts,60,commitment,USD,1000,lower_bound\n"
            ),
            "metadata": {
                "columns": [{"col_id": "value", "dtype": "number"}],
                "row_dimensions": {
                    "measure_kind": "kind",
                    "unit": "units",
                    "scale": "scale",
                    "qualifier": "qualifier",
                },
            },
        },
    )
    engine = model(
        project,
        inputs=[
            {"id": "rev", "table": "evidence", "column": "value", "filters": {"metric": "rev"}},
            {"id": "bad", "table": "evidence", "column": "value", "aggregate": "sum"},
        ],
        nodes=[
            {"id": "revenue", "expression": "rev", "currency": "USD"},
            {"id": "total", "expression": "bad", "currency": "USD"},
        ],
    )
    result = engine.run(RunRequest())
    assert result["outputs"]["revenue"]["value"] == 10000
    assert result["outputs"]["total"]["value"] is None
    assert any(
        d["code"] == "mixed_measure_kind" and d.get("node_id") == "total" for d in result["diagnostics"]
    )


def test_compare_rejects_a_delta_across_inferred_output_currencies(project):
    engine = model(
        project,
        assumptions=[
            {"id": "rmb", "default_value": 120, "currency": "CNY"},
            {"id": "dollars", "default_value": 30, "currency": "USD"},
            {"id": "toggle", "default_value": 0},
        ],
        nodes=[
            {"id": "quoted", "expression": "where(toggle == 0, rmb, dollars)"},
            {"id": "bad_shape", "expression": "3", "kind": "series"},
        ],
    )
    result = engine.compare([CompareCase(), CompareCase(overrides={"toggle": 1})])
    assert result["output_differences"]["quoted"]["delta_from_first"] == [0, None]
    assert result["diagnostics"][0]["code"] == "currency_mismatch"
    assert any(
        d["code"] == "calendar_required" and d["node_id"] == "bad_shape"
        for d in result["scenarios"][0]["diagnostics"]
    )
