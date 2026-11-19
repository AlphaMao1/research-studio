"""Keep corporate-action factors separate and align overlapping observations."""

from collections import defaultdict
from decimal import Decimal
from statistics import median

from .transport import SourceError

TOLERANCE = Decimal("0.0025")
OHLC = ("open", "high", "low", "close")


def is_session_factor(row):
    return row["action_type"] == "factor" and (row.get("provider_factor") or 0) > 0


def factor_rows(raw, adjusted):
    by_date = {row["session_date"]: row for row in adjusted}
    out = []
    for row in raw:
        date = row["session_date"]
        reference = by_date.get(date)
        if not reference:
            continue
        ratios = [reference[k] / row[k] for k in OHLC if reference.get(k) and row.get(k)]
        if not ratios:
            continue
        factor = median(ratios)
        if any(abs(ratio / factor - 1) > TOLERANCE for ratio in ratios):
            raise SourceError("non_multiplicative_adjustment")
        out.append(
            {
                "ex_date": date,
                "action_type": "factor",
                "provider": row["provider"],
                "provider_factor": factor,
                "currency": row["currency"],
            }
        )
    return out


def align_factors(existing, incoming):
    by_provider = defaultdict(dict)
    new = defaultdict(dict)
    for rows, groups in ((existing, by_provider), (incoming, new)):
        for row in rows:
            if is_session_factor(row):
                groups[row["provider"]][row["ex_date"]] = row
    for provider, reference in new.items():
        old = by_provider[provider]
        if not old:
            continue
        overlap = sorted(set(reference) & set(old))
        if not overlap:
            raise SourceError("adjustment_overlap_missing")
        ratios = [old[day]["provider_factor"] / reference[day]["provider_factor"] for day in overlap]
        scale = median(ratios)
        if any(abs(ratio / scale - 1) > TOLERANCE for ratio in ratios):
            raise SourceError("adjustment_basis_changed_between_windows")
        for row in reference.values():
            row["provider_factor"] *= scale


def select_bars(rows, preferred, factor_keys=None):
    by_day = {}
    ranks = {provider: index for index, provider in enumerate(preferred)}

    def ranking(row):
        has_factor = factor_keys is None or (row["provider"], row["session_date"]) in factor_keys
        return not has_factor, ranks.get(row["provider"], len(ranks))

    for row in sorted(rows, key=ranking, reverse=True):
        by_day[row["session_date"]] = row
    return sorted(by_day.values(), key=lambda row: row["session_date"])


def forward(bars, actions, end=None, basis_bar=None):
    by_provider = defaultdict(dict)
    for action in actions:
        if is_session_factor(action) and (not end or action["ex_date"] <= end):
            by_provider[action["provider"]][action["ex_date"]] = action["provider_factor"]
    if not bars:
        return [], []
    basis = basis_bar or bars[-1]
    basis_day = basis["session_date"]
    out, missing = [], []
    for row in bars:
        factors = by_provider[row["provider"]]
        factor = factors.get(row["session_date"])
        reference = factors.get(basis_day)
        if factor is None or reference is None:
            out.append({**row, **dict.fromkeys(OHLC), "reason": "adjustment_basis_missing"})
            missing.append(f"adjustment_basis_missing:{row['session_date']}")
            continue
        ratio = factor / reference
        out.append(
            {
                **row,
                **{key: row[key] * ratio if row.get(key) is not None else None for key in OHLC},
                "adjust": "forward",
                "adjustment_basis": basis_day,
                "factor": ratio,
            }
        )
    return out, missing
