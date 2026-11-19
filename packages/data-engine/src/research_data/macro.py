"""Public series with native periods, vintages and observation dimensions."""

import csv
import io
import json
import re
from calendar import monthrange
from datetime import date, timedelta

from bs4 import BeautifulSoup

from .china import ft_table
from .finance import day, number, stamp
from .storage import now
from .transport import SourceError, validated_path

DOMESTIC = {"government10y", "dr007", "margin"}
SERIES = DOMESTIC | {"fred", "bls", "eia"}


def _row(provider, day_, value, unit, frequency, *, vintage=None, public=None, **extra):
    return {
        "obs_date": day_,
        "value": number(value),
        "unit": unit,
        "frequency": frequency,
        "vintage_date": vintage,
        "public_at": public,
        "provider": provider,
        "captured_at": now(),
        **extra,
    }


def _period(value):
    text = str(value)
    if re.fullmatch(r"\d{4}", text):
        return text + "-12-31"
    match = re.fullmatch(r"(\d{4})-?Q([1-4])", text)
    if match:
        text = f"{match[1]}-{3 * int(match[2]):02d}"
    if re.fullmatch(r"\d{4}-\d{2}", text):
        year, month = map(int, text.split("-"))
        return f"{text}-{monthrange(year, month)[1]:02d}"
    return day(text)


def _fred(http, sid, start, end, options):
    key = http.key("FRED_API_KEY")
    vintage = day(options["vintage_date"]) if options.get("vintage_date") else None
    unit, frequency = options.get("unit", "source_native"), options.get("frequency", "source_native")
    if key:
        try:
            return _fred_api(http, sid, start, end, key, vintage, unit, frequency)
        except SourceError:
            pass
    source = "alfred" if vintage else "fred"
    endpoint = f"https://{source}.stlouisfed.org/graph/{source}graph.csv"
    params = {"id": sid, "cosd": start, "coed": end}
    if vintage:
        params["vintage_date"] = vintage
    text = http.request("fred", endpoint, params=params).text.lstrip("\ufeff")
    rows = csv.DictReader(io.StringIO(text))
    column = f"{sid}_{vintage.replace('-', '')}" if vintage else sid
    if column not in (rows.fieldnames or []):
        raise SourceError("unverified_fred_vintage" if vintage else "invalid_provider_response")
    return [
        _row(
            "fred",
            day(row.get("observation_date") or row["DATE"]),
            row[column],
            unit,
            frequency,
            vintage=vintage,
            public=stamp(vintage),
            access_path=f"{source}_csv",
        )
        for row in rows
    ], []


def _fred_api(http, sid, start, end, key, vintage, unit, frequency):
    url = "https://api.stlouisfed.org/fred/series/observations"
    args = {
        "series_id": sid,
        "api_key": key,
        "observation_start": start,
        "observation_end": end,
        "file_type": "json",
        "limit": 10000,
    }
    if vintage:
        args.update(realtime_start=vintage, realtime_end=vintage)
    rows = []
    for _ in range(50):
        result = http.json("fred", url, params={**args, "offset": len(rows)})
        for item in result.get("observations") or []:
            observed_vintage = item.get("realtime_start")
            rows.append(
                _row(
                    "fred",
                    day(item["date"]),
                    item["value"],
                    unit,
                    frequency,
                    vintage=observed_vintage,
                    public=stamp(observed_vintage),
                )
            )
        if len(rows) >= int(result.get("count", 0)) or not result.get("observations"):
            return rows, []
    return rows, ["provider_window_incomplete"]


def _bls(http, sid, start, end, options):
    key = http.key("BLS_API_KEY")
    unit = options.get("unit", "source_native")
    first, last = int(start[:4]), int(end[:4])
    years, rows = 20 if key else 10, []
    for year in range(first, last + 1, years):
        args = {"seriesid": [sid], "startyear": str(year), "endyear": str(min(last, year + years - 1))}
        if key:
            args["registrationkey"] = key
        node = http.json(
            "bls", "https://api.bls.gov/publicAPI/v2/timeseries/data/", method="POST", json=args
        )
        if node.get("status") != "REQUEST_SUCCEEDED":
            raise SourceError("bls_request_rejected")
        for series in (node.get("Results") or {}).get("series") or []:
            if series.get("seriesID") != sid:
                raise SourceError("series_identity_mismatch")
            for item in series.get("data") or []:
                period = item["period"]
                if period.startswith("M") and 1 <= int(period[1:]) <= 12:
                    native, freq = f"{item['year']}-{period[1:]}", "monthly"
                elif period.startswith("Q") and 1 <= int(period[1:]) <= 4:
                    native, freq = f"{item['year']}-{period}", "quarterly"
                elif period == "A01":
                    native, freq = item["year"], "annual"
                else:
                    continue
                rows.append(_row("bls", _period(native), item["value"], unit, freq, source_period=period))
    return rows, []


def _eia(http, sid, start, end, options):
    key = http.required("EIA_API_KEY")
    field, freq = options.get("field", "value"), options.get("frequency")
    if freq not in {"daily", "weekly", "monthly", "quarterly", "annual"}:
        raise ValueError("eia_requires_native_frequency")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", field):
        raise ValueError("invalid_eia_field")
    if freq == "annual":
        lo, hi = start[:4], end[:4]
    elif freq == "monthly":
        lo, hi = start[:7], end[:7]
    elif freq == "quarterly":
        lo, hi = [f"{d[:4]}-Q{(int(d[5:7]) + 2) // 3}" for d in (start, end)]
    else:
        lo, hi = start, end
    args = {
        "api_key": key,
        "frequency": freq,
        "data[0]": field,
        "start": lo,
        "end": hi,
        "length": 5000,
        "sort[0][column]": "period",
        "sort[0][direction]": "asc",
    }
    for facet, values in options.get("facets", {}).items():
        if (
            not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", facet)
            or not isinstance(values, list)
            or not all(isinstance(value, str) for value in values)
        ):
            raise ValueError("invalid_eia_facet")
        for index, value in enumerate(values):
            args[f"facets[{facet}][{index}]"] = value
    rows = []
    for _ in range(20):
        node = (
            http.json(
                "eia", f"https://api.eia.gov/v2/{sid}/data/", params={**args, "offset": len(rows)}
            ).get("response")
            or {}
        )
        batch = node.get("data") or []
        for item in batch:
            dimensions = json.dumps(
                {
                    k: item[k]
                    for k in item
                    if k
                    not in {
                        "period",
                        field,
                        f"{field}-units",
                        "units",
                    }
                },
                ensure_ascii=False,
                sort_keys=True,
            )
            rows.append(
                _row(
                    "eia",
                    _period(item["period"]),
                    item.get(field),
                    item.get(f"{field}-units") or item.get("units") or options.get("unit", "source_native"),
                    freq,
                    dimensions=dimensions,
                    source_period=item["period"],
                    source_tag=field,
                )
            )
        if not batch or len(rows) >= int(node.get("total", 0)):
            return rows, []
    return rows, ["provider_window_incomplete"]


def _chinabond(http, start, end):
    url = "https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery"
    lo, stop = date.fromisoformat(start), date.fromisoformat(end)
    rows = []
    while lo <= stop:
        hi = min(stop, lo + timedelta(days=329))
        response = http.request(
            "chinabond",
            url,
            params={
                "startDate": str(lo),
                "endDate": str(hi),
                "gjqx": 0,
                "qxId": "ycqx",
                "locale": "cn_ZH",
            },
        )
        for table in BeautifulSoup(response.content, "html.parser").select("table"):
            index = None
            for line in table.select("tr"):
                cells = [cell.get_text(strip=True) for cell in line.find_all(["th", "td"])]
                if "10年" in cells:
                    index = cells.index("10年")
                elif (
                    index is not None
                    and len(cells) > index
                    and re.fullmatch(r"\d{4}-\d{2}-\d{2}", cells[0])
                    and any(cell == "中债国债收益率曲线" for cell in cells)
                ):
                    rows.append(
                        _row(
                            "chinabond",
                            cells[0],
                            cells[index],
                            "percent",
                            "daily",
                            source_tag="中债国债收益率曲线:10年",
                        )
                    )
        lo = hi + timedelta(days=1)
    return rows, []


def _dr007(http, start, end):
    base = "https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/"
    rows, errors = [], []
    try:
        text = http.request("chinamoney", base + "prr-chrt.csv").text
        for record in csv.reader(io.StringIO(text)):
            if len(record) < 9:
                continue
            try:
                observed = day(record[0].lstrip("\ufeff"))
            except ValueError:
                continue
            rows.append(_row("chinamoney", observed, record[7], "percent", "daily", source_tag="DR007"))
    except SourceError as exc:
        errors.append(exc.code)
    try:
        raw = http.json("chinamoney", base + "pr-dly-bltn-interbank-mark.json")
        node = raw.get("data") or {}
        for item in raw.get("records") or node.get("markInterBankVOList") or []:
            if item.get("instrmntCd") == "DR007":
                rows.append(
                    _row(
                        "chinamoney",
                        day(node["lastDate"]),
                        item["wghtdAvgRepoRate"],
                        "percent",
                        "daily",
                        source_tag="DR007",
                    )
                )
                break
    except SourceError as exc:
        errors.append(exc.code)
    if not rows and errors:
        raise SourceError(errors[0])
    earliest = min((row["obs_date"] for row in rows), default="")
    historical_gap = (
        earliest
        and start < earliest
        and (end < earliest or (date.fromisoformat(earliest) - date.fromisoformat(start)).days > 3)
    )
    return rows, [f"history_unavailable_before:{earliest}"] if historical_gap else []


def fetch_series(http, dataset, sid, start, end, options, provider):
    validated_path(sid)
    if dataset == "fred":
        rows, missing = _fred(http, sid, start, end, options)
    elif dataset == "bls":
        rows, missing = _bls(http, sid, start, end, options)
    elif dataset == "eia":
        rows, missing = _eia(http, sid, start, end, options)
    elif provider == "chinabond":
        rows, missing = _chinabond(http, start, end)
    elif dataset == "dr007":
        rows, missing = _dr007(http, start, end)
    else:
        raw, missing = ft_table(http, dataset, start, end)
        if dataset == "government10y":
            rows = [
                _row(
                    provider,
                    day(r["trade_date"]),
                    r.get("y_10y"),
                    "percent",
                    "daily",
                    source_tag="中债国债收益率曲线:10年",
                )
                for r in raw
                if r.get("curve_name") == "中债国债收益率曲线"
            ]
        else:
            rows = [
                _row(
                    provider,
                    day(r["trade_date"]),
                    r.get("rzye"),
                    "CNY",
                    "daily",
                    dimensions=json.dumps({"exchange": r["exchange"]}),
                    source_tag="rzye",
                )
                for r in raw
                if r.get("exchange") in {"SSE", "SZSE", "BSE"}
            ]
    return [
        {**row, "series_id": sid}
        for row in rows
        if start <= row["obs_date"] <= end and row["value"] is not None
    ], missing
