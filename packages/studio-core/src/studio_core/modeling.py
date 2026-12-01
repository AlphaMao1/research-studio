"""Deterministic models over captured table inputs and immutable snapshots."""

import ast
import keyword
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal, DecimalException, localcontext
from functools import cached_property
from uuid import uuid4

from pydantic import ValidationError
from research_data.contracts import json_data
from research_data.storage import now, write_lock

from .belief_index import BeliefIndex, belief_references
from .contracts import ElasticityRequest, ModelDiffRequest, ModelDiffResult, RunRequest
from .formulas import (
    CURRENCY_PREFIX,
    CompiledFormula,
    Evaluator,
    FormulaError,
    Quantity,
    compile_formula,
    compile_period_formula,
    quantity,
    scale_of,
)
from .model_diff import (
    affected_scenarios,
    capture_model_snapshot,
    output_deltas,
    pending_model_candidate,
    structure_diff,
)
from .model_elasticity import elasticity_items
from .model_graph import build_graph, period_order
from .tables import decimal, filtered, open_table
from .workspace import WorkspaceError, identifier, json_bytes

MAX_ELASTICITY_ASSUMPTIONS = 64
DISPATCH_FIELDS = ("actuals", "forecast", "period_expressions")


@dataclass(frozen=True)
class Evaluation:
    evaluator: Evaluator
    cells: dict[str, dict[int, Quantity | FormulaError]]
    assumption_inputs: dict[str, Decimal | None]


def normalize_model_candidate(mid, candidate):
    if not isinstance(candidate, dict):
        raise ValueError("invalid_model_candidate")
    try:
        json_bytes(candidate)
    except (ValueError, TypeError, OverflowError, RecursionError) as exc:
        raise ValueError("invalid_model_candidate") from exc
    if "model_id" in candidate and candidate["model_id"] != mid:
        raise ValueError("model_id_mismatch")
    return {"model_id": mid, **candidate}


def entries(obj, field, diagnostics):
    items = obj.get(field, [])
    if not isinstance(items, list):
        diagnostics.append({"code": "invalid_model_section", "field": field})
        return []
    result = []
    for index, item in enumerate(items):
        if isinstance(item, dict):
            result.append(item)
        else:
            diagnostics.append({"code": "invalid_model_entry", "field": field, "index": index})
    return result


def error_detail(error):
    if isinstance(error, FormulaError):
        return error.code, error.detail
    if isinstance(error, DecimalException):
        return "numeric_error", type(error).__name__
    if isinstance(error, ValidationError):
        return "invalid_model_input", None
    return str(error), None


def issue(issues, error, *, node_id=None, period_id=None, **context):
    code, detail = error_detail(error)
    diagnostic = {"code": code, "reason": code, **context}
    if node_id is not None:
        diagnostic["node_id"] = node_id
    if period_id is not None:
        diagnostic["period_id"] = period_id
    if detail is not None:
        diagnostic["detail"] = detail
    issues.append(diagnostic)


def table_value(rows, table, column, spec, *, missing):
    if not rows:
        raise FormulaError(missing)
    if len(rows) > 1 and spec.get("aggregate") not in ("sum", "mean", "min", "max"):
        raise FormulaError("ambiguous_input")
    values, semantics = [], set()
    for row in rows:
        if row[column] is None:
            reason = row.get("reason")
            raise FormulaError(reason if isinstance(reason, str) and reason else "empty_input")
        dims = table.dimensions(column, row)
        semantics.add((dims.get("measure_kind"), dims.get("qualifier")))
        values.append(Quantity.read(row[column], dims))
    if len(semantics) > 1:
        raise FormulaError("mixed_measure_kind")
    operation = spec.get("aggregate")
    result = values[0]
    for value in values[1:]:
        dims = result.compatible(value)
        if operation == "min":
            result = Quantity(min(result.amount, value.amount), dims)
        elif operation == "max":
            result = Quantity(max(result.amount, value.amount), dims)
        else:
            result = result.binary(value, ast.Add)
    if operation == "mean":
        result = Quantity(result.amount / len(values), result.dimensions)
    return result


class Model:
    def __init__(self, project, mid, *, definition=None, snapshot=None):
        self.project = project
        self.mid = identifier(mid)
        self.snapshot = snapshot
        self.asset = None
        if definition is None:
            self.asset = snapshot.model if snapshot is not None else project.get(f"models/{mid}/model.json")
            if self.asset is None:
                raise WorkspaceError("asset_not_found", 404)
            definition = self.asset.content
        self.project_id = (
            snapshot.project_id
            if snapshot is not None
            else project.get("project.json").content["project_id"]
        )
        self.definition = definition
        self.diagnostics = []
        self.calendar, self.periods = self._calendar()
        actual = self.calendar.get("actual_through")
        self.actual_index = self.periods.index(actual) if self.calendar and actual in self.periods else None
        self.inputs = self._indexed("inputs")
        self.assumptions = self._indexed("assumptions", self.inputs)
        self.nodes = self._indexed("nodes", self.inputs | self.assumptions)
        self.views = entries(self.definition, "views", self.diagnostics)
        self.checks = entries(self.definition, "checks", self.diagnostics)
        self._compiled_checks = self._compile_checks()
        self.kinds, self.shape_errors = self._node_shapes()
        self.period_formulas = self._compile()
        self.orders = self._order_periods()
        self.belief_refs = {
            key: belief_references(spec, self.diagnostics, **{f"{kind}_id": key})
            for kind, specs in (("assumption", self.assumptions), ("node", self.nodes))
            for key, spec in specs.items()
            if "belief_refs" in spec
        }
        self.hashes = {self.asset.aid: self.asset.etag} if self.asset is not None else {}
        self.data_versions = {}
        self.tables = {}
        with localcontext() as context:
            context.prec = 38
            self.bindings = self._load_inputs()
        self.scenarios = {}
        self.scenario_errors = {}

    def _calendar(self):
        if self.definition.get("calendar") is None:
            return {}, [None]
        calendar = self.definition["calendar"]
        periods = calendar.get("period_ids") if isinstance(calendar, dict) else None
        if (
            not isinstance(periods, list)
            or not periods
            or any(not isinstance(p, str) or not p for p in periods)
            or len(set(periods)) != len(periods)
        ):
            self.diagnostics.append({"code": "invalid_calendar"})
            return {}, [None]
        if calendar.get("actual_through") is not None and calendar["actual_through"] not in periods:
            self.diagnostics.append({"code": "unknown_actual_through"})
        return calendar, periods

    def _indexed(self, field, occupied=(), *, diagnostics=None):
        if diagnostics is None:
            diagnostics = self.diagnostics
        result = {}
        for item in entries(self.definition, field, diagnostics):
            key = item.get("id")
            if not isinstance(key, str) or not key.isidentifier() or keyword.iskeyword(key):
                diagnostics.append({"code": "invalid_model_identifier", "field": field, "id": key})
            elif key in occupied or key in result:
                diagnostics.append({"code": "duplicate_model_identifier", "field": field, "id": key})
            else:
                result[key] = item
        return result

    def _node_shapes(self):
        kinds, errors = {}, {}
        default = "series" if self.calendar else "scalar"
        for key, spec in self.nodes.items():
            kind = spec.get("kind", default)
            if kind not in ("scalar", "series", "qualitative"):
                errors[key] = FormulaError("invalid_node_kind")
                kind = default
            if kind == "series" and not self.calendar:
                errors[key] = FormulaError("calendar_required")
            kinds[key] = kind
        return kinds, errors

    def _dispatch(self, key, spec):
        series = self.kinds[key] == "series"
        expression = spec.get("expression")
        if not any(field in spec for field in DISPATCH_FIELDS):
            return [expression] * (len(self.periods) if series else 1)
        if not series or not self.calendar:
            issue(self.diagnostics, FormulaError("calendar_required_for_period_dispatch"), node_id=key)
            return [expression]
        overrides = spec.get("period_expressions", {})
        if not isinstance(overrides, dict):
            issue(self.diagnostics, FormulaError("invalid_period_expressions"), node_id=key)
            overrides = {}
        known_periods = set(self.periods)
        for period in overrides:
            if period not in known_periods:
                issue(
                    self.diagnostics,
                    FormulaError("unknown_period_expression"),
                    node_id=key,
                    period_id=str(period),
                    severity="warning",
                )
        if self.actual_index is None and "actuals" in spec:
            issue(self.diagnostics, FormulaError("actual_through_required"), node_id=key)
        selected = []
        for index, period in enumerate(self.periods):
            if period in overrides:
                selected.append(overrides[period])
                continue
            field = (
                "actuals" if self.actual_index is not None and index <= self.actual_index else "forecast"
            )
            branch = spec.get(field)
            selected.append(expression if branch is None else branch)
        return selected

    def _compile(self):
        periods = [{} for _ in self.periods]
        cached = {}
        for key, spec in self.nodes.items():
            if self.kinds[key] == "qualitative":
                continue
            for index, expression in enumerate(self._dispatch(key, spec)):
                if not isinstance(expression, str):
                    branch = FormulaError("expression_missing")
                else:
                    if expression not in cached:
                        try:
                            cached[expression] = compile_period_formula(expression)
                        except (ValueError, DecimalException) as exc:
                            cached[expression] = exc
                    branch = cached[expression]
                periods[index][key] = branch
        return periods

    def _order_periods(self):
        orders, cache = [], {}
        for index, branches in enumerate(self.period_formulas):
            graph = {
                key: tuple(sorted(branch.direct_at(index) & branches.keys()))
                if isinstance(branch, CompiledFormula) and key not in self.shape_errors
                else ()
                for key, branch in branches.items()
            }
            shape = tuple(graph.items())
            if shape not in cache:
                cache[shape] = period_order(graph)
            orders.append(cache[shape])
        return orders

    def _load_inputs(self):
        bindings = {}
        for key, spec in self.inputs.items():
            try:
                bindings[key] = self._bind(spec)
            except (
                ValueError,
                WorkspaceError,
                DecimalException,
                TypeError,
                OSError,
                RecursionError,
            ) as exc:
                code, detail = error_detail(exc)
                bindings[key] = (False, FormulaError(code, detail))
        return bindings

    def _bind(self, spec):
        reference = spec.get("table_ref", spec.get("table"))
        column = spec.get("value_column", spec.get("column"))
        if not isinstance(reference, str) or not isinstance(column, str):
            raise FormulaError("input_binding_missing")
        aid = (
            self.snapshot.table_id(reference)
            if self.snapshot is not None
            else self.project.table_id(reference)
        )
        if aid not in self.tables:
            asset = (
                self.snapshot.get(self.project, aid) if self.snapshot is not None else self.project.get(aid)
            )
            table = open_table(asset)
            self.tables[aid] = table
            self.hashes[aid] = table.asset.etag
            if isinstance(table.metadata.get("data_version"), str):
                self.data_versions[aid] = table.metadata["data_version"]
        table = self.tables[aid]
        if column not in table.columns:
            raise FormulaError("unknown_input_column", column)
        rows = filtered(table, spec.get("filters") or {})
        period_column = spec.get("period_column")
        if period_column is None:
            try:
                return False, table_value(rows, table, column, spec, missing="empty_input")
            except (ValueError, DecimalException) as exc:
                return False, exc
        if period_column not in table.columns:
            raise FormulaError("unknown_period_column", period_column)
        if not self.calendar:
            raise FormulaError("calendar_required")
        period_map = spec.get("period_map") or {}
        if not isinstance(period_map, dict):
            raise FormulaError("invalid_period_map")
        aligned = defaultdict(list)
        for row in rows:
            period = str(row[period_column])
            aligned[period_map.get(period, period)].append(row)
        values = []
        for period in self.periods:
            try:
                values.append(table_value(aligned[period], table, column, spec, missing="period_gap"))
            except (ValueError, DecimalException) as exc:
                values.append(exc)
        return True, values

    def scenario(self, sid):
        identifier(sid)
        if sid not in self.scenarios:
            try:
                aid = f"models/{self.mid}/scenarios/{sid}.json"
                asset = (
                    self.snapshot.get(self.project, aid)
                    if self.snapshot is not None
                    else self.project.get(aid)
                )
                self.scenarios[sid] = asset, asset.content
            except WorkspaceError as exc:
                if sid != "base" or exc.status != 404:
                    raise
                self.scenarios[sid] = None, {}
            except (ValueError, OSError, RecursionError) as exc:
                if self.snapshot is None:
                    raise
                self.scenario_errors[sid] = exc
                self.scenarios[sid] = None, {}
        return self.scenarios[sid]

    def _compile_checks(self):
        compiled_checks = []
        for index, spec in enumerate(self.checks):
            check_id = spec.get("id") or f"check_{index + 1}"
            try:
                compiled, _ = compile_formula(spec.get("expression"))
                tolerance = Quantity.read(spec.get("tolerance", 0), spec)
                if tolerance.amount < 0:
                    raise FormulaError("invalid_check_tolerance")
                compiled_checks.append((check_id, spec, compiled, tolerance))
            except (ValueError, DecimalException) as exc:
                compiled_checks.append((check_id, spec, exc, None))
        return compiled_checks

    @cached_property
    def belief_index(self):
        if self.snapshot is not None:
            return self.snapshot.beliefs
        return BeliefIndex.from_project(self.project)

    @cached_property
    def _belief_alerts(self):
        return [
            alert
            for key, refs in self.belief_refs.items()
            for ref in refs
            for alert in self.belief_index.alerts(
                self.project.slug, self.mid, "assumption" if key in self.assumptions else "node", key, ref
            )
        ]

    @cached_property
    def _upstream_assumptions(self) -> dict[str, set[str]]:
        deps: dict[str, set[str]] = defaultdict(set)
        for branches in self.period_formulas:
            for key, branch in branches.items():
                if isinstance(branch, CompiledFormula):
                    deps[key].update(branch.direct_limits)
                    deps[key].update(branch.delayed_deps)
        result: dict[str, set[str]] = {}
        for target in self.nodes:
            seen = {target}
            stack = [target]
            upstream: set[str] = set()
            while stack:
                current = stack.pop()
                for ref in deps.get(current, ()):
                    if ref in self.assumptions:
                        upstream.add(ref)
                    elif ref in deps and ref not in seen:
                        seen.add(ref)
                        stack.append(ref)
            result[target] = upstream
        return result

    def run(self, request):
        current, traces = self._calculate(request.scenario_id, request.overrides)
        diagnostics = current["diagnostics"]
        current["graph"] = build_graph(self, diagnostics)
        current["belief_alerts"] = list(self._belief_alerts)
        if request.waterfall:
            current["waterfall"] = self._waterfalls(request.waterfall, traces.evaluator, diagnostics)
        if request.sensitivity:
            current["sensitivity"] = self._sensitivity(request, diagnostics)
        if request.elasticity:
            current["elasticity"] = self._elasticity(request, current, traces)
        return current

    def _calculate(self, sid, overrides, *, trace_only=False):
        with localcontext() as context:
            context.prec = 38
            return self._evaluate(sid, overrides, trace_only=trace_only)

    def _evaluate(self, sid, overrides, *, trace_only):
        scenario, scenario_spec = self.scenario(sid)
        diagnostics = list(self.diagnostics)
        if sid in self.scenario_errors:
            issue(diagnostics, self.scenario_errors[sid], scenario_id=sid)
        stored = scenario_spec.get("overrides", {})
        if not isinstance(stored, dict):
            issue(diagnostics, FormulaError("invalid_scenario_overrides"), scenario_id=sid)
            stored = {}
        effective = {**stored, **overrides}
        for key in sorted(effective.keys() - self.assumptions.keys()):
            issue(diagnostics, FormulaError("unknown_assumption", key), scenario_id=sid)
        assumptions, assumption_values = {}, {}
        for key, spec in self.assumptions.items():
            try:
                value = effective.get(key, spec.get("default_value"))
                assumptions[key] = decimal(value) if value is not None else None
                assumption_values[key] = Quantity.read(value, spec)
            except (ValueError, DecimalException) as exc:
                code, detail = error_detail(exc)
                assumptions[key] = None
                assumption_values[key] = FormulaError(code, detail)
                issue(diagnostics, exc, assumption_id=key)
        for key, (series, value) in self.bindings.items():
            for index, cell in enumerate(value if series else [value]):
                if isinstance(cell, Exception):
                    issue(
                        diagnostics, cell, input_id=key, period_id=self.periods[index] if series else None
                    )

        cells = {key: {} for key in self.nodes}

        def resolve(key, index):
            if key in assumption_values:
                value = assumption_values[key]
            elif key in self.bindings:
                series, value = self.bindings[key]
                if series:
                    value = value[index]
            elif key in cells:
                if self.kinds[key] == "qualitative":
                    raise FormulaError("qualitative_node_referenced", key)
                index = index if self.kinds[key] == "series" else 0
                value = cells[key].get(index, FormulaError("period_gap", key))
            else:
                raise FormulaError("unknown_identifier", key)
            if isinstance(value, Exception):
                code, detail = error_detail(value)
                raise FormulaError(code, detail or key) from value
            return value

        evaluator = Evaluator(resolve, bool(self.calendar))
        values = {key: {} for key in self.nodes}
        inferred = {}
        for index, period in enumerate(self.periods):
            plan = self.orders[index]
            for key in plan.keys:
                spec = self.nodes[key]
                location = period if self.kinds[key] == "series" else None
                branch = self.period_formulas[index][key]
                try:
                    error = self.shape_errors.get(key) or plan.errors.get(key)
                    if error is not None or isinstance(branch, Exception):
                        raise FormulaError(*error_detail(error or branch))
                    result = quantity(
                        evaluator.evaluate(branch.expression, index, spec, node_key=key)
                    ).in_unit(spec)
                    if key in inferred:
                        result.compatible(Quantity(Decimal(1), inferred[key]))
                    displayed = result.result(spec)
                    if result.amount or result.dimensions:
                        inferred.setdefault(key, result.dimensions)
                    values[key][location] = displayed
                    cells[key][index] = result
                except (ValueError, DecimalException) as exc:
                    code, detail = error_detail(exc)
                    cells[key][index] = FormulaError(code, detail)
                    values[key][location] = None
                    issue(diagnostics, exc, node_id=key, period_id=location)

        trace = Evaluation(evaluator, cells, assumptions)
        if trace_only:
            return diagnostics, trace
        outputs = {}
        for key, spec in self.nodes.items():
            qualitative = self.kinds[key] == "qualitative"
            dimensions = inferred.get(key, ())
            inferred_currency = next(
                (
                    name.removeprefix(CURRENCY_PREFIX)
                    for name, power in dimensions
                    if name.startswith(CURRENCY_PREFIX) and power == 1
                ),
                None,
            )
            default_unit = _dimension_label(dimensions, inferred_currency) if dimensions else None
            try:
                scale = 1 if qualitative else json_data(scale_of(spec))
            except ValueError:
                scale = 1
            outputs[key] = {
                "label": spec["label"] if isinstance(spec.get("label"), str) else key,
                "kind": self.kinds[key],
                "unit": spec["unit"]
                if not qualitative and isinstance(spec.get("unit"), str)
                else default_unit,
                "currency": spec["currency"]
                if not qualitative and isinstance(spec.get("currency"), str)
                else inferred_currency,
                "scale": scale,
                "chart_role": spec["chart_role"] if isinstance(spec.get("chart_role"), str) else None,
                "value": json_data(
                    {period: values[key].get(period) for period in self.periods if period is not None}
                    if self.kinds[key] == "series"
                    else values[key].get(None)
                ),
            }
        self._check(evaluator, diagnostics)
        return {
            "run_id": str(uuid4()),
            "project_id": self.project_id,
            "model_id": self.mid,
            "scenario_id": sid,
            "timestamp": now(),
            "calendar": self.calendar,
            "narrative": {k: v for k, v in scenario_spec.items() if k not in {"overrides", "scenario_id"}},
            "input_hashes": {**self.hashes, **({scenario.aid: scenario.etag} if scenario else {})},
            "data_versions": self.data_versions,
            "assumptions": json_data(assumptions),
            "assumption_specs": self.assumptions,
            "overrides": overrides,
            "scenario_overrides": stored,
            "formulas": self.nodes,
            "views": self.views,
            "outputs": outputs,
            "diagnostics": diagnostics,
            "sensitivity": None,
            "waterfall": {},
            "elasticity": None,
        }, trace

    def _check(self, evaluator, diagnostics):
        for check_id, spec, compiled, tolerance in self._compiled_checks:
            if isinstance(compiled, Exception):
                issue(diagnostics, compiled, check_id=check_id)
                continue
            for offset, period in enumerate(self.periods):
                try:
                    result = evaluator.evaluate(compiled, offset, spec)
                    if isinstance(result, bool):
                        passed = result
                    else:
                        result.compatible(tolerance)
                        passed = abs(result.amount) <= tolerance.amount
                    if not passed:
                        issue(
                            diagnostics,
                            FormulaError("check_failed"),
                            check_id=check_id,
                            period_id=period,
                            value=result if isinstance(result, bool) else json_data(result.result(spec)),
                        )
                except (ValueError, DecimalException) as exc:
                    issue(diagnostics, exc, check_id=check_id, period_id=period)

    def _sensitivity(self, request, diagnostics):
        spec = request.sensitivity
        x, y = spec.x.assumption_id, spec.y.assumption_id
        key = spec.node_id
        if self.kinds.get(key) == "qualitative":
            issue(
                diagnostics, FormulaError("qualitative_target_unsupported"), node_id=key, view="sensitivity"
            )
            return None
        if x not in self.assumptions or y not in self.assumptions or x == y or key not in self.nodes:
            issue(diagnostics, FormulaError("invalid_sensitivity_binding"), node_id=key)
            return None
        if spec.period_id is not None and spec.period_id not in self.periods:
            issue(diagnostics, FormulaError("unknown_period"), node_id=key, period_id=spec.period_id)
            return None
        period = spec.period_id or self.periods[-1]
        offset = self.periods.index(period) if self.kinds[key] == "series" else 0
        target_spec = self.nodes[key]
        grid, failures = [], []
        with localcontext() as context:
            context.prec = 38
            for y_index, yv in enumerate(spec.y.values):
                row = []
                for x_index, xv in enumerate(spec.x.values):
                    cell_diags, trace = self._evaluate(
                        request.scenario_id,
                        {**request.overrides, x: xv, y: yv},
                        trace_only=True,
                    )
                    cell = trace.cells[key].get(offset)
                    selected = (
                        None
                        if cell is None or isinstance(cell, FormulaError)
                        else json_data(cell.result(target_spec))
                    )
                    if selected is None:
                        failures.append(
                            {
                                "x_index": x_index,
                                "y_index": y_index,
                                "diagnostics": [
                                    error
                                    for error in cell_diags
                                    if error.get("node_id") == key
                                    and error.get("period_id") in {None, period}
                                ],
                            }
                        )
                    row.append(selected)
                grid.append(row)
        return {**spec.model_dump(), "period_id": period, "matrix": grid, "failures": failures}

    def _elasticity(self, request, run, traces):
        options = (
            request.elasticity if isinstance(request.elasticity, ElasticityRequest) else ElasticityRequest()
        )
        key = options.target_node_id
        diagnostics = run["diagnostics"]
        if self.kinds.get(key) == "qualitative":
            issue(
                diagnostics, FormulaError("qualitative_target_unsupported"), node_id=key, view="elasticity"
            )
            return None
        if len(self.assumptions) > MAX_ELASTICITY_ASSUMPTIONS:
            issue(diagnostics, FormulaError("elasticity_budget_exceeded", MAX_ELASTICITY_ASSUMPTIONS))
            return None
        if key is None:
            roles = [
                (name, output["chart_role"])
                for name, output in run["outputs"].items()
                if output["kind"] != "qualitative" and output["chart_role"] != "hidden"
            ]
            if roles:
                primary = next((name for name, role in reversed(roles) if role == "primary"), roles[-1][0])
                hero = next((name for name, role in roles if role == "hero"), primary)
                key = next((name for name, role in roles if role == "valuation"), hero)
        if key not in self.nodes:
            issue(diagnostics, FormulaError("elasticity_target_missing"), node_id=key)
            return None
        index, period = 0, None
        if self.kinds[key] == "series":
            period = options.period_id
            if period is None:
                first_forecast = (
                    self.actual_index + 1 if self.actual_index is not None else len(self.periods)
                )
                period = self.periods[min(first_forecast, len(self.periods) - 1)]
            if period not in self.periods:
                issue(
                    diagnostics,
                    FormulaError("unknown_period"),
                    node_id=key,
                    period_id=period,
                    view="elasticity",
                )
                return None
            index = self.periods.index(period)
        output = run["outputs"][key]
        base = output["value"]
        return {
            "target_node_id": key,
            "period_id": period,
            **{field: output[field] for field in ("unit", "currency", "scale")},
            "base_output": base.get(period) if isinstance(base, dict) else base,
            "items": elasticity_items(self, request, options, traces, key, index, run["belief_alerts"]),
        }

    def _waterfalls(self, keys, evaluator, diagnostics):
        bridges = {}
        baseline = None
        for key in dict.fromkeys(keys):
            kind = self.kinds.get(key)
            if kind == "qualitative":
                issue(
                    diagnostics,
                    FormulaError("qualitative_target_unsupported"),
                    node_id=key,
                    view="waterfall",
                )
                continue
            offsets = range(len(self.periods)) if kind == "series" else range(1)
            expressions = []
            for index in offsets:
                branch = self.period_formulas[index].get(key)
                expression = branch.expression if isinstance(branch, CompiledFormula) else None
                expressions.append(
                    expression
                    if isinstance(expression, ast.BinOp)
                    and isinstance(expression.op, (ast.Add, ast.Sub, ast.Mult))
                    else None
                )
            if not any(expressions):
                issue(diagnostics, FormulaError("waterfall_expression_unsupported"), node_id=key)
                if kind is None:
                    continue
            spec = self.nodes[key]
            periods, bridge_kinds = [], set()
            for index, expression in enumerate(expressions):
                period = self.periods[index] if kind == "series" else None
                entry = {"period_id": period, "kind": None, "start": None, "end": None, "steps": []}
                periods.append(entry)
                if expression is None:
                    entry["reason"] = "non_decomposable_period"
                    continue
                product = isinstance(expression.op, ast.Mult)
                entry["kind"] = "product" if product else "sum"
                bridge_kinds.add(entry["kind"])
                try:
                    if product and baseline is None:
                        _, base_trace = self._calculate("base", {}, trace_only=True)
                        baseline = base_trace.evaluator
                    with localcontext() as context:
                        context.prec = 38
                        entry.update(
                            _bridge(
                                list(_terms(expression, product)),
                                product,
                                evaluator,
                                baseline,
                                index,
                                spec,
                                key,
                            )
                        )
                except (ValueError, DecimalException) as exc:
                    issue(diagnostics, exc, node_id=key, period_id=period, view="waterfall")
            bridges[key] = {
                "kind": next(iter(bridge_kinds)) if len(bridge_kinds) == 1 else "mixed",
                "periods": periods,
            }
        return bridges

    def compare(self, cases):
        runs = [self.run(RunRequest(scenario_id=c.scenario_id, overrides=c.overrides)) for c in cases]
        labels = [case.label or case.scenario_id for case in cases]
        base = runs[0]

        diagnostics = []

        def differences(values, comparable=None):
            if comparable is None:
                comparable = [True] * len(values)
            changes = [
                json_data(decimal(value) - decimal(values[0]))
                if match and value is not None and values[0] is not None
                else None
                for value, match in zip(values, comparable, strict=True)
            ]
            return {"values": values, "delta_from_first": changes}

        output_differences = {}
        for key, output in base["outputs"].items():
            others = [run["outputs"][key] for run in runs]
            values = [other["value"] for other in others]
            comparable = [True]
            for index, other in enumerate(others[1:], 1):
                compatible = all(output[field] == other[field] for field in ("currency", "unit", "scale"))
                comparable.append(compatible)
                if not compatible:
                    issue(
                        diagnostics,
                        FormulaError(
                            "currency_mismatch"
                            if output["currency"] != other["currency"]
                            else "unit_mismatch"
                        ),
                        node_id=key,
                        case_index=index,
                    )
            output_differences[key] = (
                {
                    period: differences([value[period] for value in values], comparable)
                    for period in output["value"]
                }
                if isinstance(output["value"], dict)
                else differences(values, comparable)
            )
        return {
            "scenarios": [{**run, "label": label} for run, label in zip(runs, labels, strict=True)],
            "assumption_differences": [
                {
                    "id": key,
                    **{
                        field: spec[field]
                        for field in ("label", "unit", "currency", "scale", "stance_kind")
                        if field in spec
                    },
                    **differences([r["assumptions"][key] for r in runs]),
                }
                for key, spec in self.assumptions.items()
            ],
            "output_differences": output_differences,
            "diagnostics": diagnostics,
            "narrative_comparison": [
                {**r["narrative"], "label": label, "scenario_id": r["scenario_id"]}
                for r, label in zip(runs, labels, strict=True)
            ],
        }


def _dimension_label(dimensions, currency):
    # A currency field carries the currency exponent on its own for monetary amounts.
    numerator, denominator = [], []
    for name, power in dimensions:
        name = name.removeprefix(CURRENCY_PREFIX)
        if name == currency and power == 1 and len(dimensions) == 1:
            continue
        target = numerator if power > 0 else denominator
        target.extend([name] * abs(power))
    if not numerator and not denominator:
        return "currency" if currency else None
    return ("*".join(numerator) or "1") + ("/" + "*".join(denominator) if denominator else "")


def _terms(expression, product, sign=1):
    operations = (ast.Mult,) if product else (ast.Add, ast.Sub)
    if isinstance(expression, ast.BinOp) and isinstance(expression.op, operations):
        yield from _terms(expression.left, product, sign)
        yield from _terms(expression.right, product, -sign if isinstance(expression.op, ast.Sub) else sign)
    else:
        yield expression, sign


def _bridge(terms, product, evaluator, baseline, index, spec, key):
    def calculate(engine, term):
        return quantity(engine.evaluate(term, index, spec, node_key=key))

    def display(cell):
        return json_data(cell.result(spec))

    def multiply(values):
        result = Quantity(Decimal(1))
        for value in values:
            result = result.binary(value, ast.Mult)
        return result

    terms_now = [calculate(evaluator, term) for term, _ in terms]
    if product:
        mixed = [calculate(baseline, term) for term, _ in terms]
        running = multiply(mixed)
    else:
        running = Quantity(Decimal(0))
    start = display(running)
    steps = []
    for i, ((term, sign), value) in enumerate(zip(terms, terms_now, strict=True)):
        previous = running
        if product:
            mixed[i] = value
            running = multiply(mixed)
        else:
            running = running.binary(value, ast.Add if sign == 1 else ast.Sub)
        steps.append(
            {
                "term": ast.unparse(term),
                "from": display(previous),
                "to": display(running),
                "change": display(running.binary(previous, ast.Sub)),
            }
        )
    return {"start": start, "end": display(running), "steps": steps}


def _snapshot_projection(run):
    if not isinstance(run, dict):
        run = run.model_dump(mode="json", exclude_unset=True)
    return {key: value for key, value in run.items() if key not in {"graph", "belief_alerts", "elasticity"}}


def diff_model(project, mid, request: ModelDiffRequest) -> ModelDiffResult:
    mid = identifier(mid)
    related, proposal = [], {}
    with write_lock(project.lock):
        candidate = request.candidate
        if request.round_id is not None:
            candidate, tag, related = pending_model_candidate(
                project, mid, request.round_id, request.item_id
            )
            proposal["proposal_etag"] = tag
        definition = normalize_model_candidate(mid, candidate)
        snapshot = capture_model_snapshot(project, mid, definition)
    before = Model(project, mid, snapshot=snapshot) if snapshot.model is not None else None
    after = Model(project, mid, definition=definition, snapshot=snapshot)
    run_request = RunRequest(scenario_id=request.scenario_id, overrides=request.overrides)
    old_run = before.run(run_request) if before is not None else {}
    new_run = after.run(run_request)
    return ModelDiffResult(
        model_id=mid,
        scenario_id=request.scenario_id,
        is_new_model=before is None,
        before_etag=snapshot.model.etag if snapshot.model is not None else None,
        preview_scope="single_item_same_data",
        related_table_items=related,
        data_etags=snapshot.data_etags,
        structure=structure_diff(before, after, old_run, new_run),
        output_deltas=output_deltas(old_run, new_run),
        affected_scenarios=affected_scenarios(project, snapshot, before, after),
        candidate_diagnostics=new_run["diagnostics"],
        candidate_belief_alerts=new_run["belief_alerts"],
        **proposal,
    )


def pin(project, mid, request):
    model_id = identifier(mid)
    snapshot_id = identifier(request.snapshot_id)
    if request.run is None:
        run = Model(project, model_id).run(
            RunRequest(scenario_id=request.scenario_id, overrides=request.overrides)
        )
    else:
        run = request.run
        if run.project_id != project.get("project.json").content["project_id"] or run.model_id != model_id:
            raise ValueError("snapshot_run_mismatch")
    run = _snapshot_projection(run)
    if request.outputs is not None:
        if unknown := next((key for key in request.outputs if key not in run["outputs"]), None):
            raise ValueError(f"unknown_output:{unknown}")
        run["outputs"] = {key: run["outputs"][key] for key in request.outputs}
    snapshot = {
        **run,
        "schema_version": "studio-snapshot/1",
        "snapshot_id": snapshot_id,
        "pinned_at": now(),
    }
    aid = f"models/{model_id}/snapshots/{snapshot_id}.json"
    return project.put(aid, snapshot, create_only=True)
