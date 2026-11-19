import hashlib
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from research_data.prices import align_factors, forward, select_bars
from research_data.storage import Cache
from research_data.transport import SourceError


def _factor(day, value):
    return {
        "ex_date": day,
        "provider": "sample",
        "action_type": "factor",
        "provider_factor": Decimal(value),
        "currency": "CNY",
    }


def test_overlap_rebases_uniform_scale_and_rejects_factor_jump(tmp_path):
    cache = Cache(tmp_path)
    key = "CN.SH.688008"
    old = [_factor("2025-01-02", "0.5"), _factor("2025-01-03", "1")]
    first = cache.update("actions", key, old, "2025-01-02", "2025-01-03", [], validate=align_factors)
    with pytest.raises(SourceError, match="adjustment_basis_changed_between_windows"):
        cache.update(
            "actions",
            key,
            [
                _factor("2025-01-02", "0.25"),
                _factor("2025-01-03", "0.60"),
            ],
            "2025-01-02",
            "2025-01-03",
            [],
            validate=align_factors,
        )
    assert cache.manifest("actions", key) == first
    next_version = cache.update(
        "actions",
        key,
        [
            _factor("2025-01-02", "0.25"),
            _factor("2025-01-03", "0.5"),
            _factor("2025-01-06", "0.5"),
        ],
        "2025-01-02",
        "2025-01-06",
        [],
        validate=align_factors,
    )
    bars = [
        {
            "session_date": day,
            "provider": "sample",
            "open": Decimal(close),
            "close": Decimal(close),
            "high": Decimal(close),
            "low": Decimal(close),
        }
        for day, close in [("2025-01-02", "100"), ("2025-01-03", "50"), ("2025-01-06", "51")]
    ]
    adjusted, missing = forward(bars, cache.read("actions", key))
    assert not missing
    assert [r["close"] for r in adjusted] == [50, 50, 51]
    assert cache.read("actions", key, first) == old
    assert next_version["data_version"] != first["data_version"]
    assert not list(tmp_path.rglob("*.duckdb"))


def test_concurrent_writes_preserve_both_windows(tmp_path):
    cache = Cache(tmp_path)
    subject = "CN.BJ.920123"

    def store(day):
        return cache.update(
            "bars",
            subject,
            [
                {
                    "session_date": day,
                    "provider": "sample",
                    "close": Decimal("12.10"),
                }
            ],
            day,
            day,
            [],
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(store, ("2025-09-30", "2025-10-09")))
    active = cache.manifest("bars", subject)["partitions"][0]
    path = cache.market / active["path"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == active["sha256"]
    assert {r["session_date"] for r in cache.read("bars", subject)} == {"2025-09-30", "2025-10-09"}


def test_forward_returns_gap_for_raw_bar_without_factors():
    rows = [
        {"session_date": "2025-01-02", "provider": "alternate", "close": Decimal(9)},
        {"session_date": "2025-01-03", "provider": "sample", "close": Decimal(12)},
    ]
    selected = select_bars(rows, ("sample", "alternate"), {("sample", "2025-01-03")})
    adjusted, missing = forward(selected, [_factor("2025-01-03", "1")])
    assert [r["close"] for r in adjusted] == [None, 12]
    assert missing == ["adjustment_basis_missing:2025-01-02"]


def test_large_integer_with_repeating_decimal_stays_decimal128_and_prunes_old_shards(tmp_path):
    cache = Cache(tmp_path)
    subject = "HK.00700"
    for index, rev in enumerate(("150000000000", "160000000000", "170000000000"), start=1):
        cache.update(
            "facts",
            subject,
            [
                {
                    "metric_id": "revenue",
                    "period_start": "2025-01-01",
                    "period_end": f"2025-0{index}-28",
                    "measure_kind": "Q_flow",
                    "currency": "CNY",
                    "unit": "CNY",
                    "scope": "consolidated",
                    "release_id": f"r{index}",
                    "source_tag": "rev",
                    "provider": "sample",
                    "value": Decimal(rev),
                },
                {
                    "metric_id": "gross_margin",
                    "period_start": "2025-01-01",
                    "period_end": f"2025-0{index}-28",
                    "measure_kind": "ratio",
                    "currency": None,
                    "unit": "fraction",
                    "scope": "consolidated",
                    "release_id": f"r{index}",
                    "source_tag": "gm",
                    "provider": "sample",
                    "value": Decimal(1) / Decimal(3),
                },
            ],
            "2025-01-01",
            "2025-03-31",
            [],
        )
    rows = cache.read("facts", subject)
    revs = sorted(r["value"] for r in rows if r["metric_id"] == "revenue")
    ratios = [r["value"] for r in rows if r["metric_id"] == "gross_margin"]
    assert revs == [Decimal(150_000_000_000), Decimal(160_000_000_000), Decimal(170_000_000_000)]
    assert all(abs(val - Decimal("0.3333333333")) == 0 for val in ratios)
    shard_files = list((cache.market / "facts" / subject).glob("*.parquet"))
    assert len(shard_files) <= 2
