"""Decimal range-impact calculations and evidence ranking."""

from collections import defaultdict
from decimal import Decimal, localcontext

from research_data.contracts import json_data

from .formulas import FormulaError
from .model_graph import source_refs

CONTESTED = {"belief_contested", "belief_superseded"}
UNVERIFIED = {"belief_unverified", "belief_missing", "belief_corrupted"}


def _bound(value):
    if type(value) in (int, float, Decimal):
        number = Decimal(str(value))
        if number.is_finite():
            return number
    return None


def _bounds(spec, base, fallback_pct):
    hint = spec.get("range_hint")
    hint = hint if isinstance(hint, dict) else {}
    low, high = _bound(hint.get("min")), _bound(hint.get("max"))
    if low is not None and high is not None and low < high:
        return min(base, low), max(base, high), "range_hint"
    if base:
        delta = abs(base) * Decimal(str(fallback_pct)) / 100
        return base - delta, base + delta, "fallback_pct"
    step = _bound(hint.get("step"))
    step = step if step is not None and step > 0 else Decimal(1)
    return -step, step, "fallback_zero"


def _evidence(model, key, spec, codes):
    refs = model.belief_refs.get(key, [])
    judgment = spec.get("stance_kind") == "judgment"
    unsupported = not refs and not source_refs(spec)
    reasons = [f"linked_{code}" for code in ("belief_contested", "belief_superseded") if code in codes]
    if codes & UNVERIFIED:
        reasons.append("linked_belief_unverified")
    if judgment:
        reasons.append("judgment_stance")
    if unsupported:
        reasons.append("no_source_or_belief")
    if codes & CONTESTED:
        return "contested", reasons
    if reasons:
        return "weak", reasons
    if spec.get("stance_kind") == "fact_bound" or (
        refs and all(model.belief_index.beliefs[ref].get("evidence_status") == "verified" for ref in refs)
    ):
        return "strong", reasons
    return "partial", reasons


def _target(trace, key, offset, spec):
    cell = trace.cells[key][offset]
    if isinstance(cell, FormulaError):
        return None, None, cell.code
    return cell.result(spec), cell.dimensions, "ok"


def _compatible(endpoint, reference_dimensions):
    value, dimensions, status = endpoint
    if status in {"unit_mismatch", "currency_mismatch"} or (
        value is not None and reference_dimensions is not None and dimensions != reference_dimensions
    ):
        return None, "unit_mismatch"
    return value, status


def _item(model, request, options, key, offset, base, assumption, base_input, codes, upstream):
    spec = model.assumptions[assumption]
    target_spec = model.nodes[key]
    tier, reasons = _evidence(model, assumption, spec, codes)
    low_input = high_input = bounds_source = None
    low_output = high_output = None
    low_status = high_status = "invalid_base_input"
    if base_input is not None:
        low_input, high_input, bounds_source = _bounds(spec, base_input, options.fallback_delta_pct)
        if assumption not in upstream:
            endpoints = [base, base]
        else:
            endpoints = []
            for value in (low_input, high_input):
                if value == base_input:
                    endpoints.append(base)
                else:
                    _, trace = model._calculate(
                        request.scenario_id, {**request.overrides, assumption: value}, trace_only=True
                    )
                    endpoints.append(_target(trace, key, offset, target_spec))
        # The target specification fixes display unit, currency and scale across runs.
        # Compare inferred dimensions as well, since an expression can choose different units.
        dimensions = base[1]
        if dimensions is None:
            dimensions = next((endpoint[1] for endpoint in endpoints if endpoint[0] is not None), None)
        (low_output, low_status), (high_output, high_status) = (
            _compatible(endpoint, dimensions) for endpoint in endpoints
        )
    base_value = base[0]
    comparable = [value for value in (low_output, base_value, high_output) if value is not None]
    successful = int(low_output is not None) + int(high_output is not None)
    swing = max(comparable) - min(comparable) if successful else None
    return {
        "assumption_id": assumption,
        "label": spec["label"] if isinstance(spec.get("label"), str) else assumption,
        "base_input": base_input,
        "low_input": low_input,
        "high_input": high_input,
        "bounds_source": bounds_source,
        "low_output": low_output,
        "high_output": high_output,
        "low_status": low_status,
        "high_status": high_status,
        "delta_low": low_output - base_value if low_output is not None and base_value is not None else None,
        "delta_high": high_output - base_value
        if high_output is not None and base_value is not None
        else None,
        "swing_abs": swing,
        "swing_pct": swing / abs(base_value) if swing is not None and base_value else None,
        "status": ("failed", "partial", "ok")[successful],
        "evidence_tier": tier,
        "fragility_reasons": reasons,
    }


def elasticity_items(model, request, options, traces, key, offset, alerts):
    codes = defaultdict(set)
    for alert in alerts:
        if alert["target_kind"] == "assumption":
            codes[alert["target_id"]].add(alert["code"])
    upstream = model._upstream_assumptions.get(key, set())
    with localcontext() as context:
        context.prec = 38
        base = _target(traces, key, offset, model.nodes[key])
        items = [
            _item(
                model,
                request,
                options,
                key,
                offset,
                base,
                assumption,
                value,
                codes[assumption],
                upstream,
            )
            for assumption, value in traces.assumption_inputs.items()
        ]
        items.sort(key=lambda item: (item["swing_abs"] is None, -(item["swing_abs"] or Decimal(0))))
        for position, item in enumerate(items, start=1):
            rank = position if item["swing_abs"] is not None else None
            swing_pct = item["swing_pct"]
            trigger = None
            if swing_pct is not None and swing_pct >= Decimal("0.10"):
                trigger = "large_output_swing"
            elif swing_pct is None and rank is not None and rank <= 3:
                trigger = "top_impact_driver"
            fragile = bool(item["swing_abs"] and item["evidence_tier"] in {"contested", "weak"} and trigger)
            item.update(
                impact_rank=rank,
                fragile=fragile,
                fragility_reasons=[trigger, *item["fragility_reasons"]] if fragile else [],
            )
        return json_data(items)
