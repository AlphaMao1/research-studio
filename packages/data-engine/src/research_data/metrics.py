"""Versioned personal metric formulas over cached data."""

import ast
import hashlib
import json
import operator
import re
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

from .contracts import MetricDefinition, MetricRequest, json_data
from .finance import financial_view, number, stamp, version_key, visible
from .storage import atomic_json, safe_key, write_lock

OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}
FUNCTIONS = {"ratio", "growth", "lag", "rolling_sum", "rolling_mean", "abs", "min", "max"}


class MetricError(Exception):
    pass


def compile_expression(text, variables):
    if len(text) > 1000:
        raise ValueError("invalid_metric_expression")
    try:
        node = ast.parse(text, mode="eval").body
    except SyntaxError:
        raise ValueError("invalid_metric_expression") from None

    def validate(expr):
        match expr:
            case ast.Constant(value=value) if type(value) in (int, float) and number(value) is not None:
                return
            case ast.Name(id=name) if name in variables:
                return
            case ast.BinOp(left=left, op=op, right=right) if type(op) in OPERATORS:
                validate(left)
                validate(right)
            case ast.UnaryOp(op=ast.UAdd() | ast.USub(), operand=operand):
                validate(operand)
            case ast.Call(func=ast.Name(id=name), args=args, keywords=[]) if name in FUNCTIONS:
                valid_count = (
                    len(args) == 1
                    if name == "abs"
                    else len(args) >= 1
                    if name in {"min", "max"}
                    else len(args) == 2
                )
                if not valid_count:
                    raise ValueError("invalid_metric_arity")
                if name in {"lag", "rolling_sum", "rolling_mean"} and (
                    not isinstance(args[1], ast.Constant)
                    or type(args[1].value) is not int
                    or not 1 <= args[1].value <= 100
                ):
                    raise ValueError("invalid_metric_window")
                for arg in args:
                    validate(arg)
            case _:
                raise ValueError("invalid_metric_expression")

    validate(node)
    return node


@dataclass(frozen=True)
class Quantity:
    value: Decimal
    unit: tuple[tuple[str, int], ...] = ()

    def calculate(self, other, op):
        if op in (operator.add, operator.sub):
            if self.unit != other.unit:
                raise MetricError("unit_mismatch")
            unit = self.unit
        else:
            if op == operator.truediv and other.value == 0:
                raise MetricError("zero_denominator")
            powers = dict(self.unit)
            for name, power in other.unit:
                powers[name] = powers.get(name, 0) + (power if op == operator.mul else -power)
            unit = tuple(sorted((name, power) for name, power in powers.items() if power))
        return Quantity(op(self.value, other.value), unit)


def _quantity(row):
    if not row or row["value"] is None:
        raise MetricError((row or {}).get("reason") or "missing_input")
    if row["unit"] == "percent":
        return Quantity(row["value"] / 100)
    if row["unit"] in ("multiple", "number", "fraction", None):
        return Quantity(row["value"])
    return Quantity(row["value"], ((row["unit"], 1),))


def _period_index(row, period):
    year, slot = row["fiscal_year"], row["fiscal_slot"]
    step = 2 if period == "half_year" else 4
    if period == "annual":
        return year
    if period == "half_year":
        return year * step + (slot // 2) - 1
    return year * step + slot - 1


def _expected_unit(unit):
    if unit in {"multiple", "number", "percent", "fraction"}:
        return ()
    return ((unit, 1),)


class MetricStore:
    def __init__(self, root: Path):
        self.path = root / "market" / "metrics"

    def list(self):
        return [json.loads(path.read_text(encoding="utf-8")) for path in sorted(self.path.glob("*.json"))]

    def get(self, identifier):
        if identifier.startswith("metric-version:"):
            path = self.path / "versions" / (safe_key(identifier.split(":", 1)[1]) + ".json")
        else:
            path = self.path / (safe_key(identifier.removeprefix("metric:")) + ".json")
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise MetricError("metric_not_found") from None

    def save(self, definition: MetricDefinition):
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", definition.key):
            raise ValueError("invalid_metric_key")
        names = {*definition.inputs, *definition.parameters}
        if (
            set(definition.inputs) & set(definition.parameters)
            or names & FUNCTIONS
            or not definition.inputs
        ):
            raise ValueError("invalid_metric_variables")
        if any(not re.fullmatch(r"[A-Za-z_]\w*", name) for name in names):
            raise ValueError("invalid_metric_variables")
        if any(
            type(value) not in (float, int) or number(value) is None
            for value in definition.parameters.values()
        ):
            raise ValueError("invalid_metric_parameters")
        compile_expression(definition.expression, names)
        resolved = {}
        for variable, source in definition.inputs.items():
            if source.startswith(("metric:", "metric-version:")):
                dependent = self.get(source)
                if dependent["period"] != definition.period:
                    raise ValueError("metric_period_mismatch")
                if definition.key == dependent["key"] or definition.key in dependent.get(
                    "ancestor_keys", []
                ):
                    raise ValueError("metric_dependency_cycle")
                resolved[variable] = {
                    "metric_version": dependent["current_version"],
                    "ancestor_keys": [dependent["key"], *dependent.get("ancestor_keys", [])],
                }
            else:
                resolved[variable] = {"field": source}
        value = definition.model_dump(exclude={"base_version"})
        value["resolved_inputs"] = resolved
        value["ancestor_keys"] = sorted(
            {key for item in resolved.values() for key in item.get("ancestor_keys", [])}
        )
        digest = hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        version = f"metric-version:{digest}"
        value.update(id=f"metric:{definition.key}", version=version, current_version=version)
        path = self.path / f"{definition.key}.json"
        with write_lock(path.with_suffix(".lock")):
            if path.exists():
                current = self.get(definition.key)
                if current["version"] == version:
                    return current
                if definition.base_version != current["version"]:
                    raise MetricError("version_conflict")
            elif definition.base_version is not None:
                raise MetricError("version_conflict")
            version_path = self.path / "versions" / f"{digest}.json"
            if not version_path.exists():
                atomic_json(version_path, value)
            atomic_json(path, value)
        return value


def _evaluate(node, resolve, index, periods):
    def eval_at(expr, offset=index):
        return _evaluate(expr, resolve, offset, periods)

    match node:
        case ast.Constant(value=value):
            return Quantity(number(value))
        case ast.Name(id=name):
            return resolve(name, index)
        case ast.UnaryOp(op=op, operand=operand):
            result = eval_at(operand)
            return Quantity(-result.value if isinstance(op, ast.USub) else result.value, result.unit)
        case ast.BinOp(left=left, op=op, right=right):
            return eval_at(left).calculate(eval_at(right), OPERATORS[type(op)])
        case ast.Call(func=ast.Name(id=name), args=args):
            if name in {"lag", "rolling_sum", "rolling_mean"}:
                distance = args[1].value
                start = index - (distance if name == "lag" else distance - 1)
                if any(point not in periods for point in range(start, index + 1)):
                    raise MetricError("period_gap")
                result = eval_at(args[0], start)
                if name == "lag":
                    return result
                for point in range(start + 1, index + 1):
                    result = result.calculate(eval_at(args[0], point), operator.add)
                return (
                    result.calculate(Quantity(Decimal(distance)), operator.truediv)
                    if name == "rolling_mean"
                    else result
                )
            values = [eval_at(arg) for arg in args]
            if name == "ratio":
                return values[0].calculate(values[1], operator.truediv)
            if name == "growth":
                if values[0].unit != values[1].unit:
                    raise MetricError("unit_mismatch")
                if values[1].value <= 0:
                    raise MetricError("nonpositive_base")
                return Quantity(values[0].value / values[1].value - 1)
            if any(value.unit != values[0].unit for value in values):
                raise MetricError("unit_mismatch")
            if name == "abs":
                return Quantity(abs(values[0].value), values[0].unit)
            return (min if name == "min" else max)(values, key=lambda value: value.value)
    raise MetricError("invalid_metric_expression")


def compute(service, request: MetricRequest):
    store = MetricStore(service.cache.root)
    definition = store.get(request.metric_id)
    if not request.symbols:
        raise ValueError("instrument_required")
    if set(request.parameters) - set(definition["parameters"]):
        raise ValueError("unknown_metric_parameter")
    if any(
        type(value) not in (float, int) or number(value) is None for value in request.parameters.values()
    ):
        raise ValueError("invalid_metric_parameters")
    as_of = stamp(request.as_of) if request.pit_mode == "as_filed" else None
    captured_before = stamp(request.captured_before) if request.captured_before else None
    results = []
    for symbol in request.symbols:
        instrument = service.instruments.resolve(symbol)
        manifest = service.cache.manifest("facts", instrument.issuer_id)
        rows = service.cache.read("facts", instrument.issuer_id, manifest)
        rows = financial_view(
            visible(rows, as_of, captured_before), definition["period"], instrument.market
        )
        fields, periods = defaultdict(list), {}
        for row in rows:
            if row["fiscal_year"] is None or row["fiscal_slot"] is None:
                continue
            index = _period_index(row, definition["period"])
            fields[(index, row["metric_id"])].append(row)
            periods[index] = row
        compiled = {}

        def evaluate(version, index, overrides, *, compiled=compiled, fields=fields, periods=periods):
            version_id = version["current_version"]
            if version_id not in compiled:
                compiled[version_id] = compile_expression(
                    version["expression"],
                    {*version["inputs"], *version["parameters"]},
                )
            parameters = {**version["parameters"], **overrides}

            def resolve(name, point):
                if name in parameters:
                    return Quantity(number(parameters[name]))
                target = version["resolved_inputs"][name]
                if "metric_version" in target:
                    return evaluate(store.get(target["metric_version"]), point, {})
                options = fields.get((point, target["field"]), [])
                if len({(r["currency"], r["unit"], r["scope"]) for r in options}) > 1:
                    raise MetricError("ambiguous_input_basis")
                return _quantity(max(options, key=version_key, default=None))

            result = _evaluate(compiled[version_id], resolve, index, periods)
            if result.unit != _expected_unit(version["unit"]):
                raise MetricError("unit_mismatch")
            return result

        output = []
        for index, anchor in sorted(periods.items(), reverse=True):
            end = anchor["period_end"]
            if (request.start and end < str(request.start)) or (request.end and end > str(request.end)):
                continue
            try:
                result = evaluate(definition, index, request.parameters)
                value, reason = result.value * (100 if definition["unit"] == "percent" else 1), None
            except MetricError as exc:
                value, reason = None, str(exc)
            output.append(
                {
                    "period_end": end,
                    "fiscal_year": anchor["fiscal_year"],
                    "fiscal_period": anchor["fiscal_period"],
                    "value": value,
                    "reason": reason,
                    "unit": definition["unit"],
                }
            )
        results.append(
            {
                "instrument_id": instrument.instrument_id,
                "issuer_id": instrument.issuer_id,
                "data_version": manifest.get("data_version"),
                "metric_id": definition["id"],
                "metric_version": definition["current_version"],
                "total": len(output),
                "rows": output[request.offset : request.offset + request.limit],
            }
        )
    return json_data({"results": results, "metadata": service.metadata, "agent_tokens": 0})
