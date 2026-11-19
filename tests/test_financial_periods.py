from datetime import date
from decimal import Decimal

import pytest
from research_data.edgar import company_facts, filing_rows
from research_data.finance import classify, fact, financial_view, stamp, visible
from research_data.instruments import Instruments


def make_fact(
    first,
    last,
    fiscal_year,
    slot,
    value,
    published,
    *,
    metric="revenue",
    currency="CNY",
    issuer="CN.SH.688008",
    scope="consolidated",
):
    return fact(
        issuer,
        metric,
        metric,
        start=first,
        end=last,
        year=fiscal_year,
        slot=slot,
        kind=classify(first, last)[0],
        value=Decimal(value),
        currency=currency,
        scope=scope,
        provider="sample",
        release_id=f"{last}:{published}",
        public_at=stamp(published),
    )


def test_beijing_aliases_and_hong_kong_counters(tmp_path):
    instruments = Instruments(tmp_path / "instruments.json")
    bj = instruments.resolve("837023.BJ")
    assert bj.instrument_id == instruments.resolve("CN:BJ:920123").instrument_id == "CN.BJ.920123"
    assert bj.windows(date(2025, 9, 30), date(2025, 10, 9), "eastmoney") == [
        (date(2025, 9, 30), date(2025, 10, 8), "837023"),
        (date(2025, 10, 9), date(2025, 10, 9), "920123"),
    ]
    assert instruments.search("lqkj")[0].instrument_id == "CN.SH.688008"
    hk = instruments.resolve("0700.HK")
    rmb = instruments.resolve("80700.HK")
    assert hk.issuer_id == rmb.issuer_id == "HK.00700"
    assert (hk.trading_currency, rmb.trading_currency) == ("HKD", "CNY")


def test_cn_differences_follow_visible_restatement_and_exclude_eps():
    q1, h1, nine, annual, change = [
        make_fact("2024-01-01", end, 2024, slot, value, published)
        for end, slot, value, published in [
            ("2024-03-31", 1, 10, "2024-04-29"),
            ("2024-06-30", 2, 30, "2024-08-29"),
            ("2024-09-30", 3, 70, "2024-10-29"),
            ("2024-12-31", 4, 100, "2025-03-28"),
            ("2024-06-30", 2, 33, "2025-06-01"),
        ]
    ]
    eps = make_fact("2024-01-01", "2024-06-30", 2024, 2, 5, "2024-08-29", metric="basic_eps")
    balance = make_fact(None, "2024-06-30", 2024, 2, 150, "2024-08-29", metric="total_assets")
    rows = [q1, h1, nine, annual, change, eps, balance]
    latest = financial_view(rows, "quarterly", "CN")
    old = financial_view(visible(rows, stamp("2024-09-01")), "quarterly", "CN")
    assert next(r["value"] for r in old if r["metric_id"] == "revenue" and r["fiscal_slot"] == 2) == 20
    assert [r["value"] for r in latest if r["metric_id"] == "revenue"] == [10, 23, 37, 30]
    assert all(r["metric_id"] != "basic_eps" for r in latest)
    assert next(r for r in latest if r["metric_id"] == "total_assets")["measure_kind"] == "point_balance"
    assert (
        next(r for r in financial_view(rows, "annual", "CN") if r["metric_id"] == "revenue")["value"] == 100
    )


def test_ttm_refuses_to_bridge_missing_quarter():
    rows = [
        make_fact("2024-01-01", "2024-03-31", 2024, 1, 10, "2024-04-20"),
        make_fact("2024-07-01", "2024-09-30", 2024, 3, 30, "2024-10-20"),
        make_fact("2024-10-01", "2024-12-31", 2024, 4, 40, "2025-03-20"),
        make_fact("2025-01-01", "2025-03-31", 2025, 1, 50, "2025-04-20"),
    ]
    trailing = next(row for row in financial_view(rows, "ttm", "CN") if row["period_end"] == "2025-03-31")
    assert trailing["value"] is None
    assert trailing["reason"] == "period_gap"


def test_sec_53_week_year_and_comparatives_keep_fact_intervals_and_timestamps():
    releases = list(
        filing_rows(
            {
                "accessionNumber": ["0000000001-25-000001", "0000000001-25-000002", "0000000001-26-000003"],
                "acceptanceDateTime": [
                    "2025-02-26T21:04:00Z",
                    "2025-05-28T20:44:00Z",
                    "2026-02-25T21:05:00Z",
                ],
                "form": ["10-K", "10-Q", "10-K"],
                "filingDate": ["2025-02-26", "2025-05-28", "2026-02-25"],
                "reportDate": ["2025-01-26", "2025-04-27", "2026-02-01"],
                "primaryDocument": ["fy25.htm", "q1.htm", "fy26.htm"],
            },
            "1",
            "US.TEST",
        )
    )
    fy25, q1, fy26 = [item["accession"] for item in releases]
    observations = [
        {
            "start": "2024-01-29",
            "end": "2025-01-26",
            "val": 100,
            "accn": fy25,
            "form": "10-K",
            "fp": "FY",
            "fy": 2025,
        },
        {
            "start": "2025-01-27",
            "end": "2025-04-27",
            "val": 30,
            "accn": q1,
            "form": "10-Q",
            "fp": "Q1",
            "fy": 2026,
        },
        {
            "start": "2024-01-29",
            "end": "2024-10-27",
            "val": 70,
            "accn": q1,
            "form": "10-Q",
            "fp": "Q1",
            "fy": 2026,
        },
        {
            "start": "2024-01-29",
            "end": "2025-01-26",
            "val": 103,
            "accn": fy26,
            "form": "10-K",
            "fp": "FY",
            "fy": 2026,
        },
        {
            "start": "2025-01-27",
            "end": "2026-02-01",
            "val": 150,
            "accn": fy26,
            "form": "10-K",
            "fp": "FY",
            "fy": 2026,
        },
    ]
    raw = {"facts": {"us-gaap": {"Revenues": {"units": {"USD": observations}}}}}
    out = list(company_facts(raw, releases, "US.TEST", "2024-01-01", "2026-02-01"))
    comparison = next(r for r in out if r["period_end"] == "2024-10-27")
    assert (comparison["fiscal_year"], comparison["fiscal_period"], comparison["measure_kind"]) == (
        2025,
        "Q3",
        "YTD_flow",
    )
    assert classify("2025-01-27", "2026-02-01")[0] == "FY_flow"
    before = financial_view(visible(out, stamp("2026-02-25T21:04:59Z")), "annual", "US")
    after = financial_view(visible(out, stamp("2026-02-25T21:05:01Z")), "annual", "US")
    assert [(row["fiscal_year"], row["value"]) for row in before] == [(2025, 100)]
    assert {(row["fiscal_year"], row["value"]) for row in after} == {(2025, 103), (2026, 150)}


@pytest.mark.parametrize(
    "currency,full,previous_half,next_half,expected_ttm",
    [
        ("HKD", 14223, 7153, 7023, 14093),
        ("USD", 7000, 3300, 3600, 7300),
    ],
)
def test_hk_noncalendar_half_year(currency, full, previous_half, next_half, expected_ttm):
    facts = [
        make_fact(first, end, year, slot, value, published, currency=currency, issuer="HK.00823")
        for first, end, year, slot, value, published in [
            ("2024-04-01", "2024-09-30", 2025, 2, previous_half, "2024-11-01"),
            ("2024-04-01", "2025-03-31", 2025, 4, full, "2025-05-01"),
            ("2025-04-01", "2025-09-30", 2026, 2, next_half, "2025-11-01"),
        ]
    ]
    half = next(r for r in financial_view(facts, "half_year", "HK") if r["fiscal_period"] == "H2")
    assert (half["value"], half["period_start"], half["currency"]) == (
        full - previous_half,
        "2024-10-01",
        currency,
    )
    rolling = next(r for r in financial_view(facts, "ttm", "HK") if r["period_end"] == "2025-09-30")
    assert rolling["value"] == expected_ttm
    missing = next(r for r in financial_view(facts, "quarterly", "HK") if r["period_end"] == "2025-06-30")
    assert (missing["reason"], missing["value"]) == ("not_reported", None)
    q3 = next(r for r in financial_view(facts, "quarterly", "HK") if r["period_end"] == "2025-12-31")
    assert (q3["fiscal_period"], q3["reason"], q3["value"]) == ("Q3", "not_reported", None)
