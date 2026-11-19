"""Hong Kong standardized financial statements via Eastmoney HK F10."""

from datetime import date

from .finance import classify, day, fact, number
from .market import EM_HEADERS
from .storage import now
from .transport import SourceError

HK_DATA = "https://datacenter.eastmoney.com/securities/api/data/v1/get"
CURRENCIES = {
    "人民币": "CNY",
    "港元": "HKD",
    "港币": "HKD",
    "美元": "USD",
    "CNY": "CNY",
    "HKD": "HKD",
    "USD": "USD",
}
HK_MAP = {
    "income": {
        "004001999": "revenue",
        "004001001": "operating_revenue",
        "004007999": "gross_profit",
        "004010999": "operating_income",
        "004012999": "consolidated_net_profit",
        "004025002": "net_profit",
        "004027002": "basic_eps",
        "004027003": "diluted_eps",
    },
    "balance": {
        "004009999": "total_assets",
        "004025999": "total_liabilities",
        "004030999": "parent_equity",
        "004036999": "total_equity",
        "004002010": "cash_and_equivalents",
        "004002001": "inventory",
    },
    "cashflow": {
        "003999": "operating_cashflow",
        "005999": "investing_cashflow",
        "007999": "financing_cashflow",
        "011999": "cash_and_equivalents_end",
    },
}
HK_TYPES = {"年报": 4, "中报": 2, "一季报": 1, "三季报": 3}


def _hk_fiscal_year(end_date: str, fy_end: str | None) -> int:
    end = date.fromisoformat(end_date)
    parts = str(fy_end or "12-31").split("-")
    if len(parts) == 2 and all(part.isdigit() for part in parts):
        fy_month, fy_day = int(parts[0]), int(parts[1])
        return end.year + int((end.month, end.day) > (fy_month, fy_day))
    return end.year


def em_statements(http, dataset, instrument, start, end):
    stock = instrument.issuer_id[3:] + ".HK"
    base = {"quoteColumns": "", "source": "F10", "client": "PC", "filter": f'(SECUCODE="{stock}")'}
    metadata = (
        http.json(
            "eastmoney",
            HK_DATA,
            params={
                **base,
                "reportName": "RPT_CUSTOM_HKSK_APPFN_CASHFLOW_SUMMARY",
                "v": "02092616586970355",
                "columns": "SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR,START_DATE,REPORT_DATE,FISCAL_YEAR,"
                "CURRENCY,ACCOUNT_STANDARD,REPORT_TYPE",
            },
            headers=EM_HEADERS,
        ).get("result")
        or {}
    )
    periods = {}
    ambiguous = set()
    for item in metadata.get("data") or []:
        for entry in item.get("REPORT_LIST") or []:
            end_date = day(entry["REPORT_DATE"])
            if start <= end_date <= end and entry["SECUCODE"] == stock:
                previous = periods.get(end_date)
                if previous and any(
                    previous[field] != entry[field]
                    for field in (
                        "CURRENCY",
                        "START_DATE",
                        "ACCOUNT_STANDARD",
                    )
                ):
                    ambiguous.add(end_date)
                periods[end_date] = entry
    for end_date in ambiguous:
        del periods[end_date]
    rows = []
    if not periods:
        return rows
    reports = sorted(periods)
    format_ = {"income": "INCOME", "balance": "BALANCE", "cashflow": "CASHFLOW"}[dataset]
    columns = "SECUCODE,REPORT_DATE,DATE_TYPE_CODE,FISCAL_YEAR,STD_ITEM_CODE,STD_ITEM_NAME,AMOUNT"
    for start_index in range(0, len(reports), 12):
        dates = ",".join(f"'{item}'" for item in reports[start_index : start_index + 12])
        for page in range(1, 31):
            result = (
                http.json(
                    "eastmoney",
                    HK_DATA,
                    params={
                        **base,
                        "reportName": f"RPT_HKF10_FN_{format_}_PC",
                        "columns": columns
                        + (",STD_REPORT_DATE" if dataset == "balance" else ",START_DATE"),
                        "filter": f"{base['filter']}(REPORT_DATE in ({dates}))",
                        "v": "01975982096513973",
                        "pageNumber": page,
                        "pageSize": 200,
                        "sortTypes": "-1,1",
                        "sortColumns": "REPORT_DATE,STD_ITEM_CODE",
                    },
                    headers=EM_HEADERS,
                ).get("result")
                or {}
            )
            captured = now()
            for raw in result.get("data") or []:
                if raw["SECUCODE"] != stock:
                    raise SourceError("security_identity_mismatch")
                last = day(raw["REPORT_DATE"])
                period = periods[last]
                currency = CURRENCIES.get(period["CURRENCY"])
                metric = HK_MAP[dataset].get(raw["STD_ITEM_CODE"])
                value = number(raw["AMOUNT"])
                slot = HK_TYPES.get(period["REPORT_TYPE"])
                if value is None or not metric or not currency or not slot:
                    continue
                first = day(raw.get("START_DATE") or period["START_DATE"])
                kind = classify(first, last)[0]
                year = _hk_fiscal_year(last, period.get("FISCAL_YEAR"))
                if dataset == "balance" or metric == "cash_and_equivalents_end":
                    kind, first = "point_balance", None
                rows.append(
                    fact(
                        instrument.issuer_id,
                        metric,
                        raw["STD_ITEM_CODE"],
                        start=first,
                        end=last,
                        year=year,
                        slot=slot,
                        kind=kind,
                        value=value,
                        currency=currency,
                        provider="eastmoney",
                        release_id=f"eastmoney:{instrument.issuer_id}:{last}:{dataset}",
                        public_at=None,
                        captured_at=captured,
                        unit=f"{currency}/share" if metric.endswith("eps") else currency,
                        source_label=raw["STD_ITEM_NAME"],
                    )
                )
            if page >= int(result.get("pages") or 0):
                break
        else:
            raise SourceError("provider_window_incomplete")
    return rows
