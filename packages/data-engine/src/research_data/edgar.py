"""SEC submissions and company facts with accession-level disclosure timing."""

import json
import time
from datetime import date, timedelta
from functools import cached_property
from pathlib import Path
from urllib.parse import quote

from .finance import NEW_YORK, classify, day, fact, number, stamp
from .storage import atomic_json, now, write_lock
from .transport import SourceError

SEC_DATA = "https://data.sec.gov"
SEC_ARCHIVES = "https://www.sec.gov/Archives/edgar/data"
FORMS = {"10-K", "10-Q", "20-F", "40-F", "S-1", "8-K", "6-K"}
CONCEPTS = {
    "RevenueFromContractWithCustomerExcludingAssessedTax": ("revenue", 0),
    "Revenues": ("revenue", 1),
    "SalesRevenueNet": ("revenue", 2),
    "Revenue": ("revenue", 0),
    "NetIncomeLoss": ("net_profit", 0),
    "ProfitLossAttributableToOwnersOfParent": ("net_profit", 0),
    "ProfitLoss": ("consolidated_net_profit", 0),
    "OperatingIncomeLoss": ("operating_income", 0),
    "ProfitLossFromOperatingActivities": ("operating_income", 0),
    "GrossProfit": ("gross_profit", 0),
    "ResearchAndDevelopmentExpense": ("rd_expense", 0),
    "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost": ("rd_expense", 1),
    "EarningsPerShareBasic": ("basic_eps", 0),
    "BasicEarningsLossPerShare": ("basic_eps", 0),
    "EarningsPerShareDiluted": ("diluted_eps", 0),
    "DilutedEarningsLossPerShare": ("diluted_eps", 0),
    "Assets": ("total_assets", 0),
    "Liabilities": ("total_liabilities", 0),
    "CashAndCashEquivalentsAtCarryingValue": ("cash_and_equivalents", 0),
    "CashAndCashEquivalents": ("cash_and_equivalents", 0),
    "InventoryNet": ("inventory", 0),
    "Inventories": ("inventory", 0),
    "StockholdersEquity": ("parent_equity", 0),
    "EquityAttributableToOwnersOfParent": ("parent_equity", 0),
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest": ("total_equity", 0),
    "Equity": ("total_equity", 0),
    "NetCashProvidedByUsedInOperatingActivities": ("operating_cashflow", 0),
    "CashFlowsFromUsedInOperatingActivities": ("operating_cashflow", 0),
    "NetCashProvidedByUsedInInvestingActivities": ("investing_cashflow", 0),
    "CashFlowsFromUsedInInvestingActivities": ("investing_cashflow", 0),
    "NetCashProvidedByUsedInFinancingActivities": ("financing_cashflow", 0),
    "CashFlowsFromUsedInFinancingActivities": ("financing_cashflow", 0),
    "PaymentsToAcquirePropertyPlantAndEquipment": ("capital_expenditure", 0),
    "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities": ("capital_expenditure", 0),
}


def filing_rows(payload, cik, issuer_id):
    captured = now()
    keys = list(payload)
    for values in zip(*(payload[key] for key in keys), strict=False):
        row = dict(zip(keys, values, strict=True))
        accession = row.get("accessionNumber")
        if not accession:
            continue
        form = row["form"]
        if form.removesuffix("/A") not in FORMS:
            continue
        accepted = stamp(row.get("acceptanceDateTime"), NEW_YORK)
        public = accepted or stamp(row.get("filingDate"), NEW_YORK)
        document = row.get("primaryDocument")
        folder = f"{SEC_ARCHIVES}/{int(cik)}/{accession.replace('-', '')}"
        yield {
            "issuer_id": issuer_id,
            "release_id": f"edgar:{accession}",
            "accession": accession,
            "form": form,
            "title": row.get("primaryDocDescription") or form,
            "period_end": row.get("reportDate") or None,
            "fiscal_year": None,
            "fiscal_period": None,
            "accepted_at": accepted,
            "public_at": public,
            "filing_date": row.get("filingDate"),
            "original_url": f"{folder}/{quote(document)}" if document else f"{folder}/{accession}.txt",
            "provider": "edgar",
            "first_seen_at": captured,
            "captured_at": captured,
        }


def _fiscal_coordinates(end, start, kind, release, calendar, annual_ends):
    if end in calendar:
        return calendar[end]
    if kind == "FY_flow":
        return int(end[:4]), 4
    if start and kind in {"H1_flow", "YTD_flow"}:
        candidate = date.fromisoformat(start) + timedelta(days=364)
        return int(annual_ends.get(start, candidate.isoformat())[:4]), 2 if kind == "H1_flow" else 3
    if annual_ends:
        point = date.fromisoformat(end)
        offsets = []
        for first, last in annual_ends.items():
            anchor = date.fromisoformat(last)
            if date.fromisoformat(first) <= point <= anchor:
                offset = (anchor - point).days
                slot = 4 - round(offset / 91.25)
                if 1 <= slot <= 4 and abs(offset - (4 - slot) * 91.25) <= 16:
                    offsets.append((int(last[:4]), slot))
        if offsets:
            return offsets[0]
    if release and release["period_end"] == end and release.get("fiscal_year"):
        return release["fiscal_year"], release["fiscal_slot"]
    return None, None


def company_facts(document, filings, issuer_id, start, end):
    release_map = {row["accession"]: row for row in filings}
    captured, records = now(), []
    annual_ends, calendar = {}, {}
    metadata = {}
    for taxonomy in ("us-gaap", "ifrs-full"):
        for tag, concept in (document.get("facts", {}).get(taxonomy) or {}).items():
            if tag not in CONCEPTS:
                continue
            metric_id, priority = CONCEPTS[tag]
            for unit, observations in concept["units"].items():
                currency = unit.split("/", 1)[0]
                if len(currency) != 3 or not currency.isupper():
                    continue
                for item in observations:
                    if not item.get("accn") or not item.get("end"):
                        continue
                    if item.get("form", "").removesuffix("/A") not in FORMS:
                        continue
                    stop, first = day(item["end"]), day(item["start"]) if item.get("start") else None
                    kind, slot = classify(first, stop)
                    release = release_map.get(item["accn"])
                    if (
                        release
                        and release["period_end"] == stop
                        and item.get("fy")
                        and release["form"].removesuffix("/A") in {"10-K", "10-Q", "20-F", "40-F"}
                    ):
                        fp = {"Q1": 1, "Q2": 2, "Q3": 3, "FY": 4}.get(item.get("fp"))
                        if fp:
                            metadata[item["accn"]] = (int(item["fy"]), fp)
                            calendar[stop] = (int(item["fy"]), fp)
                    if kind == "FY_flow":
                        annual_ends[first] = stop
                    if slot in {2, 3, 4}:
                        calendar.setdefault(stop, (None, slot))
                    if start <= stop <= end:
                        records.append(
                            (
                                metric_id,
                                priority,
                                f"{taxonomy}:{tag}",
                                currency,
                                unit,
                                item,
                                release,
                                kind,
                                first,
                                stop,
                            )
                        )
    # Returned facts include comparisons. Assign fiscal coordinates from each fact's own dates.
    calendar = {d: coord for d, coord in calendar.items() if coord[0] is not None}
    for row in filings:
        if (fiscal := metadata.get(row["accession"])) is not None:
            row["fiscal_year"], row["fiscal_slot"] = fiscal
            row["fiscal_period"] = "FY" if fiscal[1] == 4 else f"Q{fiscal[1]}"
    for metric_id, priority, tag, currency, unit, item, release, kind, first, stop in records:
        value = number(item.get("val"))
        if value is None:
            continue
        year, slot = _fiscal_coordinates(stop, first, kind, release, calendar, annual_ends)
        accepted = release.get("accepted_at") if release else None
        public = release.get("public_at") if release else stamp(item.get("filed"), NEW_YORK)
        yield fact(
            issuer_id,
            metric_id,
            tag,
            start=first,
            end=stop,
            year=year,
            slot=slot,
            kind=kind,
            value=value,
            currency=currency,
            unit=unit,
            provider="edgar",
            release_id=f"edgar:{item['accn']}",
            public_at=public,
            accepted_at=accepted,
            captured_at=captured,
            concept_priority=priority,
            form=item.get("form"),
            source_frame=item.get("frame"),
        )


class Edgar:
    def __init__(self, http, instrument, cache_dir: Path | None = None):
        self.http = http
        self.instrument = instrument
        self.cache_dir = cache_dir

    @cached_property
    def cik(self):
        if self.instrument.sec_cik:
            return self.instrument.sec_cik
        mapping = None
        cache_file = self.cache_dir / "sec_tickers.json" if self.cache_dir else None
        if cache_file and cache_file.is_file() and (time.time() - cache_file.stat().st_mtime) < 7 * 86400:
            try:
                mapping = json.loads(cache_file.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                mapping = None
        if mapping is None:
            raw = self.http.json(
                "edgar",
                "https://www.sec.gov/files/company_tickers.json",
                allowed_hosts={"www.sec.gov", "sec.gov"},
            )
            mapping = {
                entry["ticker"].upper().replace("-", "."): str(entry["cik_str"]).zfill(10)
                for entry in raw.values()
                if entry.get("ticker") and entry.get("cik_str") is not None
            }
            if cache_file:
                with write_lock(cache_file.with_suffix(".lock")):
                    atomic_json(cache_file, mapping)
        cik = mapping.get(self.instrument.code.upper())
        if cik:
            return cik
        raise SourceError("sec_cik_not_found")

    @cached_property
    def submissions(self):
        return self.http.json(
            "edgar", f"{SEC_DATA}/submissions/CIK{self.cik}.json", allowed_hosts={"data.sec.gov"}
        )

    def filings(self, start, end, *, fact_window=False):
        filings = self.submissions["filings"]
        rows = list(filing_rows(filings["recent"], self.cik, self.instrument.issuer_id))
        lookback = (date.fromisoformat(start) - timedelta(days=366)).isoformat() if fact_window else start
        for page in filings["files"]:
            if page["filingTo"] < lookback or (not fact_window and page["filingFrom"] > end):
                continue
            name = page["name"]
            if "/" in name or ".." in name:
                raise SourceError("invalid_provider_response")
            old = self.http.json("edgar", f"{SEC_DATA}/submissions/{name}", allowed_hosts={"data.sec.gov"})
            rows.extend(filing_rows(old, self.cik, self.instrument.issuer_id))
        if fact_window:
            return rows
        return [row for row in rows if start <= (row["filing_date"] or "") <= end]

    def facts(self, start, end):
        filings = self.filings(start, end, fact_window=True)
        raw = self.http.json(
            "edgar", f"{SEC_DATA}/api/xbrl/companyfacts/CIK{self.cik}.json", allowed_hosts={"data.sec.gov"}
        )
        if str(raw["cik"]).zfill(10) != self.cik:
            raise SourceError("security_identity_mismatch")
        rows = list(company_facts(raw, filings, self.instrument.issuer_id, start, end))
        referenced = {row["release_id"] for row in rows}
        return rows, [row for row in filings if row["release_id"] in referenced]
