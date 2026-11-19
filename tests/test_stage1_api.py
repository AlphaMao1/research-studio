import asyncio
import hashlib
import json
from decimal import Decimal
from pathlib import Path

import httpx
from research_data.finance import classify, fact, stamp
from research_data.service import DataService
from research_data.storage import Cache
from research_data.transport import FT_TOOLS, SourceError
from studio_core.api import create_app


class API:
    def __init__(self, app):
        self.transport = httpx.ASGITransport(app=app)

    def request(self, method, path, **kwargs):
        async def send():
            async with httpx.AsyncClient(transport=self.transport, base_url="http://studio.test") as client:
                return await client.request(method, path, **kwargs)

        return asyncio.run(send())

    def get(self, path, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path, **kwargs):
        return self.request("POST", path, **kwargs)

    def put(self, path, **kwargs):
        return self.request("PUT", path, **kwargs)


def test_api_keyless_bars_and_zero_network_query(monkeypatch, tmp_path):
    class Provider:
        def required(self, key):
            raise SourceError(f"missing_key:{key}")

        def json(self, provider, url, **kwargs):
            assert provider == "eastmoney"
            assert kwargs["params"]["secid"] == "105.NVDA"
            return {
                "data": {
                    "code": "NVDA",
                    "klines": ["2025-10-09,192.225,192.57,195.3,191.06,182997234,36540"],
                }
            }

    monkeypatch.delenv("TIINGO_API_KEY", raising=False)
    monkeypatch.delenv("EIA_API_KEY", raising=False)
    monkeypatch.setattr(DataService, "transport", property(lambda _: Provider()))
    client = API(create_app(tmp_path))
    catalog = client.get("/api/v1/data/catalog").json()
    assert catalog["providers"]["eia"] == "missing_key:EIA_API_KEY"
    assert all(name.startswith("ft_v1_") for name in FT_TOOLS.values())
    identity = client.get("/api/v1/data/instruments", params={"q": "837023"}).json()
    assert identity["instruments"][0]["instrument_id"] == "CN.BJ.920123"
    body = {"dataset": "daily", "security_ids": ["NVDA"], "start": "2025-10-09", "end": "2025-10-09"}
    result = client.post("/api/v1/data/fetch", json=body)
    assert result.status_code == 200
    data = result.json()
    assert data["provider_used"] == ["eastmoney"]
    assert data["results"][0]["attempts"][0]["status"] == "missing_key:TIINGO_API_KEY"
    assert data["rows"][0]["close"] == 192.57
    assert data["coverage"] == {"from": "2025-10-09", "through": "2025-10-09"}

    def fail(_):
        raise AssertionError("query contacted provider")

    monkeypatch.setattr(DataService, "transport", property(fail))
    queried = client.post("/api/v1/data/query", json=body).json()
    assert (queried["rows"], queried["data_version"]) == (data["rows"], data["data_version"])
    assert client.post("/api/v1/data/query", json={**body, "pit_mode": "as_filed"}).status_code == 422


def test_http_document_sha_and_metrics(monkeypatch, tmp_path):
    cache = Cache(tmp_path)
    sample_pdf = b"%PDF-1.7\nsample original"
    stamp_ = stamp("2025-04-01T18:03:00Z")
    rows = [
        {
            "release_id": "cninfo:123",
            "accession": "123",
            "public_at": stamp_,
            "form": "FY",
            "filing_date": "2025-04-01",
            "provider": "cninfo",
            "original_url": "https://static.cninfo.com.cn/a.pdf",
        }
    ]
    cache.update("filings", "CN.SH.688008", rows, "2025-04-01", "2025-04-10", [])

    class Download:
        def request(self, provider, url, *, allowed_hosts):
            assert provider == "cninfo"
            assert url == "https://static.cninfo.com.cn/a.pdf"
            assert "static.cninfo.com.cn" in allowed_hosts
            return httpx.Response(200, content=sample_pdf, headers={"content-type": "application/pdf"})

    monkeypatch.setattr(DataService, "transport", property(lambda _: Download()))
    service = API(create_app(tmp_path))
    found = service.post(
        "/api/v1/data/filings/list",
        json={
            "instrument_id": "688008.SH",
            "cached_only": True,
            "start": "2025-04-01",
            "end": "2025-04-10",
        },
    ).json()
    assert found["rows"][0]["release_id"] == "cninfo:123"
    body = {"instrument_id": "688008.SH", "release_id": "cninfo:123"}
    document = service.post("/api/v1/data/filings/cache", json=body).json()
    assert document["library_sha256"] == hashlib.sha256(sample_pdf).hexdigest()
    assert (tmp_path / document["library_path"]).read_bytes() == sample_pdf
    assert service.post("/api/v1/data/filings/cache", json=body).json() == document

    for metric_id, value in (("revenue", 120), ("net_profit", 0), ("operating_cashflow", 40)):
        start, end = "2024-01-01", "2024-12-31"
        row = fact(
            "CN.SH.688008",
            metric_id,
            metric_id,
            start=start,
            end=end,
            year=2024,
            slot=4,
            kind=classify(start, end)[0],
            value=Decimal(value),
            currency="CNY",
            provider="sample",
            release_id="test:1",
            public_at=stamp_,
        )
        cache.update("facts", "CN.SH.688008", [row], start, end, [])
    payload = {
        "key": "cash_ratio",
        "name": "Cash ratio",
        "expression": "ratio(cash, profit)",
        "inputs": {"cash": "operating_cashflow", "profit": "net_profit"},
    }
    saved = service.put("/api/v1/data/metrics/cash_ratio", json=payload)
    assert saved.status_code == 200
    assert service.get("/api/v1/data/metrics").json()[0]["version"] == saved.json()["version"]
    assert (
        service.put("/api/v1/data/metrics/cash_ratio", json={**payload, "name": "changed"}).status_code
        == 409
    )
    result = service.post(
        "/api/v1/data/metrics/compute", json={"metric_id": "cash_ratio", "instrument_id": "688008.SH"}
    ).json()
    output = result["results"][0]["rows"][0]
    assert output["reason"] == "zero_denominator" and output["value"] is None


def test_openapi_export_matches_running_contract():
    path = Path(__file__).resolve().parents[1] / "docs" / "openapi.v1.json"
    contract = json.loads(path.read_text(encoding="utf-8"))
    assert contract == create_app().openapi()
    assert {path for path in contract["paths"] if path.startswith("/api/v1/data/")} == {
        f"/api/v1/data/{path}"
        for path in (
            "catalog",
            "instruments",
            "query",
            "fetch",
            "filings/list",
            "filings/cache",
            "metrics",
            "metrics/{id}",
            "metrics/compute",
        )
    }


def test_instrument_pinyin_lookup_can_discover_an_uncached_security(monkeypatch, tmp_path):
    class Provider:
        def json(self, provider, url, *, params, headers):
            assert provider == "eastmoney"
            assert params["input"] == "gzmt"
            return {
                "QuotationCodeTable": {
                    "Data": [
                        {
                            "Classify": "AStock",
                            "MktNum": "1",
                            "Code": "600519",
                            "SecurityTypeName": "沪A",
                            "Name": "贵州茅台",
                            "PinYin": "GZMT",
                        }
                    ]
                }
            }

    monkeypatch.setattr(DataService, "transport", property(lambda _: Provider()))
    client = API(create_app(tmp_path))
    result = client.get("/api/v1/data/instruments", params={"q": "gzmt"}).json()
    assert result["instruments"][0]["instrument_id"] == "CN.SH.600519"
    assert result["instruments"][0]["name"] == "贵州茅台"
    assert not (tmp_path / "market").exists()
