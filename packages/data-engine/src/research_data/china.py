"""A-share statements and targeted Eastmoney/Sina fallback."""

from datetime import date

from .finance import SHANGHAI, classify, day, fact, number, stamp
from .market import EM_HEADERS
from .storage import now
from .transport import FT_TOOLS, SourceError, unpack_ft

EM_DATA = "https://datacenter.eastmoney.com/securities/api/data/get"
SINA_URL = "https://quotes.sina.cn/cn/api/openapi.php/CompanyFinanceService.getFinanceReport2022"
QUARTER_ENDS = {"q1": "-03-31", "q2": "-06-30", "h1": "-06-30", "q3": "-09-30", "annual": "-12-31"}
CN_PERIODS = {"03-31": 1, "06-30": 2, "09-30": 3, "12-31": 4}
FT_MAP = {
    "income": {
        "t_revenue": "revenue",
        "revenue": "operating_revenue",
        "parcomp_n_profit": "net_profit",
        "n_profit": "consolidated_net_profit",
        "operate_profit": "operating_income",
        "research_expense": "rd_expense",
        "basic_eps": "basic_eps",
        "diluted_eps": "diluted_eps",
    },
    "balance": {
        "t_assets": "total_assets",
        "t_liability": "total_liabilities",
        "cash_equivalents": "cash_and_equivalents",
        "monetary_funds": "monetary_funds",
        "inventory": "inventory",
        "total_equity": "total_equity",
    },
    "cashflow": {
        "net_oper_cash_flow": "operating_cashflow",
        "net_invest_cash_flow": "investing_cashflow",
        "net_finance_cash_flow": "financing_cashflow",
    },
}
EM_MAP = {
    "income": {
        "TOTAL_OPERATE_INCOME": "revenue",
        "OPERATE_INCOME": "operating_revenue",
        "PARENT_NETPROFIT": "net_profit",
        "NETPROFIT": "consolidated_net_profit",
        "OPERATE_PROFIT": "operating_income",
        "RESEARCH_EXPENSE": "rd_expense",
        "BASIC_EPS": "basic_eps",
        "DILUTED_EPS": "diluted_eps",
    },
    "balance": {
        "TOTAL_ASSETS": "total_assets",
        "TOTAL_LIABILITIES": "total_liabilities",
        "MONETARYFUNDS": "monetary_funds",
        "TOTAL_EQUITY": "total_equity",
        "TOTAL_PARENT_EQUITY": "parent_equity",
        "INVENTORY": "inventory",
    },
    "cashflow": {
        "NETCASH_OPERATE": "operating_cashflow",
        "NETCASH_INVEST": "investing_cashflow",
        "NETCASH_FINANCE": "financing_cashflow",
        "CONSTRUCT_LONG_ASSET": "capital_expenditure",
        "END_CCE": "cash_and_equivalents_end",
    },
    "financial_details": {
        "KCFJCXSYJLR": "deducted_net_profit",
        "ROEJQ": "roe",
        "XSMLL": "gross_margin",
        "ZCFZL": "debt_asset_ratio",
    },
}
SINA_MAP = {
    "income": {
        "营业总收入": "revenue",
        "营业收入": "operating_revenue",
        "归属于母公司所有者的净利润": "net_profit",
        "净利润": "consolidated_net_profit",
        "营业利润": "operating_income",
        "研发费用": "rd_expense",
        "基本每股收益": "basic_eps",
        "稀释每股收益": "diluted_eps",
    },
    "balance": {
        "资产总计": "total_assets",
        "负债合计": "total_liabilities",
        "货币资金": "monetary_funds",
        "存货": "inventory",
        "归属于母公司股东权益合计": "parent_equity",
        "所有者权益合计": "total_equity",
    },
    "cashflow": {
        "经营活动产生的现金流量净额": "operating_cashflow",
        "投资活动产生的现金流量净额": "investing_cashflow",
        "筹资活动产生的现金流量净额": "financing_cashflow",
        "期末现金及现金等价物余额": "cash_and_equivalents_end",
    },
}


def _statement_rows(rows, mapping, provider, dataset, instrument, start, end):
    captured = now()
    out = []
    for row, period, published, revision, currency, scope, vendor_code in rows:
        if not start <= period <= end or period[5:] not in CN_PERIODS:
            continue
        year, slot = int(period[:4]), CN_PERIODS[period[5:]]
        public = max(filter(None, (stamp(published, SHANGHAI), stamp(revision, SHANGHAI))), default=None)
        release_id = f"{provider}:{instrument.issuer_id}:{dataset}:{period}:{public or 'undated'}"
        for raw_tag, metric in mapping.items():
            value = number(row.get(raw_tag))
            if value is None:
                continue
            balance = dataset == "balance" or metric == "cash_and_equivalents_end"
            first = None if balance else f"{year}-01-01"
            kind = classify(first, period)[0]
            unit = (
                "percent"
                if metric in {"roe", "gross_margin", "debt_asset_ratio"}
                else (f"{currency}/share" if metric.endswith("eps") else currency)
            )
            out.append(
                fact(
                    instrument.issuer_id,
                    metric,
                    raw_tag,
                    start=first,
                    end=period,
                    year=year,
                    slot=slot,
                    kind=kind,
                    currency=None if unit == "percent" else currency,
                    unit=unit,
                    value=value,
                    provider=provider,
                    public_at=public,
                    release_id=release_id,
                    captured_at=captured,
                    scope=scope,
                    vendor_symbol=vendor_code,
                )
            )
    return out


def _ft_finance(http, dataset, instrument, start, end):
    seen = set()
    out = []
    for lo, hi, code in instrument.windows(date.fromisoformat(start), date.fromisoformat(end), "ftshare"):
        rows, metadata = unpack_ft(
            http.worker(
                "ftshare",
                FT_TOOLS[dataset],
                {
                    "stock_code": f"{code}.{instrument.exchange}",
                },
            )
        )
        if metadata.get("truncated") or (metadata.get("pagination") or {}).get("has_more"):
            raise SourceError("provider_window_incomplete")
        for row in rows:
            vendor_code = str(row.get("stock_code") or code).upper().split(".")[0]
            if vendor_code != code:
                raise SourceError("security_identity_mismatch")
            period = str(row["year"]) + QUARTER_ENDS[row["report_type"]]
            scope = str(row.get("report_form_type") or row.get("detail_report_type") or "")
            if not str(lo) <= period <= str(hi) or (scope and not scope.startswith("合并")):
                continue
            identity = (period, row.get("publish_date"), scope)
            if identity in seen:
                continue
            seen.add(identity)
            out.append(
                (
                    row,
                    period,
                    row.get("publish_date"),
                    row.get("update_date"),
                    row.get("currency") or "CNY",
                    "consolidated",
                    code,
                )
            )
    return out


def _em_finance(http, dataset, instrument, start, end):
    out = []
    report = {
        "income": "GINCOME",
        "balance": "GBALANCE",
        "cashflow": "GCASHFLOW",
        "financial_details": "MAINFINADATA",
    }[dataset]
    for lo, hi, code in instrument.windows(date.fromisoformat(start), date.fromisoformat(end), "eastmoney"):
        for vendor_code in dict.fromkeys((code, instrument.code)):
            stock = f"{vendor_code}.{instrument.exchange}"
            filter_ = f"(SECUCODE=\"{stock}\")(REPORT_DATE>='{lo}')(REPORT_DATE<='{hi}')"
            for page in range(1, 31):
                args = {
                    "type": f"RPT_F10_FINANCE_{report}",
                    "sty": "ALL",
                    "p": page,
                    "ps": 100,
                    "filter": filter_,
                    "st": "REPORT_DATE",
                    "sr": "-1",
                    "source": "HSF10",
                    "client": "PC",
                }
                result = (
                    http.json("eastmoney", EM_DATA, params=args, headers=EM_HEADERS).get("result") or {}
                )
                for row in result.get("data") or []:
                    if row.get("SECUCODE") != stock:
                        raise SourceError("security_identity_mismatch")
                    period = day(row["REPORT_DATE"])
                    if str(lo) <= period <= str(hi):
                        out.append(
                            (
                                row,
                                period,
                                row.get("NOTICE_DATE"),
                                row.get("UPDATE_DATE"),
                                row.get("CURRENCY") or "CNY",
                                "consolidated",
                                vendor_code,
                            )
                        )
                if page >= int(result.get("pages") or 0):
                    break
            else:
                raise SourceError("provider_window_incomplete")
            if result.get("data"):
                break
    return out


def _sina_finance(http, dataset, instrument, start, end):
    out = []
    for lo, hi, code in instrument.windows(date.fromisoformat(start), date.fromisoformat(end), "sina"):
        for page in range(1, 21):
            raw = http.json(
                "sina",
                SINA_URL,
                params={
                    "paperCode": instrument.exchange.lower() + code,
                    "source": {"income": "lrb", "balance": "zcfzb", "cashflow": "llb"}[dataset],
                    "type": 0,
                    "page": page,
                    "num": 20,
                },
            )
            node = raw["result"]["data"]
            records = node.get("report_list") or {}
            if not records:
                break
            for key, row in records.items():
                period = day(key)
                if not str(lo) <= period <= str(hi) or not str(row.get("rType", "")).startswith("合并"):
                    continue
                values = {item["item_title"].strip(): item["item_value"] for item in row["data"]}
                out.append(
                    (
                        values,
                        period,
                        row.get("publish_date"),
                        None,
                        row.get("rCurrency") or "CNY",
                        "consolidated",
                        code,
                    )
                )
            if min(day(key) for key in records) <= str(lo) or page * 20 >= int(node["report_count"]):
                break
        else:
            raise SourceError("provider_window_incomplete")
    return out


def statements(http, provider, dataset, instrument, start, end):
    handlers = {
        "ftshare": (_ft_finance, FT_MAP),
        "eastmoney": (_em_finance, EM_MAP),
        "sina": (_sina_finance, SINA_MAP),
    }
    fetch, mapping = handlers[provider]
    return _statement_rows(
        fetch(http, dataset, instrument, start, end),
        mapping[dataset],
        provider,
        dataset,
        instrument,
        start,
        end,
    )


def segments(http, instrument, start, end):
    url = "https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/PageAjax"
    result = http.json(
        "eastmoney", url, params={"code": instrument.exchange + instrument.code}, headers=EM_HEADERS
    )
    rows = []
    for raw in result.get("zygcfx") or []:
        if str(raw["SECURITY_CODE"]) != instrument.code:
            raise SourceError("security_identity_mismatch")
        end_date = day(raw["REPORT_DATE"])
        if start <= end_date <= end:
            rows.append(
                {
                    "period_end": end_date,
                    "category": raw["MAINOP_TYPE"],
                    "segment": raw["ITEM_NAME"],
                    "revenue": number(raw.get("MAIN_BUSINESS_INCOME")),
                    "revenue_fraction": number(raw.get("MBI_RATIO")),
                    "cost": number(raw.get("MAIN_BUSINESS_COST")),
                    "currency": "CNY",
                    "unit": "CNY",
                    "issuer_id": instrument.issuer_id,
                    "provider": "eastmoney",
                    "source_tag": "zygcfx",
                    "public_at": None,
                    "captured_at": now(),
                    "release_id": f"eastmoney:{instrument.issuer_id}:{end_date}",
                }
            )
    return rows


def ft_table(http, dataset, start, end, symbol=None):
    args = {
        "start_date": start.replace("-", ""),
        "end_date": end.replace("-", ""),
        "page": 1,
        "page_size": 200,
    }
    if dataset == "government10y":
        args["curve_name"] = "中债国债收益率曲线"
    elif dataset == "valuation":
        args["symbol"] = symbol
    rows = []
    for page in range(1, 31):
        args["page"] = page
        part, metadata = unpack_ft(http.worker("ftshare", FT_TOOLS[dataset], args))
        rows.extend(part)
        if not (metadata.get("pagination") or {}).get("has_more") and not metadata.get("truncated"):
            return rows, []
        if not part:
            break
    return rows, ["provider_window_incomplete"]
