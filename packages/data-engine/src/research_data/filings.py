"""Official disclosure catalogues and on-demand original documents."""

import re
from datetime import date, datetime, timedelta
from html import unescape
from urllib.parse import urljoin, urlsplit

from .edgar import Edgar
from .finance import SHANGHAI, stamp
from .storage import now
from .transport import SourceError, jsonp

HKEX = "https://www.hkexnews.hk"
CNINFO = "https://www.cninfo.com.cn"
HK_HEADERS = {"Referer": HKEX + "/"}
CN_HEADERS = {"Referer": CNINFO + "/"}
DOC_HOSTS = {
    "edgar": {"www.sec.gov", "sec.gov", "archives.sec.gov"},
    "cninfo": {"www.cninfo.com.cn", "static.cninfo.com.cn"},
    "hkexnews": {"www.hkexnews.hk", "www1.hkexnews.hk", "www2.hkexnews.hk"},
}
PERIOD_PATTERNS = (
    ("FY", r"annual (?:results|report)|final results|年度报告|年[度]?报"),
    ("H1", r"interim (?:results|report)|half.year|半年度报告|半年报|中期报告"),
    ("Q1", r"first quarter|一季度报告|第一季度报告|一季报"),
    ("Q3", r"third quarter|三季度报告|第三季度报告|三季报"),
)


def clean_title(value):
    return unescape(re.sub(r"<[^>]+>", " ", value)).strip()


def _period_kind(title):
    if re.search(
        r"notification|notice of (?:publication|board meeting)|摘要|提示性公告|董事会会议通知",
        title,
        re.IGNORECASE,
    ):
        return None
    for kind, pattern in reversed(PERIOD_PATTERNS):
        if re.search(pattern, title, re.IGNORECASE):
            return kind
    return None


def _cn_period(title, kind):
    if kind is None:
        return None, None
    match = re.search(r"(20\d{2})\s*年", title)
    year = int(match[1]) if match else None
    suffix = {"FY": "-12-31", "H1": "-06-30", "Q1": "-03-31", "Q3": "-09-30"}[kind]
    return (f"{year}{suffix}", year) if year else (None, None)


def _hk_period(title, kind):
    match = re.search(r"ended (\d{1,2} [a-z]+ 20\d{2})", title, re.IGNORECASE)
    if not match:
        return None, None
    end = datetime.strptime(match[1], "%d %B %Y").date()
    return str(end), end.year if kind == "FY" else None


def cninfo(http, instrument, start, end, *, limit=2000):
    rows, missing = [], []
    tried = set()
    for lo, hi, code in instrument.windows(date.fromisoformat(start), date.fromisoformat(end), "cninfo"):
        identity = http.json(
            "cninfo",
            f"{CNINFO}/new/information/topSearch/query",
            method="POST",
            data={"keyWord": code, "maxNum": 10},
            headers=CN_HEADERS,
        )
        found = next((row for row in identity if row["code"] == code and row.get("orgId")), None)
        if not found and code != instrument.code:
            identity = http.json(
                "cninfo",
                f"{CNINFO}/new/information/topSearch/query",
                method="POST",
                data={"keyWord": instrument.code, "maxNum": 10},
                headers=CN_HEADERS,
            )
            found = next(
                (row for row in identity if row["code"] == instrument.code and row.get("orgId")), None
            )
        if not found:
            missing.append(f"cninfo_issuer_not_found:{code}")
            continue
        query_key = (lo, hi, found["orgId"])
        if query_key in tried:
            continue
        tried.add(query_key)
        size = min(50, limit)
        for page in range(1, (limit + size - 1) // size + 1):
            raw = http.json(
                "cninfo",
                f"{CNINFO}/new/hisAnnouncement/query",
                method="POST",
                data={
                    "stock": f"{found['code']},{found['orgId']}",
                    "seDate": f"{lo}~{hi}",
                    "pageNum": page,
                    "pageSize": size,
                    "column": "szse",
                    "tabName": "fulltext",
                },
                headers=CN_HEADERS,
            )
            if "announcements" not in raw:
                raise SourceError("invalid_provider_response")
            captured = now()
            for item in raw["announcements"] or []:
                if item.get("orgId") != found["orgId"] or not item.get("adjunctUrl"):
                    continue
                published = datetime.fromtimestamp(item["announcementTime"] / 1000, SHANGHAI)
                public = stamp(
                    published.date()
                    if published.hour == published.minute == published.second == 0
                    else published.isoformat(),
                    SHANGHAI,
                )
                title = clean_title(item["announcementTitle"])
                kind = _period_kind(title)
                period_end, fiscal_year = _cn_period(title, kind)
                rows.append(
                    {
                        "issuer_id": instrument.issuer_id,
                        "release_id": f"cninfo:{item['announcementId']}",
                        "accession": str(item["announcementId"]),
                        "form": kind or "announcement",
                        "title": title,
                        "period_end": period_end,
                        "fiscal_year": fiscal_year,
                        "fiscal_period": kind,
                        "accepted_at": None,
                        "public_at": public,
                        "filing_date": published.date().isoformat(),
                        "original_url": urljoin("https://static.cninfo.com.cn/", item["adjunctUrl"]),
                        "first_seen_at": captured,
                        "captured_at": captured,
                        "provider": "cninfo",
                    }
                )
            if page * size >= (raw.get("totalAnnouncement") or 0):
                break
        else:
            missing.append("provider_window_incomplete")
    return rows, missing


def hkex(http, instrument, start, end, *, limit=2000, report_only=False):
    code = instrument.issuer_id[3:]
    identity = http.request(
        "hkexnews",
        f"{HKEX}/search/prefix.do",
        params={
            "callback": "callback",
            "lang": "EN",
            "type": "A",
            "name": str(int(code)),
            "market": "SEHK",
        },
        headers=HK_HEADERS,
    ).text
    candidates = jsonp(identity).get("stockInfo") or []
    stock_id = next((item["stockId"] for item in candidates if item["code"] == code), None)
    if not stock_id:
        raise SourceError("hkex_stock_id_not_found")
    common = {
        "sortDir": 0,
        "sortByOptions": "Date",
        "category": 0,
        "market": "SEHK",
        "stockId": stock_id,
        "documentType": "",
        "title": "",
        "searchType": 1,
        "lang": "EN",
    }
    rows, missing = [], []
    pending = [(date.fromisoformat(start), date.fromisoformat(end))]
    for _ in range(30):
        if not pending or len(rows) >= limit:
            break
        lo, hi = pending.pop()
        size = 300
        raw = http.json(
            "hkexnews",
            f"{HKEX}/search/titleSearchServlet.do",
            params={
                **common,
                "fromDate": lo.strftime("%Y%m%d"),
                "toDate": hi.strftime("%Y%m%d"),
                "rowRange": size,
            },
            headers=HK_HEADERS,
        )
        items = jsonp(raw["result"]) if raw.get("result") else []
        if items and int(items[0].get("TOTAL_COUNT") or 0) > len(items):
            if lo < hi and (report_only or size >= 300):
                middle = lo + (hi - lo) // 2
                pending.extend(((lo, middle), (middle + timedelta(days=1), hi)))
                continue
            missing.append("provider_window_incomplete")
        captured = now()
        for item in items:
            if code not in re.split(r"<br\s*/?>", item["STOCK_CODE"]) or not item.get("FILE_LINK"):
                continue
            published = datetime.strptime(item["DATE_TIME"], "%d/%m/%Y %H:%M").replace(tzinfo=SHANGHAI)
            title = clean_title(item["TITLE"])
            kind = _period_kind(title)
            if not kind:
                kind = (
                    _period_kind(clean_title(item.get("LONG_TEXT") or ""))
                    if not re.search(r"notice|notification|presentation", title, re.IGNORECASE)
                    else None
                )
            if report_only and not kind:
                continue
            period_end, fiscal_year = _hk_period(title, kind)
            rows.append(
                {
                    "issuer_id": instrument.issuer_id,
                    "release_id": f"hkexnews:{item['NEWS_ID']}",
                    "accession": str(item["NEWS_ID"]),
                    "form": kind or "announcement",
                    "title": title,
                    "period_end": period_end,
                    "fiscal_year": fiscal_year,
                    "fiscal_period": kind,
                    "accepted_at": None,
                    "public_at": stamp(published.isoformat()),
                    "filing_date": str(published.date()),
                    "original_url": urljoin(HKEX, item["FILE_LINK"]),
                    "first_seen_at": captured,
                    "captured_at": captured,
                    "provider": "hkexnews",
                }
            )
    if pending:
        missing.append("provider_window_incomplete")
    return rows[:limit], sorted(set(missing))


def list_remote(http, instrument, start, end, limit, *, cache_dir=None):
    if instrument.market == "CN":
        return cninfo(http, instrument, start, end, limit=max(limit, 50))
    if instrument.market == "HK":
        return hkex(http, instrument, start, end, limit=max(limit, 100))
    return Edgar(http, instrument, cache_dir).filings(start, end), []


def read_original(http, row):
    provider = row["provider"]
    hosts = DOC_HOSTS[provider]
    url = row["original_url"]
    if urlsplit(url).hostname not in hosts:
        raise SourceError("unsupported_document_host")
    response = http.request(provider, url, allowed_hosts=hosts)
    data = response.content
    if data.lstrip().startswith(b"%PDF-"):
        return data, "pdf"
    kind = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if provider == "edgar" and kind in {"text/html", "application/xhtml+xml", "text/plain", "text/xml"}:
        if not data or b"Request Rate Threshold Exceeded" in data[:4096]:
            raise SourceError("document_unavailable")
        return data, {"text/plain": "txt", "text/xml": "xml"}.get(kind, "html")
    raise SourceError("invalid_document")
