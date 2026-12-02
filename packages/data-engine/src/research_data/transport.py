"""Bound API traffic and keep credentials out of local errors and artifacts."""

import json
import os
import re
import subprocess
import threading
import time
from collections import defaultdict
from pathlib import Path
from urllib.parse import urljoin

import httpx

FT_TOOLS = {
    "income": "ft_v1_finance_income",
    "balance": "ft_v1_finance_balance",
    "cashflow": "ft_v1_finance_cashflow",
    "bars": "ft_v1_stock_candlesticks",
    "valuation": "ft_v1_eastmoney_stock_valuation",
    "government10y": "ft_v1_chinabond_yield_daily",
    "margin": "ft_v1_exchange_margin_summaries",
}
INTERVALS = {
    "edgar": 0.2,
    "ftshare": 0.55,
    "baostock": 0.35,
    "eastmoney": 0.35,
    "sina": 0.35,
    "cninfo": 0.45,
    "hkexnews": 0.45,
}
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
DEFAULT_RUNTIME = ""
DEFAULT_FTSHARE = ""
_gate = threading.Lock()
_next_request = defaultdict(float)


class SourceError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def pace(provider):
    with _gate:
        current = time.monotonic()
        slot = max(current, _next_request[provider])
        _next_request[provider] = slot + INTERVALS.get(provider, 0.25)
    if slot > current:
        time.sleep(slot - current)


def jsonp(text):
    start = min((i for c in ("[", "{") if (i := text.find(c)) >= 0), default=-1)
    if start == -1:
        raise SourceError("invalid_provider_response")
    return json.JSONDecoder().raw_decode(text[start:])[0]


class Transport:
    def __init__(self, profile):
        self.profile = profile
        self.client = httpx.Client(timeout=httpx.Timeout(15.0, connect=7.0), follow_redirects=False)

    def close(self):
        self.client.close()

    def key(self, name):
        if self.profile == "free_demo" and name != "EDGAR_IDENTITY":
            return None
        return (os.getenv(name) or "").strip() or None

    def required(self, name):
        key = self.key(name)
        if key is None:
            raise SourceError(f"missing_key:{name}")
        return key

    def request(self, provider, url, *, method="GET", allowed_hosts=None, **kwargs):
        headers = {"User-Agent": self.required("EDGAR_IDENTITY") if provider == "edgar" else USER_AGENT}
        headers.update(kwargs.pop("headers", {}))
        if allowed_hosts is None and provider in {"tiingo", "finnhub", "eia", "fred", "bls"}:
            allowed_hosts = {httpx.URL(url).host}
        for _ in range(4):
            parsed = httpx.URL(url)
            if parsed.scheme != "https" or (allowed_hosts and parsed.host not in allowed_hosts):
                raise SourceError("unsupported_document_host")
            pace(provider)
            try:
                response = self.client.request(method, url, headers=headers, **kwargs)
            except httpx.RemoteProtocolError:
                if method == "GET" and _ == 0:
                    continue
                raise SourceError("provider_unavailable") from None
            except httpx.TimeoutException:
                raise SourceError("provider_timeout") from None
            except httpx.HTTPError:
                raise SourceError("provider_unavailable") from None
            if response.is_redirect and response.headers.get("location") and method == "GET":
                url = urljoin(str(response.url), response.headers["location"])
                kwargs.pop("params", None)
                continue
            if response.status_code == 429:
                raise SourceError("rate_limited")
            if response.status_code in (401, 403):
                raise SourceError("permission_denied")
            if response.is_error:
                raise SourceError(f"http_{response.status_code}")
            return response
        raise SourceError("provider_redirect_limit")

    def json(self, provider, url, **kwargs):
        try:
            return self.request(provider, url, **kwargs).json(parse_float=str)
        except ValueError:
            raise SourceError("invalid_provider_response") from None

    def worker(self, provider, operation, args):
        if provider == "ftshare" and (self.profile == "free_demo" or operation not in FT_TOOLS.values()):
            raise SourceError("ftshare_not_available_for_profile")
        runtime_raw = (os.getenv("RESEARCH_PROVIDER_PYTHON") or DEFAULT_RUNTIME).strip()
        runtime = Path(runtime_raw) if runtime_raw else None
        if runtime is None or not runtime.is_file():
            raise SourceError("provider_runtime_missing")
        pace(provider)
        request = {"provider": provider, "operation": operation, "args": args}
        try:
            process = subprocess.run(
                [str(runtime), "-I", "-B", str(Path(__file__).with_name("_worker.py"))],
                input=json.dumps(request),
                encoding="utf-8",
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=22,
                check=True,
            )
            output = json.loads(process.stdout, parse_float=str)
        except subprocess.TimeoutExpired:
            raise SourceError("provider_timeout") from None
        except (OSError, subprocess.SubprocessError, ValueError):
            raise SourceError("provider_unavailable") from None
        if output.get("error"):
            raise SourceError(output["error"])
        return output


def unpack_ft(raw):
    if raw.get("isError"):
        raise SourceError("provider_rejected")
    node = raw.get("structuredContent")
    if node is None and raw.get("content"):
        node = json.loads(
            next(item["text"] for item in raw["content"] if item.get("type") == "text"), parse_float=str
        )
    if isinstance(node, list):
        return node, {}
    node = node if node is not None else raw
    return node.get("data") or node.get("rows") or [], node.get("metadata") or {}


def provider_status(profile):
    runtime_raw = (os.getenv("RESEARCH_PROVIDER_PYTHON") or DEFAULT_RUNTIME).strip()
    ft_raw = (os.getenv("RESEARCH_FTSHARE_MODULE") or DEFAULT_FTSHARE).strip()
    runtime = bool(runtime_raw and Path(runtime_raw).is_file())
    ft_module = bool(ft_raw and Path(ft_raw).is_file())
    status = {
        "ftshare": "disabled_by_profile"
        if profile == "free_demo"
        else "configured"
        if runtime and ft_module
        else "provider_runtime_missing",
        "baostock": "configured" if runtime else "provider_runtime_missing",
    }
    for name, variable in (
        ("edgar", "EDGAR_IDENTITY"),
        ("tiingo", "TIINGO_API_KEY"),
        ("finnhub", "FINNHUB_API_KEY"),
        ("fred", "FRED_API_KEY"),
        ("bls", "BLS_API_KEY"),
        ("eia", "EIA_API_KEY"),
    ):
        enabled = bool((os.getenv(variable) or "").strip())
        status[name] = (
            "disabled_by_profile"
            if profile == "free_demo" and enabled and name not in ("edgar", "bls", "fred")
            else "configured"
            if enabled and (profile != "free_demo" or name == "edgar")
            else "public_no_key"
            if name in {"bls", "fred"}
            else f"missing_key:{variable}"
        )
    return status


def validated_path(value):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*", value) or any(
        segment in {".", ".."} for segment in value.split("/")
    ):
        raise ValueError("invalid_series_id")
    return value
