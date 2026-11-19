"""Deterministic models over captured table inputs and immutable snapshots."""

import ast
import keyword
from collections import defaultdict
from decimal import Decimal, DecimalException, localcontext
from graphlib import CycleError, TopologicalSorter
from uuid import uuid4

from pydantic import ValidationError
from research_data.contracts import json_data
from research_data.storage import now

from .contracts import RunRequest
from .formulas import (
    CURRENCY_PREFIX,
    Evaluator,
    FormulaError,
    Quantity,
    compile_formula,
    quantity,
    scale_of,
)
from .tables import decimal, filtered, open_table
from .workspace import WorkspaceError, identifier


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
    def __init__(self, project, mid):
        self.project = project
        self.mid = identifier(mid)
        self.asset = project.get(f"models/{mid}/model.json")
        self.project_id = project.get("project.json").content["project_id"]
        self.definition = self.asset.content
        self.diagnostics = []
        self.calendar, self.periods = self._calendar()
        self.inputs = self._indexed("inputs")
        self.assumptions = self._indexed("assumptions", self.inputs)
        self.nodes = self._indexed("nodes", self.inputs | self.assumptions)
        self.views = entries(self.definition, "views", self.diagnostics)
        self.checks = entries(self.definition, "checks", self.diagnostics)
        self.expressions, self.formula_errors, self.order = self._compile()
        self.hashes = {self.asset.aid: self.asset.etag}
        self.data_versions = {}
        self.tables = {}
        with localcontext() as context:
            context.prec = 38
            self.bindings = self._load_inputs()
        self.scenarios = {}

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

    def _indexed(self, field, occupied=()):
        result = {}
        for item in entries(self.definition, field, self.diagnostics):
            key = item.get("id")
            if not isinstance(key, str) or not key.isidentifier() or keyword.iskeyword(key):
                self.diagnostics.append({"code": "invalid_model_identifier", "field": field, "id": key})
            elif key in occupied or key in result:
                self.diagnostics.append({"code": "duplicate_model_identifier", "field": field, "id": key})
            else:
                result[key] = item
        return result

    def _compile(self):
        expressions, errors, graph = {}, {}, {}
        for key, spec in self.nodes.items():
            graph[key] = set()
            try:
                expression, dependencies = compile_formula(spec.get("expression"))
                expressions[key] = expression
                graph[key] = sorted(dependencies & self.nodes.keys())
            except ValueError as exc:
                errors[key] = exc

        # Removing one detected cycle at a time also exposes disjoint cycles. Dependents still
        # evaluate against the failed cycle cells and independent branches remain available.
        while True:
            try:
                order = list(TopologicalSorter(graph).static_order())
                return expressions, errors, order
            except CycleError as exc:
                cycle = exc.args[1]
                # TopologicalSorter reports edges from dependency to dependent.
                path = " -> ".join(reversed(cycle))
                for key in cycle[:-1]:
                    errors[key] = FormulaError("cycle_detected", path)
                    graph[key] = set()

    def _load_inputs(self):
        bindings = {}
        for key, spec in self.inputs.items():
            try:
                bindings[key] = self._bind(spec)
            except (ValueError, WorkspaceError, DecimalException, TypeError) as exc:
                code, detail = error_detail(exc)
                bindings[key] = (False, FormulaError(code, detail))
        return bindings

    def _bind(self, spec):
        reference = spec.get("table_ref", spec.get("table"))
        column = spec.get("value_column", spec.get("column"))
        if not isinstance(reference, str) or not isinstance(column, str):
            raise FormulaError("input_binding_missing")
        aid = self.project.table_id(reference)
        if aid not in self.tables:
            table = open_table(self.project.get(aid))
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
                asset = self.project.get(f"models/{self.mid}/scenarios/{sid}.json")
                self.scenarios[sid] = asset, asset.content
            except WorkspaceError as exc:
                if sid != "base" or exc.status != 404:
                    raise
                self.scenarios[sid] = None, {}
        return self.scenarios[sid]

    def run(self, request):
        current, traces = self._calculate(request.scenario_id, request.overrides)
        if request.waterfall:
            _, baseline = (
                self._calculate("base", {})
                if request.scenario_id != "base"
                else self._calculate(request.scenario_id, {})
            )
            current["waterfall"] = self._waterfalls(
                request.waterfall, traces, baseline, current["diagnostics"]
            )
        if request.sensitivity:
            current["sensitivity"] = self._sensitivity(request, current["diagnostics"])
        return current

    def _calculate(self, sid, overrides):
        with localcontext() as context:
            context.prec = 38
            return self._evaluate(sid, overrides)

    def _evaluate(self, sid, overrides):
        scenario, scenario_spec = self.scenario(sid)
        diagnostics = list(self.diagnostics)
        stored = scenario_spec.get("overrides") or {}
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
                assumptions[key] = json_data(decimal(value)) if value is not None else None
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
        default_kind = "series" if self.calendar else "scalar"
        kinds = {}
        shape_errors = {}
        for key, spec in self.nodes.items():
            kind = spec.get("kind", default_kind)
            if kind not in ("scalar", "series"):
                shape_errors[key] = FormulaError("invalid_node_kind")
                kind = default_kind
            if kind == "series" and not self.calendar:
                shape_errors[key] = FormulaError("calendar_required")
            kinds[key] = kind

        def resolve(key, index):
            if key in assumption_values:
                value = assumption_values[key]
            elif key in self.bindings:
                series, value = self.bindings[key]
                if series:
                    value = value[index]
            elif key in cells:
                index = index if kinds[key] == "series" else 0
                value = cells[key].get(index, FormulaError("period_gap", key))
            else:
                raise FormulaError("unknown_identifier", key)
            if isinstance(value, Exception):
                if isinstance(value, FormulaError):
                    raise FormulaError(value.code, value.detail or key) from value
                raise value
            return value

        evaluator = Evaluator(resolve, bool(self.calendar))
        values = {key: {} for key in self.nodes}
        inferred = {}
        for index, period in enumerate(self.periods):
            for key in self.order:
                spec = self.nodes[key]
                if index and kinds[key] == "scalar":
                    continue
                location = period if kinds[key] == "series" else None
                try:
                    if key in shape_errors:
                        raise shape_errors[key]
                    if key in self.formula_errors:
                        raise self.formula_errors[key]
                    result = quantity(evaluator.evaluate(self.expressions[key], index, spec)).in_unit(spec)
                    if key in inferred:
                        result.compatible(Quantity(Decimal(1), inferred[key]))
                    if result.amount or result.dimensions:
                        inferred.setdefault(key, result.dimensions)
                    values[key][location] = json_data(result.result(spec))
                    cells[key][index] = result
                except (ValueError, DecimalException) as exc:
                    code, detail = error_detail(exc)
                    cells[key][index] = FormulaError(code, detail)
                    values[key][location] = None
                    issue(diagnostics, exc, node_id=key, period_id=location)

        outputs = {}
        for key, spec in self.nodes.items():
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
                scale = json_data(scale_of(spec))
            except ValueError:
                scale = 1
            outputs[key] = {
                "label": spec["label"] if isinstance(spec.get("label"), str) else key,
                "kind": kinds[key],
                "unit": spec["unit"] if isinstance(spec.get("unit"), str) else default_unit,
                "currency": spec["currency"]
                if isinstance(spec.get("currency"), str)
                else inferred_currency,
                "scale": scale,
                "chart_role": spec["chart_role"] if isinstance(spec.get("chart_role"), str) else None,
                "value": (
                    {period: values[key].get(period) for period in self.periods if period is not None}
                    if kinds[key] == "series"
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
            "assumptions": assumptions,
            "assumption_specs": self.assumptions,
            "overrides": overrides,
            "scenario_overrides": stored,
            "formulas": self.nodes,
            "views": self.views,
            "outputs": outputs,
            "diagnostics": diagnostics,
            "sensitivity": None,
            "waterfall": {},
        }, evaluator

    def _check(self, evaluator, diagnostics):
        for index, spec in enumerate(self.checks):
            check_id = spec.get("id") or f"check_{index + 1}"
            try:
                compiled, _ = compile_formula(spec.get("expression"))
                tolerance = Quantity.read(spec.get("tolerance", 0), spec)
                if tolerance.amount < 0:
                    raise FormulaError("invalid_check_tolerance")
            except (ValueError, DecimalException) as exc:
                issue(diagnostics, exc, check_id=check_id)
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
        if x not in self.assumptions or y not in self.assumptions or x == y or key not in self.nodes:
            issue(diagnostics, FormulaError("invalid_sensitivity_binding"), node_id=key)
            return None
        if spec.period_id is not None and spec.period_id not in self.periods:
            issue(diagnostics, FormulaError("unknown_period"), node_id=key, period_id=spec.period_id)
            return None
        period = spec.period_id or self.periods[-1]
        grid, failures = [], []
        for y_index, yv in enumerate(spec.y.values):
            row = []
            for x_index, xv in enumerate(spec.x.values):
                run, _ = self._calculate(request.scenario_id, {**request.overrides, x: xv, y: yv})
                value = run["outputs"][key]["value"]
                selected = value.get(period) if isinstance(value, dict) else value
                if selected is None:
                    failures.append(
                        {
                            "x_index": x_index,
                            "y_index": y_index,
                            "diagnostics": [
                                error
                                for error in run["diagnostics"]
                                if error.get("node_id") == key and error.get("period_id") in {None, period}
                            ],
                        }
                    )
                row.append(selected)
            grid.append(row)
        return {**spec.model_dump(), "period_id": period, "matrix": grid, "failures": failures}

    def _waterfalls(self, keys, evaluator, baseline, diagnostics):
        bridges = {}
        for key in dict.fromkeys(keys):
            expression = self.expressions.get(key)
            if not isinstance(expression, ast.BinOp) or type(expression.op) not in {
                ast.Add,
                ast.Sub,
                ast.Mult,
            }:
                issue(diagnostics, FormulaError("waterfall_expression_unsupported"), node_id=key)
                continue
            product = isinstance(expression.op, ast.Mult)
            terms = list(_terms(expression, product))
            spec = self.nodes[key]
            offsets = (
                range(len(self.periods))
                if spec.get("kind", "series" if self.calendar else "scalar") == "series"
                else range(1)
            )
            bridges[key] = {"kind": "product" if product else "sum", "periods": []}
            for index in offsets:
                period = (
                    self.periods[index] if self.calendar and len(offsets) == len(self.periods) else None
                )
                try:
                    with localcontext() as context:
                        context.prec = 38
                        bridge = _bridge(terms, product, evaluator, baseline, index, spec)
                    bridges[key]["periods"].append({"period_id": period, **bridge})
                except (ValueError, DecimalException) as exc:
                    issue(diagnostics, exc, node_id=key, period_id=period, view="waterfall")
                    bridges[key]["periods"].append(
                        {"period_id": period, "start": None, "end": None, "steps": []}
                    )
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


def _bridge(terms, product, evaluator, baseline, index, spec):
    def calculate(engine, term):
        return quantity(engine.evaluate(term, index, spec))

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


def pin(project, mid, request):
    model_id = identifier(mid)
    snapshot_id = identifier(request.snapshot_id)
    if request.run is None:
        run = Model(project, model_id).run(
            RunRequest(scenario_id=request.scenario_id, overrides=request.overrides)
        )
    else:
        run = request.run.model_dump(mode="json", exclude_unset=True)
        if (
            run["project_id"] != project.get("project.json").content["project_id"]
            or run["model_id"] != model_id
        ):
            raise ValueError("snapshot_run_mismatch")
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
