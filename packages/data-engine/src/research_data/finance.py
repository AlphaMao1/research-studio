"""Financial facts, disclosure versions and period arithmetic."""

from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from itertools import pairwise
from zoneinfo import ZoneInfo

from .storage import now

SHANGHAI = ZoneInfo("Asia/Shanghai")
NEW_YORK = ZoneInfo("America/New_York")
ONE_DAY = timedelta(days=1)
FLOW = {"Q_flow", "YTD_flow", "H1_flow", "FY_flow", "H2_flow"}
STATEMENTS = {
    "income": {
        "revenue",
        "operating_revenue",
        "net_profit",
        "consolidated_net_profit",
        "operating_income",
        "rd_expense",
        "gross_profit",
        "basic_eps",
        "diluted_eps",
    },
    "balance": {
        "total_assets",
        "total_liabilities",
        "parent_equity",
        "total_equity",
        "monetary_funds",
        "cash_and_equivalents",
        "inventory",
    },
    "cashflow": {
        "operating_cashflow",
        "investing_cashflow",
        "financing_cashflow",
        "capital_expenditure",
        "cash_and_equivalents_end",
    },
    "financial_details": {"roe", "gross_margin", "deducted_net_profit", "debt_asset_ratio"},
}


def number(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = Decimal(str(value).strip().replace(",", ""))
    except (InvalidOperation, ValueError):
        return None
    return parsed if parsed.is_finite() else None


def day(value):
    text = str(value or "")[:10]
    if len(text) == 8 and text.isdigit():
        text = f"{text[:4]}-{text[4:6]}-{text[6:]}"
    return date.fromisoformat(text).isoformat()


def stamp(value, zone=UTC):
    """Date-only disclosures become available after the close of their calendar day."""
    if not value:
        return None
    text = str(value).strip()
    if len(text) <= 10 or text[11:] == "00:00:00":
        parsed = datetime.fromisoformat(day(text) + "T23:59:59.999999").replace(tzinfo=zone)
    else:
        parsed = datetime.fromisoformat(text)
        if not parsed.tzinfo:
            parsed = parsed.replace(tzinfo=zone)
    return parsed.astimezone(UTC).isoformat(timespec="microseconds")


def classify(start, end):
    if not start:
        return "point_balance", None
    days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    for low, high, kind, slot in (
        (75, 105, "Q_flow", 1),
        (160, 200, "H1_flow", 2),
        (245, 295, "YTD_flow", 3),
        (350, 385, "FY_flow", 4),
    ):
        if low <= days <= high:
            return kind, slot
    return "duration", None


def fact(
    issuer_id,
    metric_id,
    source_tag,
    *,
    start,
    end,
    year,
    slot,
    kind,
    value,
    currency,
    provider,
    release_id,
    public_at,
    captured_at=None,
    accepted_at=None,
    scope="consolidated",
    unit=None,
    **extra,
):
    seen = captured_at or now()
    if metric_id.endswith("eps"):
        kind = "per_share"
    if metric_id in {"roe", "gross_margin", "debt_asset_ratio"}:
        kind = "ratio"
    period = (
        "FY"
        if slot == 4 and (not start or classify(start, end)[1] == 4)
        else (
            "H1" if slot == 2 and start and classify(start, end)[1] == 2 else f"Q{slot}" if slot else None
        )
    )
    return {
        "issuer_id": issuer_id,
        "metric_id": metric_id,
        "source_tag": source_tag,
        "period_start": start,
        "period_end": end,
        "fiscal_year": year,
        "fiscal_period": period,
        "fiscal_slot": slot,
        "measure_kind": kind,
        "currency": currency,
        "unit": unit or currency,
        "value": value,
        "scale": 1,
        "scope": scope,
        "provider": provider,
        "release_id": release_id,
        "accepted_at": accepted_at,
        "public_at": public_at,
        "first_seen_at": seen,
        "captured_at": seen,
        **extra,
    }


def version_key(row):
    return (
        row.get("public_at") or "",
        row.get("accepted_at") or "",
        -(row.get("concept_priority") or 0),
        row.get("captured_at") or "",
        row.get("release_id") or "",
    )


def visible(rows, as_of=None, captured_before=None):
    return [
        row
        for row in rows
        if (as_of is None or (row.get("public_at") and row["public_at"] <= as_of))
        and (
            captured_before is None
            or ((seen := row.get("first_seen_at") or row.get("captured_at")) and seen <= captured_before)
        )
    ]


def _basis(row):
    return tuple(row.get(key) for key in ("issuer_id", "metric_id", "scope", "currency", "unit"))


def _pick(rows, key):
    selected = {}
    for row in rows:
        identity = key(row)
        if identity not in selected or version_key(row) > version_key(selected[identity]):
            selected[identity] = row
    return list(selected.values())


def _next_day(end):
    return (date.fromisoformat(end) + ONE_DAY).isoformat()


def _shift_quarter_end(end, shift):
    boundary = date.fromisoformat(end) + ONE_DAY
    month = boundary.year * 12 + boundary.month - 1 + shift * 3
    return (date(month // 12, month % 12 + 1, 1) - ONE_DAY).isoformat()


def _derived(anchor, kind, fiscal_period, start, terms, reason=None):
    if reason is None and any(row["value"] is None for _, row in terms):
        reason = "missing_input"
    value = None if reason else sum(coef * row["value"] for coef, row in terms)
    inputs = [row for _, row in terms]
    return {
        **anchor,
        "measure_kind": kind,
        "fiscal_period": fiscal_period,
        "period_start": start,
        "value": value,
        "reason": reason,
        "derived": True,
        "public_at": max((row.get("public_at") for row in inputs), default=None)
        if inputs and all(row.get("public_at") for row in inputs)
        else None,
        "first_seen_at": max((r["first_seen_at"] for r in inputs), default=anchor["first_seen_at"]),
        "captured_at": max((r["captured_at"] for r in inputs), default=anchor["captured_at"]),
        "accepted_at": None,
        "input_release_ids": list(
            dict.fromkeys(
                release
                for row in inputs
                for release in (row.get("input_release_ids") or [row["release_id"]])
            )
        ),
    }


def _derive_years(rows, hk_half_year):
    quarters, halves, annuals = {}, {}, {}
    cumulative = {}
    for row in sorted(rows, key=version_key):
        kind, year, slot = row["measure_kind"], row["fiscal_year"], row["fiscal_slot"]
        if not year or not slot:
            continue
        if kind == "Q_flow":
            quarters[(year, slot)] = row
            if slot == 1:
                cumulative[(year, 1)] = row
        elif kind in {"H1_flow", "YTD_flow", "FY_flow"}:
            cumulative[(year, slot)] = row
            if kind == "H1_flow":
                halves[(year, 1)] = row
            elif kind == "FY_flow":
                annuals[year] = row
    for (year, slot), row in sorted(cumulative.items()):
        if slot == 1:
            continue
        before = cumulative.get((year, slot - 1))
        if before and before["period_start"] == row["period_start"]:
            start = _next_day(before["period_end"])
            if classify(start, row["period_end"])[0] == "Q_flow":
                derived = _derived(row, "Q_flow", f"Q{slot}", start, [(1, row), (-1, before)])
                direct = quarters.get((year, slot))
                if direct is None or (derived["public_at"] or "") > (direct.get("public_at") or ""):
                    quarters[(year, slot)] = derived
    for year, full in annuals.items():
        half = halves.get((year, 1))
        if half and half["period_start"] == full["period_start"]:
            start = _next_day(half["period_end"])
            if classify(start, full["period_end"])[0] == "H1_flow":
                halves[(year, 2)] = _derived(full, "H2_flow", "H2", start, [(1, full), (-1, half)])
    if hk_half_year:
        for (year, slot), row in cumulative.items():
            if slot not in (2, 4):
                continue
            for quarter in (1, 2, 3) if slot == 2 else (3, 4):
                if (year, quarter) not in quarters:
                    end = _shift_quarter_end(row["period_end"], quarter - slot)
                    quarters[(year, quarter)] = _derived(
                        {**row, "period_end": end, "fiscal_slot": quarter},
                        "Q_flow",
                        f"Q{quarter}",
                        None,
                        [(1, row)],
                        "not_reported",
                    )
    else:
        for (year, slot), row in cumulative.items():
            if slot != 1 and (year, slot) not in quarters:
                quarters[(year, slot)] = _derived(row, "Q_flow", f"Q{slot}", None, [(1, row)], "period_gap")
    return quarters, halves, annuals


def _ttm(quarters, halves, annuals):
    result = {}
    for (year, slot), row in quarters.items():
        if row.get("reason") == "not_reported":
            continue
        points = [divmod(year * 4 + slot - 1 - shift, 4) for shift in range(3, -1, -1)]
        window = [quarters.get((yr, index + 1)) for yr, index in points]
        if all(point and point["value"] is not None and point["period_start"] for point in window) and all(
            _next_day(left["period_end"]) == right["period_start"] for left, right in pairwise(window)
        ):
            result[row["period_end"]] = _derived(
                row,
                "TTM",
                row["fiscal_period"],
                window[0]["period_start"],
                [(1, q) for q in window],
            )
        else:
            result[row["period_end"]] = _derived(
                row, "TTM", row["fiscal_period"], None, [(1, row)], "period_gap"
            )
    for year, full in annuals.items():
        result[full["period_end"]] = _derived(full, "TTM", "FY", full["period_start"], [(1, full)])
    for (year, half_number), half in halves.items():
        if half_number != 1:
            continue
        previous_full, previous_half = annuals.get(year - 1), halves.get((year - 1, 1))
        if (
            previous_full
            and previous_half
            and previous_full["period_start"] == previous_half["period_start"]
            and _next_day(previous_full["period_end"]) == half["period_start"]
            and result.get(half["period_end"], {}).get("value") is None
        ):
            result[half["period_end"]] = _derived(
                half,
                "TTM",
                "H1",
                _next_day(previous_half["period_end"]),
                [(1, previous_full), (1, half), (-1, previous_half)],
            )
        elif half["period_end"] not in result:
            result[half["period_end"]] = _derived(half, "TTM", "H1", None, [(1, half)], "period_gap")
    return result.values()


def financial_view(rows, section, market):
    best = _pick(
        rows,
        lambda row: (
            *_basis(row),
            row["period_start"],
            row["period_end"],
            row["measure_kind"],
        ),
    )
    grouped = defaultdict(list)
    for row in best:
        grouped[_basis(row)].append(row)
    out = []
    hk_half_year = market == "HK" and not any(
        row["fiscal_slot"] in (1, 3) for row in best if row.get("public_at") or row["value"] is not None
    )
    for group in grouped.values():
        flows = [row for row in group if row["measure_kind"] in FLOW]
        nonflows = [row for row in group if row["measure_kind"] not in FLOW]
        quarters, halves, annuals = _derive_years(flows, hk_half_year)
        if section == "quarterly":
            out.extend(quarters.values())
            out.extend(
                row
                for row in nonflows
                if row["measure_kind"] == "point_balance"
                or classify(row["period_start"], row["period_end"])[0] == "Q_flow"
            )
        elif section == "annual":
            out.extend(annuals.values())
            out.extend(
                row
                for row in nonflows
                if row["fiscal_slot"] == 4
                and (not row["period_start"] or classify(row["period_start"], row["period_end"])[1] == 4)
            )
        elif section == "cumulative":
            out.extend(
                row
                for row in group
                if (row["measure_kind"] != "Q_flow" or row["fiscal_slot"] == 1)
                and (
                    row["measure_kind"] != "per_share"
                    or row["fiscal_slot"] == 1
                    or classify(row["period_start"], row["period_end"])[0] != "Q_flow"
                )
            )
        elif section == "ttm":
            out.extend(_ttm(quarters, halves if hk_half_year else {}, annuals))
        elif section == "half_year":
            out.extend(halves.values())
        else:
            out.extend(group)
            out.extend(row for row in quarters.values() if row.get("derived") and row["value"] is not None)
            out.extend(row for row in halves.values() if row.get("derived"))
    return out
