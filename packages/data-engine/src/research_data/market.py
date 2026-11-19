"""On-demand daily bars, corporate actions, valuations and reference data."""

import re
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from .finance import NEW_YORK, SHANGHAI, day, number, stamp
from .prices import OHLC, factor_rows
from .storage import now
from .transport import FT_TOOLS, SourceError, jsonp, unpack_ft

EM_BARS = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
EM_QUOTE = "https://push2.eastmoney.com/api/qt/stock/get"
EM_HEADERS = {"Referer": "https://www.eastmoney.com/"}
PRICE_CHAINS = {
    "CN": ("ftshare", "baostock", "eastmoney", "sina"),
    "US": ("tiingo", "eastmoney", "tencent"),
    "HK": ("eastmoney", "sina", "tencent"),
}
ONE_DAY = timedelta(days=1)


def price_chain(instrument):
    return tuple(
        provider
        for provider in PRICE_CHAINS[instrument.market]
        if provider != "baostock" or instrument.exchange != "BJ"
    )


def _secids(instrument, code):
    if instrument.market == "CN":
        return [f"{'1' if instrument.exchange == 'SH' else '0'}.{code}"]
    if instrument.market == "HK":
        return [f"116.{code}"]
    symbol = code.replace(".", "-")
    return [
        f"{exchange}.{format_}" for exchange in (105, 106, 107) for format_ in dict.fromkeys((code, symbol))
    ]


def _em_bars(http, instrument, code, start, end, adjusted):
    window = {"beg": start.strftime("%Y%m%d"), "end": end.strftime("%Y%m%d")}
    for secid in _secids(instrument, code):
        args = {
            **window,
            "secid": secid,
            "klt": 101,
            "fqt": int(adjusted),
            "fields1": "f1,f2,f3,f4,f5,f6",
            "fields2": "f51,f52,f53,f54,f55,f56,f57",
        }
        payload = http.json("eastmoney", EM_BARS, params=args, headers=EM_HEADERS)
        node = payload.get("data") or {}
        if not node:
            continue
        if node["code"] not in {code, secid.split(".", 1)[1]}:
            raise SourceError("security_identity_mismatch")
        return [
            dict(
                zip(
                    ("date", "open", "close", "high", "low", "volume", "amount"),
                    line.split(","),
                    strict=True,
                )
            )
            for line in node.get("klines") or []
        ]
    return []


def _ft_bars(http, instrument, code, start, end, adjusted):
    current, result = start, []
    while current <= end:
        stop = min(end, current + timedelta(days=320))
        args = {
            "symbol": f"{code}.{instrument.exchange}",
            "interval_unit": "Day",
            "adjust_kind": "forward" if adjusted else "none",
            "limit": 1000,
            "since_ts_millis": int(
                datetime.combine(current, datetime.min.time(), SHANGHAI).timestamp() * 1000
            ),
            "until_ts_millis": int(
                datetime.combine(stop, datetime.max.time(), SHANGHAI).timestamp() * 1000
            ),
        }
        page, meta = unpack_ft(http.worker("ftshare", FT_TOOLS["bars"], args))
        if meta.get("truncated") or (meta.get("pagination") or {}).get("has_more"):
            raise SourceError("provider_window_incomplete")
        for row in page:
            reported = row.get("symbol") or row.get("stock_code")
            if reported and str(reported).upper().split(".")[0] != code:
                raise SourceError("security_identity_mismatch")
            session = datetime.fromtimestamp(int(row["ts_millis"]) / 1000, SHANGHAI).date().isoformat()
            result.append({**row, "date": session, "amount": row.get("turnover")})
        current = stop + ONE_DAY
    return result


def _bao_bars(http, instrument, code, start, end, adjusted):
    symbol = f"{instrument.exchange.lower()}.{code}"
    rows = http.worker(
        "baostock",
        "history",
        {
            "code": symbol,
            "fields": "date,code,open,high,low,close,volume,amount,tradestatus",
            "start_date": str(start),
            "end_date": str(end),
            "frequency": "d",
            "adjustflag": "2" if adjusted else "3",
        },
    )["data"]
    if any(row["code"] != symbol for row in rows):
        raise SourceError("security_identity_mismatch")
    return [row for row in rows if row.get("tradestatus") != "0"]


def _tiingo(http, instrument, code, start, end, adjusted):
    key = http.required("TIINGO_API_KEY")
    ticker = code.lower().replace(".", "-")
    rows = http.json(
        "tiingo",
        f"https://api.tiingo.com/tiingo/daily/{ticker}/prices",
        params={"startDate": str(start), "endDate": str(end)},
        headers={"Authorization": f"Token {key}"},
    )
    if adjusted:
        return [{**row, **{k: row.get(f"adj{k.title()}") for k in OHLC}} for row in rows]
    return rows


def _sina_bars(http, instrument, code, start, end, adjusted):
    if adjusted:
        raise SourceError("unsupported_adjustment")
    size = min(1970, max(10, (date.today() - start).days + 10))
    if instrument.market == "HK":
        url = f"https://finance.sina.com.cn/stock/hkstock/{code}/klc2_kl.js"
        raw = http.request("sina", url, headers={"Referer": "https://finance.sina.com.cn/"}).text
        encoded = re.search(r'=\s*"([A-Za-z0-9+/=]+)"\s*;', raw)
        if not encoded:
            raise SourceError("invalid_provider_response")
        return http.worker("sina", "decode_hk", {"encoded": encoded[1]})["data"]
    url = "https://quotes.sina.cn/cn/api/jsonp_v2.php/var%20data=/CN_MarketDataService.getKLineData"
    raw = http.request(
        "sina",
        url,
        params={
            "symbol": instrument.exchange.lower() + code,
            "scale": 240,
            "ma": "no",
            "datalen": size,
        },
    ).text
    rows = jsonp(raw)
    return [{**row, "date": row["day"]} for row in rows]


def _tencent_bars(http, instrument, code, start, end, adjusted):
    if adjusted or instrument.market not in {"US", "HK"}:
        raise SourceError("unsupported_adjustment")
    if instrument.market == "US":
        candidates = [f"us{code}.{suffix}" for suffix in ("OQ", "N", "A")]
    else:
        candidates = [f"hk{code}"]
    count = (end - start).days + 3
    if count > 640:
        raise SourceError("provider_window_incomplete")
    for symbol in candidates:
        url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
        node = http.json("tencent", url, params={"param": f"{symbol},day,{start},{end},{count},"})
        rows = (node.get("data") or {}).get(symbol, {}).get("day") or []
        if rows:
            return [
                dict(zip(("date", "open", "close", "high", "low", "volume"), row[:6], strict=True))
                for row in rows
            ]
    return []


_BAR_HANDLERS = {
    "ftshare": _ft_bars,
    "baostock": _bao_bars,
    "eastmoney": _em_bars,
    "tiingo": _tiingo,
    "sina": _sina_bars,
    "tencent": _tencent_bars,
}


def _bar(row, instrument, code, provider, captured):
    session = day(row["date"])
    values = {name: number(row.get(name)) for name in (*OHLC, "volume", "amount")}
    if provider == "eastmoney" and instrument.market == "CN" and values["volume"] is not None:
        values["volume"] *= 100
    if any(value < 0 for value in values.values() if value is not None):
        raise SourceError("invalid_daily_bar")
    prices = [values[key] for key in OHLC]
    if all(price is not None for price in prices) and not (
        values["low"]
        <= min(values["open"], values["close"])
        <= max(values["open"], values["close"])
        <= values["high"]
    ):
        raise SourceError("invalid_daily_bar")
    zone = NEW_YORK if instrument.market == "US" else SHANGHAI
    close_hour = 15 if instrument.market == "CN" else 16
    public = stamp(f"{session}T{close_hour}:00:01", zone)
    return {
        "instrument_id": instrument.instrument_id,
        "session_date": session,
        **values,
        "currency": instrument.trading_currency,
        "provider": provider,
        "vendor_symbol": code,
        "public_at": public,
        "captured_at": captured,
    }


def bars(http, provider, instrument, start, end, *, with_factors=False):
    raw, factors, missing = [], [], []
    captured = now()
    for lo, hi, code in instrument.windows(start, end, provider):
        fetch = _BAR_HANDLERS[provider]
        try:
            source = fetch(http, instrument, code, lo, hi, False)
        except SourceError as exc:
            if (
                code == instrument.code
                or provider != "eastmoney"
                or exc.code == "security_identity_mismatch"
            ):
                raise
            source = []
        # Some quote vendors carry the complete tape under the replacement BSE symbol.
        if not source and code != instrument.code and provider == "eastmoney":
            code = instrument.code
            source = fetch(http, instrument, code, lo, hi, False)
        by_date = {
            bar["session_date"]: bar
            for row in source
            if (bar := _bar(row, instrument, code, provider, captured))["public_at"] <= captured
            and str(lo) <= bar["session_date"] <= str(hi)
            and bar["close"] not in (None, 0)
        }
        raw.extend(by_date.values())
        if not by_date:
            if any((lo + timedelta(days=i)).weekday() < 5 for i in range(min((hi - lo).days + 1, 7))):
                missing.append(f"no_bars:{lo}:{hi}")
            continue
        if provider == "tiingo":
            for row in source:
                session = day(row["date"])
                if session not in by_date:
                    continue
                split, dividend = number(row.get("splitFactor")), number(row.get("divCash"))
                if split not in (None, 1) or dividend not in (None, 0):
                    factors.append(
                        {
                            "ex_date": session,
                            "action_type": "corporate_action",
                            "provider": provider,
                            "split_numerator": split,
                            "split_denominator": Decimal(1),
                            "cash_dividend": dividend,
                            "currency": instrument.trading_currency,
                        }
                    )
            if with_factors:
                adj_source = [{**row, **{k: row.get(f"adj{k.title()}") for k in OHLC}} for row in source]
        elif with_factors:
            try:
                adj_source = fetch(http, instrument, code, lo, hi, True)
            except SourceError as exc:
                missing.append(exc.code)
                adj_source = []
        if with_factors:
            adj = [_bar(row, instrument, code, provider, captured) for row in adj_source]
            try:
                derived = factor_rows(list(by_date.values()), adj)
                factors.extend(derived)
                if len(derived) != len(by_date):
                    missing.append(f"adjustment_coverage_gap:{lo}:{hi}")
            except SourceError as exc:
                missing.append(exc.code)
    return raw, factors, missing


def bao_reference(http, dataset, instrument, start, end):
    symbol = f"{instrument.exchange.lower()}.{instrument.code}"
    window = {"start_date": str(start), "end_date": str(end)}
    if dataset == "calendar":
        return [
            {"session_date": row["calendar_date"], "provider": "baostock"}
            for row in http.worker("baostock", "calendar", window)["data"]
            if row["is_trading_day"] == "1"
        ]
    if dataset == "basic":
        return [
            {**row, "as_of": str(end), "provider": "baostock"}
            for row in http.worker("baostock", "basic", {"code": symbol})["data"]
            if row["code"] == symbol
        ]
    if dataset == "valuation":
        rows = http.worker(
            "baostock",
            "history",
            {
                **window,
                "code": symbol,
                "fields": "date,code,peTTM,pbMRQ,psTTM,pcfNcfTTM",
                "frequency": "d",
                "adjustflag": "3",
            },
        )["data"]
        return [
            {
                "session_date": day(row["date"]),
                "provider": "baostock",
                "pe_ttm": number(row["peTTM"]),
                "pb_mrq": number(row["pbMRQ"]),
                "ps_ttm": number(row["psTTM"]),
                "pcf_ncf_ttm": number(row["pcfNcfTTM"]),
            }
            for row in rows
            if row["code"] == symbol
        ]
    factors = http.worker("baostock", "factors", {"code": symbol, **window})["data"]
    out = [
        {
            "ex_date": day(row["dividOperateDate"]),
            "action_type": "vendor_factor_event",
            "provider": "baostock",
            "provider_factor": number(row["foreAdjustFactor"]),
            "currency": "CNY",
        }
        for row in factors
        if row["code"] == symbol
    ]
    for year in range(start.year, end.year + 1):
        rows = http.worker(
            "baostock", "dividends", {"code": symbol, "year": str(year), "yearType": "operate"}
        )["data"]
        for row in rows:
            operates = row.get("dividOperateDate")
            if row["code"] == symbol and operates and str(start) <= day(operates) <= str(end):
                out.append(
                    {
                        "ex_date": day(operates),
                        "action_type": "corporate_action",
                        "provider": "baostock",
                        "cash_dividend": number(row.get("dividCashPsBeforeTax")),
                        "stock_dividend": number(row.get("dividStocksPs")),
                        "currency": "CNY",
                    }
                )
    return out


def em_valuation(http, instrument, start, end):
    for secid in _secids(instrument, instrument.code):
        result = http.json(
            "eastmoney",
            EM_QUOTE,
            params={
                "secid": secid,
                "fields": "f57,f162,f167,f116,f117,f124",
            },
            headers=EM_HEADERS,
        )
        data = result.get("data") or {}
        if not data:
            continue
        if data.get("f57") != secid.split(".", 1)[1]:
            raise SourceError("security_identity_mismatch")
        timestamp = number(data.get("f124"))
        if timestamp is None or timestamp <= 0:
            raise SourceError("valuation_timestamp_unavailable")
        observed = datetime.fromtimestamp(int(timestamp), SHANGHAI).date()
        return (
            [
                {
                    "session_date": str(observed),
                    "provider": "eastmoney",
                    "total_market_cap": number(data.get("f116")),
                    "float_market_cap": number(data.get("f117")),
                    "currency": instrument.trading_currency,
                    "pe_ttm": number(data["f162"]) / 100 if number(data.get("f162")) else None,
                    "pb_mrq": number(data["f167"]) / 100 if number(data.get("f167")) else None,
                    "public_at": datetime.fromtimestamp(int(timestamp), UTC).isoformat(
                        timespec="microseconds"
                    ),
                }
            ]
            if start <= observed <= end
            else []
        )
    return []


def hk_historical_valuation(http, instrument, start, end):
    years = (date.today() - start).days
    period = "近一年" if years < 365 else "近三年" if years < 1095 else "全部"
    url = "https://finance.baidu.com/opendata"
    rows = {}
    for field, indicator in (("pe_ttm", "市盈率(TTM)"), ("pb_mrq", "市净率")):
        raw = http.json(
            "baidu_finance",
            url,
            params={
                "openapi": 1,
                "dspName": "iphone",
                "tn": "tangram",
                "client": "app",
                "query": indicator,
                "code": instrument.code,
                "word": "",
                "resource_id": 51171,
                "market": "hk",
                "tag": indicator,
                "chart_select": period,
                "industry_select": "",
                "skip_industry": 1,
                "finClientType": "pc",
            },
        )
        items = raw.get("Result") or []
        if not items:
            continue
        chart = items[0]["DisplayData"]["resultData"]["tplData"]["result"]["chartInfo"][0]
        for date_, value, *_ in chart["body"]:
            observed = day(date_)
            if str(start) <= observed <= str(end) and number(value) is not None:
                rows.setdefault(
                    observed,
                    {
                        "session_date": observed,
                        "provider": "baidu_finance",
                        "currency": instrument.trading_currency,
                    },
                )[field] = number(value)
    return list(rows.values())


def finnhub(http, dataset, instrument, start, end):
    key = http.required("FINNHUB_API_KEY")
    if dataset == "quote":
        raw = http.json(
            "finnhub",
            "https://finnhub.io/api/v1/quote",
            params={"symbol": instrument.code},
            headers={"X-Finnhub-Token": key},
        )
        if not raw.get("t"):
            return []
        return [
            {
                "price": number(raw["c"]),
                "previous_close": number(raw["pc"]),
                "provider": "finnhub",
                "currency": instrument.trading_currency,
                "public_at": datetime.fromtimestamp(int(raw["t"]), UTC).isoformat(timespec="microseconds"),
            }
        ]
    raw = http.json(
        "finnhub",
        "https://finnhub.io/api/v1/calendar/earnings",
        params={"symbol": instrument.code, "from": start, "to": end},
        headers={"X-Finnhub-Token": key},
    )
    captured = now()
    return [
        {
            "event_date": day(row["date"]),
            "fiscal_year": row.get("year"),
            "fiscal_quarter": row.get("quarter"),
            "eps_estimate": number(row.get("epsEstimate")),
            "revenue_estimate": number(row.get("revenueEstimate")),
            "captured_at": captured,
            "public_at": captured,
            "provider": "finnhub",
        }
        for row in raw.get("earningsCalendar") or []
        if row.get("symbol") == instrument.code
    ]
