"""Whitelisted formula syntax and dimension-aware scalar evaluation."""

import ast
import operator
import re
from dataclasses import dataclass
from decimal import Decimal
from functools import lru_cache

from .tables import decimal

OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
COMPARISONS = {
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.LtE: operator.le,
    ast.Gt: operator.gt,
    ast.GtE: operator.ge,
}
ARITIES = {
    "where": (3, 3),
    "min": (1, None),
    "max": (1, None),
    "abs": (1, 1),
    "clamp": (3, 3),
    "round": (1, 2),
    "lag": (2, 2),
    "diff": (2, 2),
    "growth": (2, 2),
    "cum_sum": (1, 1),
    "sum": (1, None),
    "mean": (1, None),
    "fx": (3, 3),
}
UNIT_FACTORS = {"%": Decimal(".01"), "percent": Decimal(".01"), "bps": Decimal(".0001")}
DIMENSIONLESS = {None, "", "1", "number", "ratio", "multiple", *UNIT_FACTORS}
CURRENCY = re.compile(r"[A-Z]{3}")
CURRENCY_PREFIX = "currency:"
# Common codes can also be specified directly in unit strings such as USD/share.
INLINE_CURRENCIES = {
    "AUD",
    "BRL",
    "CAD",
    "CHF",
    "CNY",
    "EUR",
    "GBP",
    "HKD",
    "INR",
    "JPY",
    "KRW",
    "MXN",
    "NOK",
    "NZD",
    "SEK",
    "SGD",
    "TWD",
    "USD",
    "ZAR",
}


class FormulaError(ValueError):
    def __init__(self, code, detail=None):
        super().__init__(code)
        self.code = code
        self.detail = detail


def _scale_value(raw_scale):
    scale = decimal(raw_scale if raw_scale not in ("", None) else 1)
    if scale <= 0:
        raise FormulaError("invalid_scale")
    return scale


def scale_of(spec):
    return _scale_value(spec.get("scale"))


@lru_cache(maxsize=512)
def _cached_unit_info(unit, currency, raw_scale):
    if unit is not None and not isinstance(unit, str):
        raise FormulaError("invalid_unit")
    if currency not in ("", None) and (not isinstance(currency, str) or not CURRENCY.fullmatch(currency)):
        raise FormulaError("invalid_currency")
    factor = _scale_value(raw_scale) * UNIT_FACTORS.get(unit, 1)
    dimensions = {}
    if unit not in DIMENSIONLESS:
        numerator, *denominators = unit.replace(" ", "").split("/")
        for section, sign in [(numerator, 1), *((item, -1) for item in denominators)]:
            for name in section.split("*"):
                if currency and name in {"currency", currency}:
                    name = CURRENCY_PREFIX + currency
                elif name in INLINE_CURRENCIES:
                    name = CURRENCY_PREFIX + name
                name = "share" if name == "shares" else name
                if name not in DIMENSIONLESS:
                    dimensions[name] = dimensions.get(name, 0) + sign
    if currency and (key := CURRENCY_PREFIX + currency) not in dimensions:
        if any(name.startswith(CURRENCY_PREFIX) for name in dimensions):
            raise FormulaError("currency_mismatch")
        dimensions[key] = 1
    return tuple(sorted((name, power) for name, power in dimensions.items() if power)), factor


def unit_info(spec):
    unit = spec.get("unit")
    currency = spec.get("currency")
    raw_scale = spec.get("scale")
    try:
        return _cached_unit_info(unit, currency, raw_scale)
    except TypeError:
        if unit is not None and not isinstance(unit, str):
            raise FormulaError("invalid_unit") from None
        if currency not in ("", None) and not isinstance(currency, str):
            raise FormulaError("invalid_currency") from None
        _scale_value(raw_scale)
        raise FormulaError("invalid_scale") from None


@dataclass(frozen=True)
class Quantity:
    amount: Decimal
    dimensions: tuple = ()

    @classmethod
    def read(cls, value, spec=None):
        if value is None or value == "":
            raise FormulaError("empty_input")
        dimensions, factor = unit_info(spec or {})
        return cls(decimal(value) * factor, dimensions)

    def compatible(self, other):
        if self.dimensions == other.dimensions:
            return self.dimensions
        # A bare zero is useful as an additive identity and a comparison threshold.
        if not self.dimensions and self.amount == 0:
            return other.dimensions
        if not other.dimensions and other.amount == 0:
            return self.dimensions
        left = {k for k, _ in self.dimensions if k.startswith(CURRENCY_PREFIX)}
        right = {k for k, _ in other.dimensions if k.startswith(CURRENCY_PREFIX)}
        raise FormulaError("currency_mismatch" if left and right and left != right else "unit_mismatch")

    def binary(self, other, operation):
        if operation in {ast.Add, ast.Sub}:
            dims = self.compatible(other)
        elif operation is ast.Pow:
            if other.dimensions or abs(other.amount) > 12:
                raise FormulaError("exponent_out_of_range")
            if self.dimensions and other.amount != other.amount.to_integral_value():
                raise FormulaError("dimensional_fractional_power")
            if not self.amount and other.amount < 0:
                raise FormulaError("zero_denominator")
            dims = tuple((k, n * int(other.amount)) for k, n in self.dimensions if other.amount)
        else:
            if operation is ast.Div and other.amount == 0:
                raise FormulaError("zero_denominator")
            dimensions = dict(self.dimensions)
            for key, power in other.dimensions:
                dimensions[key] = dimensions.get(key, 0) + (power if operation is ast.Mult else -power)
            dims = tuple(sorted((k, n) for k, n in dimensions.items() if n))
        return Quantity(OPERATORS[operation](self.amount, other.amount), dims)

    def in_unit(self, spec):
        if any(spec.get(key) not in ("", None) for key in ("unit", "currency")):
            target, _ = unit_info(spec)
            self.compatible(Quantity(Decimal(1), target))
            return Quantity(self.amount, target)
        return self

    def result(self, spec):
        _, factor = unit_info(spec)
        if any(spec.get(key) not in ("", None) for key in ("unit", "currency")):
            target, _ = unit_info(spec)
            self.compatible(Quantity(Decimal(1), target))
        return decimal(self.amount / factor)


@dataclass(frozen=True)
class CompiledFormula:
    expression: ast.expr
    direct_limits: dict[str, int | None]
    delayed_deps: set[str]

    def direct_at(self, period):
        return {key for key, limit in self.direct_limits.items() if limit is None or period < limit}


def compile_formula(expression):
    expr, direct, _ = compile_formula_detailed(expression)
    return expr, direct


def compile_formula_detailed(expression):
    compiled = compile_period_formula(expression)
    return compiled.expression, set(compiled.direct_limits), compiled.delayed_deps


def compile_period_formula(expression):
    if not isinstance(expression, str) or not expression.strip():
        raise FormulaError("expression_missing")
    if len(expression) > 4096:
        raise FormulaError("expression_too_complex")
    try:
        expr = ast.parse(expression.strip(), mode="eval").body
    except (SyntaxError, ValueError, RecursionError) as exc:
        raise FormulaError("invalid_expression") from exc
    if sum(1 for _ in ast.walk(expr)) > 128:
        raise FormulaError("expression_too_complex")
    direct, limited, delayed_deps = set(), {}, set()

    def visit(node, delayed=False, limit=None):
        if isinstance(node, ast.Name):
            if delayed:
                delayed_deps.add(node.id)
            elif limit is None:
                direct.add(node.id)
            else:
                limited[node.id] = max(limit, limited.get(node.id, 0))
        elif isinstance(node, ast.Constant) and type(node.value) in {int, float, bool}:
            if type(node.value) is not bool:
                decimal(node.value)
        elif isinstance(node, ast.BinOp) and type(node.op) in OPERATORS:
            visit(node.left, delayed, limit)
            visit(node.right, delayed, limit)
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub, ast.Not)):
            visit(node.operand, delayed, limit)
        elif isinstance(node, ast.BoolOp) and isinstance(node.op, (ast.And, ast.Or)):
            for value in node.values:
                visit(value, delayed, limit)
        elif isinstance(node, ast.Compare) and all(type(op) in COMPARISONS for op in node.ops):
            for value in [node.left, *node.comparators]:
                visit(value, delayed, limit)
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ARITIES:
            name = node.func.id
            lower, upper = ARITIES[name]
            if len(node.args) < lower or (upper is not None and len(node.args) > upper):
                raise FormulaError("invalid_function_arity", name)
            if node.keywords and (
                name != "lag" or len(node.keywords) != 1 or node.keywords[0].arg != "initial"
            ):
                raise FormulaError("invalid_function_keyword", name)
            if name in {"lag", "diff", "growth"}:
                steps = node.args[1]
                if not isinstance(steps, ast.Constant) or type(steps.value) is not int or steps.value <= 0:
                    raise FormulaError("invalid_period_offset")
            for index, value in enumerate(node.args):
                if name == "fx" and index == 2:
                    if (
                        not isinstance(value, ast.Constant)
                        or not isinstance(value.value, str)
                        or not (CURRENCY.fullmatch(value.value))
                    ):
                        raise FormulaError("invalid_currency")
                    continue
                visit(value, delayed or (name == "lag" and index == 0), limit)
            for keyword in node.keywords:
                # A lag's initial branch contributes direct edges only until its offset is available.
                offset = node.args[1].value
                visit(keyword.value, delayed, offset if limit is None else min(limit, offset))
        else:
            raise FormulaError("unsupported_expression", type(node).__name__)

    visit(expr)
    return CompiledFormula(expr, limited | dict.fromkeys(direct), delayed_deps)


def quantity(value):
    if isinstance(value, Quantity):
        return value
    if isinstance(value, bool):
        return Quantity(Decimal(int(value)))
    raise FormulaError("numeric_value_required")


def truth(value):
    if isinstance(value, bool):
        return value
    return quantity(value).amount != 0


class Evaluator:
    def __init__(self, resolve, has_calendar):
        self.resolve = resolve
        self.has_calendar = has_calendar
        self.cumulative = {}

    def evaluate(self, node, period, spec, *, node_key=None):
        def evaluate(value, at=period):
            return self.evaluate(value, at, spec, node_key=node_key)

        if isinstance(node, ast.Constant):
            return node.value if isinstance(node.value, bool) else Quantity.read(node.value)
        if isinstance(node, ast.Name):
            return self.resolve(node.id, period)
        if isinstance(node, ast.BinOp):
            return quantity(evaluate(node.left)).binary(quantity(evaluate(node.right)), type(node.op))
        if isinstance(node, ast.UnaryOp):
            value = evaluate(node.operand)
            if isinstance(node.op, ast.Not):
                return not truth(value)
            value = quantity(value)
            return Quantity(-value.amount, value.dimensions) if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.BoolOp):
            values = (truth(evaluate(arg)) for arg in node.values)
            return all(values) if isinstance(node.op, ast.And) else any(values)
        if isinstance(node, ast.Compare):
            left = quantity(evaluate(node.left))
            for operation, arg in zip(node.ops, node.comparators, strict=True):
                right = quantity(evaluate(arg))
                left.compatible(right)
                if not COMPARISONS[type(operation)](left.amount, right.amount):
                    return False
                left = right
            return True

        name = node.func.id
        if name == "where":
            return evaluate(node.args[1] if truth(evaluate(node.args[0])) else node.args[2])
        if name in {"lag", "diff", "growth", "cum_sum"}:
            if not self.has_calendar:
                raise FormulaError("calendar_required")
            return self.temporal(node, period, spec, node_key)
        args = [quantity(evaluate(arg)) for arg in (node.args[:2] if name == "fx" else node.args)]
        value = args[0]
        if name == "abs":
            return Quantity(abs(value.amount), value.dimensions)
        if name == "round":
            digits = args[1] if len(args) == 2 else Quantity(Decimal(0))
            if (
                digits.dimensions
                or digits.amount != digits.amount.to_integral_value()
                or abs(digits.amount) > 12
            ):
                raise FormulaError("invalid_round_precision")
            # Round in the node's requested display units when those units are specified.
            factor = unit_info(spec)[1]
            return Quantity(round(value.amount / factor, int(digits.amount)) * factor, value.dimensions)
        if name == "fx":
            return self.exchange(value, args[1], node.args[2].value)
        dims = value.dimensions
        for arg in args[1:]:
            dims = Quantity(value.amount if value.dimensions == dims else Decimal(1), dims).compatible(arg)
        amounts = [arg.amount for arg in args]
        if name == "clamp":
            if amounts[1] > amounts[2]:
                raise FormulaError("invalid_clamp_bounds")
            amount = min(max(amounts[0], amounts[1]), amounts[2])
        elif name in {"min", "max"}:
            amount = min(amounts) if name == "min" else max(amounts)
        else:
            amount = sum(amounts)
            if name == "mean":
                amount /= len(amounts)
        return Quantity(amount, dims)

    def temporal(self, node, period, spec, node_key):
        name = node.func.id
        arg = node.args[0]
        if name == "cum_sum":
            values = self.cumulative.setdefault((node_key, node), {})
            for at in range(len(values), period + 1):
                try:
                    current = quantity(self.evaluate(arg, at, spec, node_key=node_key))
                    previous = values.get(at - 1)
                    if isinstance(previous, FormulaError):
                        raise previous
                    values[at] = previous.binary(current, ast.Add) if previous is not None else current
                except FormulaError as exc:
                    values[at] = exc
            result = values[period]
            if isinstance(result, FormulaError):
                raise result
            return result

        previous = period - node.args[1].value
        if previous < 0:
            if name == "lag" and node.keywords:
                initial = node.keywords[0].value
                literal = initial.operand if isinstance(initial, ast.UnaryOp) else initial
                value = self.evaluate(initial, period, spec, node_key=node_key)
                if isinstance(literal, ast.Constant) and type(literal.value) in {int, float}:
                    return Quantity.read(quantity(value).amount, spec)
                return value
            raise FormulaError("period_gap")
        try:
            past = self.evaluate(arg, previous, spec, node_key=node_key)
        except FormulaError as exc:
            if exc.code in {"period_gap", "empty_input"}:
                raise FormulaError("period_gap", exc.detail) from exc
            raise
        if name == "lag":
            return past
        current, past = quantity(self.evaluate(arg, period, spec, node_key=node_key)), quantity(past)
        difference = current.binary(past, ast.Sub)
        return difference if name == "diff" else difference.binary(past, ast.Div)

    @staticmethod
    def exchange(value, rate, target):
        source = [item for item in value.dimensions if item[0].startswith(CURRENCY_PREFIX)]
        target = CURRENCY_PREFIX + target
        if len(source) != 1 or source[0][1] != 1 or rate.amount <= 0:
            raise FormulaError("invalid_fx_conversion")
        if rate.dimensions:
            expected = tuple(sorted(((source[0][0], -1), (target, 1)))) if source[0][0] != target else ()
            if rate.dimensions != expected:
                raise FormulaError("currency_mismatch")
        dims = dict(value.dimensions)
        del dims[source[0][0]]
        dims[target] = 1
        return Quantity(value.amount * rate.amount, tuple(sorted(dims.items())))
