"""Resolve trading counters separately from the entities that report."""

import json
import re
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field
from pypinyin import lazy_pinyin

_CN_PATTERNS = (
    re.compile(r"(?:CN\.)?(SH|SZ|BJ)\.?(\d{6})"),
    re.compile(r"(\d{6})\.(SH|SZ|BJ)"),
)
_CN_DIGITS_RE = re.compile(r"\d{6}")
_HK_RE = re.compile(r"(?:HK\.?)?(\d{1,5})(?:\.HK)?")
_US_RE = re.compile(r"[A-Z][A-Z0-9]{0,9}(?:[.-][A-Z0-9]{1,4})?")
_DISK_INSTRUMENTS_CACHE: dict[Path, tuple[tuple[int, int], tuple["Instrument", ...]]] = {}


class Alias(BaseModel):
    code: str
    valid_from: date | None = None
    valid_to: date | None = None
    provider: str | None = None


class Instrument(BaseModel):
    instrument_id: str
    issuer_id: str
    market: Literal["CN", "US", "HK"]
    exchange: str
    trading_currency: str
    name: str | None = None
    names: list[str] = Field(default_factory=list)
    vendor_aliases: list[Alias] = Field(default_factory=list)
    sec_cik: str | None = None

    @property
    def code(self) -> str:
        return self.instrument_id.split(".", 2)[-1] if self.market == "CN" else self.instrument_id[3:]

    def windows(self, start: date, end: date, provider: str) -> list[tuple[date, date, str]]:
        aliases = [a for a in self.vendor_aliases if a.provider is None or a.provider == provider]
        preferred = [a for a in aliases if a.provider == provider]
        if preferred:
            aliases = preferred
        if not aliases:
            return [(start, end, self.code)]
        return sorted(
            (lo, hi, alias.code)
            for alias in aliases
            if (lo := max(start, alias.valid_from or start)) <= (hi := min(end, alias.valid_to or end))
        )


def _instrument(market, exchange, code, **attrs):
    symbol = f"{exchange}.{code}" if market == "CN" else code
    return Instrument(
        instrument_id=f"{market}.{symbol}",
        issuer_id=attrs.pop("issuer_id", f"{market}.{symbol}"),
        market=market,
        exchange=exchange,
        trading_currency=attrs.pop("trading_currency", {"CN": "CNY", "HK": "HKD", "US": "USD"}[market]),
        **attrs,
    )


@lru_cache(maxsize=1)
def _builtins() -> tuple[Instrument, ...]:
    mapping = json.loads(Path(__file__).with_name("bse_codes.json").read_text(encoding="utf-8"))
    effective = date.fromisoformat(mapping["effective"])
    return (
        *(
            _instrument(
                "CN",
                "BJ",
                row["new"],
                name=row["name"],
                vendor_aliases=[
                    Alias(
                        code=row["old"],
                        valid_from=date.fromisoformat(row["listed"]),
                        valid_to=effective - timedelta(days=1),
                    ),
                    Alias(code=row["new"], valid_from=effective),
                ],
            )
            for row in mapping["codes"]
        ),
        _instrument("CN", "SH", "688008", name="澜起科技", names=["Montage Technology"]),
        _instrument("CN", "SZ", "300442", name="润泽科技"),
        _instrument("US", "NASDAQ", "NVDA", name="NVIDIA", names=["英伟达"], sec_cik="0001045810"),
        _instrument("HK", "HKEX", "00700", name="腾讯控股", names=["Tencent", "騰訊控股"]),
        _instrument(
            "HK", "HKEX", "80700", issuer_id="HK.00700", name="腾讯控股人民币柜台", trading_currency="CNY"
        ),
        _instrument("HK", "HKEX", "00016", name="新鸿基地产", names=["Sun Hung Kai Properties"]),
        _instrument("HK", "HKEX", "00823", name="领展房产基金", names=["Link REIT", "領展房產基金"]),
    )


def _parse(value: str) -> Instrument:
    value = value.strip().upper().replace(":", ".")
    for pattern in _CN_PATTERNS:
        match = pattern.fullmatch(value)
        if match:
            left, right = match.groups()
            exchange, code = (right, left) if left.isdigit() else (left, right)
            return _instrument("CN", exchange, code)
    if _CN_DIGITS_RE.fullmatch(value):
        exchange = "BJ" if value.startswith(("4", "8", "920")) else "SH" if value[0] in "69" else "SZ"
        return _instrument("CN", exchange, value)
    match = _HK_RE.fullmatch(value)
    if match:
        return _instrument("HK", "HKEX", match[1].zfill(5))
    ticker = value.removeprefix("US.").removesuffix(".US")
    if _US_RE.fullmatch(ticker):
        return _instrument("US", "US", ticker.replace("-", "."))
    raise ValueError("invalid_instrument")


def _load_disk_instruments(path: Path) -> tuple[Instrument, ...]:
    try:
        stat = path.stat()
    except FileNotFoundError:
        return ()
    resolved = path.resolve()
    stamp = (stat.st_mtime_ns, stat.st_size)
    cached = _DISK_INSTRUMENTS_CACHE.get(resolved)
    if cached is not None and cached[0] == stamp:
        return cached[1]
    loaded = tuple(Instrument.model_validate(item) for item in json.loads(path.read_text(encoding="utf-8")))
    _DISK_INSTRUMENTS_CACHE[resolved] = (stamp, loaded)
    return loaded


@lru_cache(maxsize=2048)
def _search_terms(
    instrument_id: str,
    code: str,
    names: tuple[str, ...],
    alias_codes: tuple[str, ...],
) -> tuple[str, ...]:
    transliterations = [lazy_pinyin(name) for name in names if name]
    raw_terms = (
        instrument_id,
        code,
        *names,
        *alias_codes,
        *("".join(parts) for parts in transliterations),
        *("".join(part[0] for part in parts if part) for parts in transliterations),
    )
    return tuple(term.casefold() for term in raw_terms if term)


class Instruments:
    def __init__(self, path: Path):
        self.items = {item.instrument_id: item for item in _builtins()}
        for instrument in _load_disk_instruments(path):
            self.items[instrument.instrument_id] = instrument
        self.aliases = {
            (instrument.market, instrument.exchange, alias.code): instrument
            for instrument in self.items.values()
            for alias in instrument.vendor_aliases
            if not alias.provider
        }

    def resolve(self, value: str) -> Instrument:
        parsed = _parse(value)
        return (
            self.items.get(parsed.instrument_id)
            or self.aliases.get((parsed.market, parsed.exchange, parsed.code))
            or parsed
        )

    def search(self, term: str) -> list[Instrument]:
        query = term.strip().casefold()
        if not query:
            return list(self.items.values())[:30]
        matches = []
        for item in self.items.values():
            terms = _search_terms(
                item.instrument_id,
                item.code,
                (item.name or "", *item.names),
                tuple(alias.code for alias in item.vendor_aliases),
            )
            if any(query in candidate for candidate in terms):
                matches.append(item)
        try:
            exact = self.resolve(term)
        except ValueError:
            exact = None
        if exact and (not matches or exact.instrument_id in self.items):
            matches = [exact, *(i for i in matches if i.instrument_id != exact.instrument_id)]
        return matches[:30]

    def search_remote(self, http, term: str) -> list[Instrument]:
        response = http.json(
            "eastmoney",
            "https://searchapi.eastmoney.com/api/suggest/get",
            params={"input": term, "type": "14", "count": 15},
            headers={"Referer": "https://www.eastmoney.com/"},
        )
        rows = (response.get("QuotationCodeTable") or {}).get("Data") or []
        matches = {}
        for row in rows:
            kind, venue, code = row["Classify"], str(row["MktNum"]), row["Code"]
            if kind in {"AStock", "NEEQ"} and row.get("SecurityTypeName") == "京A":
                parsed = self.resolve(f"CN.BJ.{code}")
            elif kind == "AStock" and venue in {"1", "0"}:
                parsed = self.resolve(f"{code}.{'SH' if venue == '1' else 'SZ'}")
            elif kind == "HK" and venue == "116":
                parsed = self.resolve(f"{code}.HK")
            elif kind == "UsStock" and venue in {"105", "106", "107"}:
                parsed = self.resolve(f"US.{code}")
                parsed = parsed.model_copy(
                    update={
                        "exchange": {
                            "105": "NASDAQ",
                            "106": "NYSE",
                            "107": "AMEX",
                        }[venue]
                    }
                )
            else:
                continue
            if parsed.name is None:
                parsed = parsed.model_copy(
                    update={"name": row["Name"], "names": [row["PinYin"]] if row.get("PinYin") else []}
                )
            matches[parsed.instrument_id] = parsed
        return list(matches.values())
