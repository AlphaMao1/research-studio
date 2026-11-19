from types import SimpleNamespace

import pytest
from research_data.contracts import DataRequest
from research_data.service import DataService
from research_data.transport import SourceError


class PublicVintage:
    def key(self, name):
        assert name == "FRED_API_KEY"

    def request(self, provider, url, *, params):
        assert provider == "fred"
        if url == "https://fred.stlouisfed.org/graph/fredgraph.csv":
            return SimpleNamespace(text="observation_date,DGS10\n2025-10-09,4.42\n")
        assert url == "https://alfred.stlouisfed.org/graph/alfredgraph.csv"
        vintage = params["vintage_date"].replace("-", "")
        amount = "4.10" if vintage == "20251020" else "4.25"
        return SimpleNamespace(text=f"observation_date,DGS10_{vintage}\n2025-10-09,{amount}\n")

    def required(self, name):
        raise SourceError(f"missing_key:{name}")


def test_fred_cached_vintages_respect_as_of_and_explicit_vintage(tmp_path):
    data = {"dataset": "fred", "series_id": "DGS10", "start": "2025-10-09", "end": "2025-10-09"}
    with DataService(tmp_path, transport=PublicVintage()) as service:
        for vintage in ("2025-10-20", "2025-10-22"):
            result = service.fetch(DataRequest.model_validate({**data, "vintage_date": vintage}))
            assert result["rows"][0]["vintage_date"] == vintage
        latest = service.query(DataRequest.model_validate(data))
        earlier = service.query(
            DataRequest.model_validate(
                {
                    **data,
                    "pit_mode": "as_filed",
                    "as_of": "2025-10-21T00:00:00Z",
                }
            )
        )
        assert (latest["rows"][0]["value"], earlier["rows"][0]["value"]) == (4.25, 4.1)
        current = service.fetch(DataRequest.model_validate(data))
        assert current["rows"][0]["value"] == 4.42


def test_eia_without_key_exposes_gap_and_leaves_cache_empty(monkeypatch, tmp_path):
    monkeypatch.delenv("EIA_API_KEY", raising=False)
    with DataService(tmp_path, transport=PublicVintage()) as service:
        assert service.catalog()["providers"]["eia"] == "missing_key:EIA_API_KEY"
        result = service.fetch(
            DataRequest(
                dataset="eia",
                series_id="petroleum/pri/spt",
                options={"frequency": "daily"},
            )
        )
        assert "missing_key:EIA_API_KEY" in result["missing"]
        assert result["data_version"] is None
    assert not (tmp_path / "market").exists()


def test_fred_rejects_unlabelled_vintage_csv():
    class IncorrectVintage(PublicVintage):
        def request(self, provider, url, *, params):
            return SimpleNamespace(text="observation_date,DGS10\n2025-10-09,4.20\n")

    from research_data.macro import fetch_series

    with pytest.raises(SourceError, match="unverified_fred_vintage"):
        fetch_series(
            IncorrectVintage(),
            "fred",
            "DGS10",
            "2025-10-09",
            "2025-10-09",
            {"vintage_date": "2025-10-20"},
            "fred",
        )
