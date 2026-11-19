"""Shared data service for Python callers, CLI and HTTP."""

import hashlib
import json
from datetime import UTC, date, datetime, timedelta

from . import china, hong_kong
from .contracts import DataRequest, DocumentRequest, FilingsRequest, json_data
from .edgar import Edgar
from .filings import list_remote, read_original
from .finance import STATEMENTS, day, financial_view, number, stamp, visible
from .instruments import Instruments
from .macro import DOMESTIC, SERIES, fetch_series
from .market import bao_reference, bars, em_valuation, finnhub, hk_historical_valuation, price_chain
from .prices import align_factors, forward, is_session_factor, select_bars
from .storage import TIME_FIELDS, Cache, atomic_json, safe_key, write_lock
from .transport import SourceError, Transport, provider_status

ALIASES = {
    "daily": "bars",
    "adjusted_daily": "bars",
    "dividends": "actions",
    "adjust_factors": "actions",
    "profile": "basic",
    "quotes": "quote",
    "forecasts": "estimates",
    "fred_series": "fred",
    "bls_series": "bls",
    "eia_series": "eia",
    "financial": "facts",
    "filing": "filings",
    "announcements": "filings",
}
DATASETS = (
    {
        "bars",
        "actions",
        "facts",
        "valuation",
        "segments",
        "calendar",
        "basic",
        "quote",
        "estimates",
        "filings",
        "series",
    }
    | STATEMENTS.keys()
    | SERIES
)
VIEWS = {"facts", "quarterly", "cumulative", "annual", "ttm", "half_year"}
ISSUER_DATASETS = {"facts", "segments", "filings"} | STATEMENTS.keys()
ONE_DAY = timedelta(days=1)

CHAINS = {
    "CN": {
        "facts": ["ftshare", "eastmoney", "sina"],
        "valuation": ["ftshare", "baostock", "eastmoney"],
        "financial_details": ["eastmoney"],
        "segments": ["eastmoney"],
        "calendar": ["baostock"],
        "basic": ["baostock"],
        "actions": ["baostock", "ftshare", "eastmoney"],
        "filings": ["cninfo"],
    },
    "US": {
        "facts": ["edgar"],
        "quote": ["finnhub", "eastmoney"],
        "estimates": ["finnhub"],
        "actions": ["tiingo", "eastmoney"],
        "filings": ["edgar"],
    },
    "HK": {
        "facts": ["eastmoney"],
        "valuation": ["eastmoney", "baidu_finance"],
        "actions": ["eastmoney"],
        "filings": ["hkexnews"],
    },
    "series": {
        "fred": ["fred"],
        "bls": ["bls"],
        "eia": ["eia"],
        "government10y": ["ftshare", "chinabond"],
        "dr007": ["chinamoney"],
        "margin": ["ftshare"],
    },
}


def _version(versions):
    versions = [value for value in versions if value]
    if not versions:
        return None
    if len(versions) == 1:
        return versions[0]
    return hashlib.sha256("|".join(sorted(versions)).encode()).hexdigest()


def _timestamp(value):
    return stamp(value) if value else None


def _uncovered(start, end, check, force, *, refresh=True):
    if (
        force
        or not check
        or (
            refresh and datetime.now(UTC) - datetime.fromisoformat(check["checked_at"]) > timedelta(hours=6)
        )
    ):
        return [(start, end)]
    out = []
    for left, right in check["windows"]:
        lo, hi = date.fromisoformat(left), date.fromisoformat(right)
        if hi < start:
            continue
        if lo > end:
            break
        if start < lo:
            out.append((start, lo - ONE_DAY))
        start = max(start, hi + ONE_DAY)
    if start <= end:
        out.append((start, end))
    return out


def _coverage(rows, field):
    dates = [str(row[field])[:10] for row in rows if row.get(field)]
    return {"from": min(dates, default=None), "through": max(dates, default=None)}


def _series_key(dataset, request):
    sid = request.series_id or (dataset if dataset in DOMESTIC else None)
    if not sid:
        raise ValueError("series_id_required")
    if request.dataset == "series" and "." in sid:
        prefix, _, remainder = sid.partition(".")
        if prefix in SERIES:
            dataset, sid = prefix, remainder
    if dataset == "series":
        dataset = request.options.get("provider")
    if dataset not in SERIES:
        raise ValueError("series_provider_required")
    fingerprint = sid.replace("/", ".")
    if "/" in sid or dataset == "eia":
        spec = [
            sid,
            request.options.get("field", "value"),
            request.options.get("frequency"),
            request.options.get("facets", {}),
        ]
        fingerprint = hashlib.sha256(json.dumps(spec, sort_keys=True).encode()).hexdigest()[:24]
    return dataset, sid, safe_key(f"{dataset}.{fingerprint}")


def _dataset(request):
    name = request.dataset or request.section or "facts"
    name = ALIASES.get(name, name)
    if name in VIEWS:
        return "facts"
    if name not in DATASETS:
        raise ValueError("unknown_dataset")
    return name


def _check_key(dataset, request):
    option = request.vintage_date or request.options.get("vintage_date")
    if dataset == "bars" and (request.adjust == "forward" or request.dataset == "adjusted_daily"):
        return "bars.forward"
    if dataset == "fred" and option:
        return f"fred.{day(option)}"
    return dataset


def _lookup_rows(rows, request, field):
    start = str(request.start) if request.start else ""
    end = str(request.end) if request.end else "9999-12-31"
    return [row for row in rows if start <= str(row.get(field) or "")[:10] <= end]


def _latest_series(rows, vintage):
    best = {}

    def recency(row):
        captured = row.get("captured_at") or ""
        label = row.get("vintage_date") or (captured[:10] if row.get("access_path") == "fred_csv" else "")
        return label, captured

    for row in sorted(rows, key=recency):
        if vintage and (not row.get("vintage_date") or row["vintage_date"] > vintage):
            continue
        best[(row["obs_date"], row.get("dimensions"), row.get("source_tag"))] = row
    return list(best.values())


class DataService:
    def __init__(self, cache_dir=None, profile="personal_free", transport=None):
        if profile not in {"personal_free", "free_demo", "personal_advanced"}:
            raise ValueError("invalid_profile")
        self.requested_profile = profile
        self.profile = "personal_free" if profile == "personal_advanced" else profile
        self.cache = Cache(cache_dir, self.profile)
        self.instruments = Instruments(self.cache.market / "instruments.json")
        self.http = transport
        self._own_transport = transport is None
        self._filing_documents = {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self._own_transport and self.http is not None:
            self.http.close()

    @property
    def transport(self):
        if self.http is None:
            self.http = Transport(self.profile)
        return self.http

    @property
    def metadata(self):
        return {
            "profile": self.profile,
            "requested_profile": self.requested_profile,
            "profile_mapped": self.requested_profile != self.profile,
        }

    def catalog(self):
        provider_chains = {key: {**datasets} for key, datasets in CHAINS.items()}
        providers = provider_status(self.profile)
        markets = {}
        for market, example in {"CN": "688008.SH", "US": "NVDA", "HK": "00700.HK"}.items():
            provider_chains[market]["bars"] = list(price_chain(self.instruments.resolve(example)))
            markets[market] = sorted(provider_chains[market])
        for chain in provider_chains.values():
            for names in chain.values():
                for name in names:
                    providers.setdefault(name, "public_no_key")
        return {
            "interface": "financial-data/2",
            "markets": markets,
            "datasets": sorted(DATASETS),
            "dataset_aliases": ALIASES,
            "fields": {key: sorted(fields) for key, fields in STATEMENTS.items()},
            "provider_chains": provider_chains,
            "providers": providers,
            "metadata": self.metadata,
        }

    def search(self, query):
        term = query.strip()
        items = self.instruments.search(term)
        if term and not any(item.name for item in items):
            try:
                found = self.instruments.search_remote(self.transport, term)
            except (SourceError, KeyError, TypeError, ValueError):
                found = []
            if found:
                items = found
        return {"instruments": [item.model_dump(mode="json") for item in items]}

    def _remember(self, instrument):
        self.instruments.items[instrument.instrument_id] = instrument
        path = self.cache.market / "instruments.json"
        with write_lock(path.with_suffix(".lock")):
            current = Instruments(path)
            if instrument.instrument_id not in current.items or not path.exists():
                current.items[instrument.instrument_id] = instrument
                atomic_json(path, [value.model_dump(mode="json") for value in current.items.values()])

    def _storage_subjects(self, request, dataset):
        if dataset in SERIES or dataset == "series":
            dataset, sid, subject = _series_key(dataset, request)
            return [(dataset, "series", subject, None, sid)]
        if not request.symbols:
            raise ValueError("instrument_required")
        result = {}
        for symbol in request.symbols:
            instrument = self.instruments.resolve(symbol)
            subject = instrument.issuer_id if dataset in ISSUER_DATASETS else instrument.instrument_id
            key = (subject, instrument.instrument_id)
            result[key] = (
                dataset,
                "facts" if dataset in STATEMENTS else dataset,
                subject,
                instrument,
                None,
            )
        return list(result.values())

    def query(self, request: DataRequest):
        return self._query(request, _dataset(request), {})

    def _query(self, request, dataset, attempts):
        subjects = []
        as_of = _timestamp(request.as_of) if request.pit_mode == "as_filed" else None
        captured_before = _timestamp(request.captured_before)
        section = (
            request.section
            if request.section in VIEWS
            else (request.dataset if request.dataset in VIEWS else None)
        )
        adjust = "forward" if request.dataset == "adjusted_daily" else request.adjust
        for kind, storage, subject, instrument, sid in self._storage_subjects(request, dataset):
            manifest = self.cache.manifest(storage, subject)
            source = self.cache.read(storage, subject, manifest)
            field, is_financial = TIME_FIELDS[storage], storage == "facts"
            rows = visible(source, as_of, captured_before)
            missing = list(attempts.get((kind, subject), {}).get("missing", []))
            if is_financial:
                rows = financial_view(rows, section, instrument.market)
                if kind in STATEMENTS:
                    rows = [
                        row
                        for row in rows
                        if row["metric_id"] in STATEMENTS[kind] or row.get("statement") == kind
                    ]
                if request.fields:
                    rows = [row for row in rows if row["metric_id"] in request.fields]
            if storage == "series":
                vintage = request.vintage_date or request.options.get("vintage_date")
                rows = _latest_series(rows, day(vintage) if vintage else None)
            if storage == "bars":
                if adjust == "forward":
                    action_manifest = self.cache.manifest("actions", subject)
                    all_actions = self.cache.read("actions", subject, action_manifest)
                    actions = visible(all_actions, as_of, captured_before)
                    providers_with_factors = {
                        (action["provider"], action["ex_date"])
                        for action in actions
                        if is_session_factor(action)
                    }
                    rows = select_bars(rows, price_chain(instrument), providers_with_factors)
                    rows, adjustment_gaps = forward(
                        _lookup_rows(rows, request, field),
                        actions,
                        str(request.end) if request.end else None,
                    )
                    missing.extend(adjustment_gaps)
                else:
                    rows = select_bars(rows, price_chain(instrument))
            rows = _lookup_rows(rows, request, field)
            if rows and storage == "bars" and request.start and request.end:
                check = manifest.get("checks", {}).get(_check_key(kind, request))
                if check:
                    missing.extend(
                        f"unchecked_window:{start}:{end}"
                        for start, end in _uncovered(
                            request.start, request.end, check, False, refresh=False
                        )
                    )
            if request.fields and is_financial:
                available = {row["metric_id"] for row in rows if row["value"] is not None}
                has_reason = {row["metric_id"] for row in rows if row.get("reason")}
                missing.extend(
                    f"missing_field:{name}" for name in request.fields if name not in available | has_reason
                )
            missing.extend(f"{row['reason']}:{str(row[field])[:10]}" for row in rows if row.get("reason"))
            if not rows:
                missing.append("not_cached" if not source else "no_observations_in_window")
            selected = sorted(
                rows,
                key=lambda r: str(r.get(field) or ""),
                reverse=is_financial or storage in {"filings", "quote", "estimates"},
            )
            coverage = _coverage(rows, field)
            missing = sorted(set(missing))
            version = manifest.get("data_version")
            if storage == "bars" and adjust == "forward":
                version = _version([version, action_manifest.get("data_version")])
            requirement = {
                "dataset": kind,
                "subject": subject,
                "status": "missing" if not rows else "partial" if missing else "satisfied",
                "actual_from": coverage["from"],
                "actual_through": coverage["through"],
                "missing": missing,
            }
            subjects.append(
                {
                    "subject": subject,
                    "instrument_id": instrument.instrument_id if instrument else None,
                    "issuer_id": instrument.issuer_id if instrument else None,
                    "rows": selected[request.offset : request.offset + request.limit],
                    "total": len(rows),
                    "data_version": version,
                    "coverage": coverage,
                    "missing": missing,
                    "provider_used": sorted({r["provider"] for r in rows if r.get("provider")}),
                    "requirement": requirement,
                    "attempts": attempts.get((kind, subject), {}).get("attempts", []),
                }
            )
        rows = [row for subject in subjects for row in subject["rows"]]
        return json_data(
            {
                "dataset": dataset,
                "section": section,
                "adjust": adjust,
                "pit_mode": request.pit_mode,
                "as_of": as_of,
                "rows": rows,
                "results": subjects,
                "data_version": _version([s["data_version"] for s in subjects]),
                "coverage": {
                    "from": min(
                        (s["coverage"]["from"] for s in subjects if s["coverage"]["from"]), default=None
                    ),
                    "through": max(
                        (s["coverage"]["through"] for s in subjects if s["coverage"]["through"]),
                        default=None,
                    ),
                },
                "missing": sorted({reason for s in subjects for reason in s["missing"]}),
                "provider_used": sorted({provider for s in subjects for provider in s["provider_used"]}),
                "requirement": subjects[0]["requirement"] if len(subjects) == 1 else None,
                "metadata": self.metadata,
            }
        )

    def fetch(self, request: DataRequest):
        dataset = _dataset(request)
        today = datetime.now(UTC).date()
        end = request.end or today
        start = request.start or end - (
            timedelta(days=365) if dataset in ISSUER_DATASETS else timedelta(days=30)
        )
        if start > end:
            raise ValueError("start_after_end")
        request = request.model_copy(update={"start": start, "end": end})
        states = {}
        for kind, storage, subject, instrument, sid in self._storage_subjects(request, dataset):
            check_key = _check_key(kind, request)
            check = self.cache.manifest(storage, subject).get("checks", {}).get(check_key)
            if instrument:
                self._remember(instrument)
            state = states.setdefault((kind, subject), {"missing": [], "attempts": []})
            for first, last in _uncovered(start, end, check, request.force):
                if kind == "facts" and instrument.market != "US":
                    self._fetch_statements(instrument, subject, first, last, request, state)
                else:
                    self._fetch_window(
                        kind, storage, subject, instrument, sid, first, last, request, check_key, state
                    )
        return self._query(request, dataset, states)

    def _fetch_statements(self, instrument, subject, start, end, request, state):
        for statement in ("income", "balance", "cashflow"):
            check = self.cache.manifest("facts", subject).get("checks", {}).get(statement)
            for first, last in _uncovered(start, end, check, request.force):
                self._fetch_window(
                    statement,
                    "facts",
                    subject,
                    instrument,
                    None,
                    first,
                    last,
                    DataRequest(),
                    statement,
                    state,
                )
        if not state["missing"]:
            self.cache.update("facts", subject, [], str(start), str(end), [], coverage_key="facts")

    def _fetch_window(self, kind, storage, subject, instrument, sid, start, end, request, check_key, state):
        forward_requested = check_key == "bars.forward"
        if forward_requested:
            history = self.cache.manifest("actions", subject).get("coverage", {})
            if history.get("from") and history.get("through"):
                old_start, old_end = (
                    date.fromisoformat(history["from"]),
                    date.fromisoformat(history["through"]),
                )
                if start > old_end:
                    start = old_end - timedelta(days=14)
                if end < old_start:
                    end = old_start + timedelta(days=14)
        if storage == "facts":
            first = (start - timedelta(days=460)).isoformat()
        else:
            first = start.isoformat()
        last = end.isoformat()
        providers = self._chain(kind, instrument)
        best = None
        for provider in providers:
            try:
                rows, side, gaps = self._fetch_provider(
                    kind,
                    provider,
                    instrument,
                    sid,
                    first,
                    last,
                    request,
                    forward_requested,
                )
                if not rows:
                    raise SourceError(gaps[0] if gaps else "no_observations")
                if side and storage == "bars":
                    self.cache.update("actions", subject, side, first, last, gaps, validate=align_factors)
                if side and storage == "facts":
                    self.cache.update("filings", subject, side, first, last, [], checked=False)
                if not gaps:
                    best = (rows, gaps)
                    state["attempts"].append({"provider": provider, "status": "used", "dataset": kind})
                    break
                if best is None:
                    best = (rows, gaps)
                state["attempts"].append({"provider": provider, "status": "partial", "dataset": kind})
            except SourceError as exc:
                state["attempts"].append({"provider": provider, "status": exc.code, "dataset": kind})
                if exc.code.startswith("missing_key:") and len(providers) == 1:
                    state["missing"].append(exc.code)
            except (KeyError, IndexError, ValueError, TypeError, AttributeError):
                state["attempts"].append(
                    {"provider": provider, "status": "structure_changed", "dataset": kind}
                )
        if best is None:
            state["missing"].append(f"provider_data_unavailable:{kind}")
            return
        rows, gaps = best
        if kind == "actions":
            try:
                self.cache.update(
                    storage,
                    subject,
                    rows,
                    first,
                    last,
                    gaps,
                    validate=align_factors,
                    coverage_key=check_key,
                )
            except SourceError as exc:
                state["missing"].append(exc.code)
                return
        else:
            self.cache.update(storage, subject, rows, first, last, gaps, coverage_key=check_key)
        state["missing"].extend(gaps)

    def _chain(self, kind, instrument):
        if kind in SERIES:
            chain = CHAINS["series"][kind]
        elif kind == "bars":
            chain = price_chain(instrument)
        else:
            chains = CHAINS[instrument.market]
            lookup = "facts" if kind in STATEMENTS and kind != "financial_details" else kind
            chain = chains.get(lookup, [])
        return [
            provider
            for provider in chain
            if not (provider == "baostock" and instrument and instrument.exchange == "BJ")
            and not (provider == "ftshare" and self.profile == "free_demo")
        ]

    def _fetch_provider(self, kind, provider, instrument, sid, start, end, request, adjust):
        http = self.transport
        if kind in SERIES:
            options = request.options.copy()
            if request.vintage_date:
                options["vintage_date"] = str(request.vintage_date)
            rows, missing = fetch_series(http, kind, sid, start, end, options, provider)
            return rows, [], missing
        if kind == "filings":
            rows, missing = list_remote(
                http, instrument, start, end, request.limit, cache_dir=self.cache.market
            )
            return rows, [], missing
        if kind == "facts" or kind in STATEMENTS:
            if provider == "edgar":
                rows, filings = Edgar(http, instrument, self.cache.market).facts(start, end)
                return rows, filings, []
            if instrument.market == "CN":
                return china.statements(http, provider, kind, instrument, start, end), [], []
            if provider == "eastmoney":
                return hong_kong.em_statements(http, kind, instrument, start, end), [], []
            raise SourceError("unsupported_provider")
        if kind == "segments":
            return china.segments(http, instrument, start, end), [], []
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if kind == "bars":
            return bars(http, provider, instrument, first, last, with_factors=adjust)
        if kind == "actions" and provider != "baostock":
            _, actions, missing = bars(http, provider, instrument, first, last, with_factors=True)
            return actions, [], missing
        if provider == "baostock":
            return bao_reference(http, kind, instrument, first, last), [], []
        if kind == "valuation":
            if provider == "ftshare":
                raw, missing = china.ft_table(http, kind, start, end, instrument.code)
                rows = [
                    {
                        "session_date": day(row.get("trade_date") or row["date"]),
                        "provider": provider,
                        "currency": instrument.trading_currency,
                        **{
                            field: number(row.get(field))
                            for field in (
                                "pe_ttm",
                                "pb_mrq",
                                "ps_ttm",
                                "pcf_ocf_ttm",
                                "total_market_cap",
                                "total_shares",
                            )
                        },
                    }
                    for row in raw
                ]
                return rows, [], missing
            if provider == "baidu_finance":
                return hk_historical_valuation(http, instrument, first, last), [], []
            return em_valuation(http, instrument, first, last), [], []
        if kind in {"quote", "estimates"}:
            if provider == "finnhub":
                return finnhub(http, kind, instrument, start, end), [], []
            rows, _, _ = bars(http, "eastmoney", instrument, first, last)
            return (
                [
                    {
                        "public_at": row["public_at"],
                        "price": row["close"],
                        "currency": row["currency"],
                        "provider": provider,
                        "quote_kind": "last_daily_close",
                    }
                    for row in rows[-1:]
                ],
                [],
                [],
            )
        raise SourceError("unsupported_dataset")

    def filings(self, request: FilingsRequest):
        if len(request.symbols) != 1:
            raise ValueError("one_instrument_required")
        instrument = self.instruments.resolve(request.symbols[0])
        end = request.end or date.today()
        start = request.start or end - timedelta(days=90)
        if start > end:
            raise ValueError("start_after_end")
        missing = []
        if not request.cached_only:
            self._remember(instrument)
            desired = max(request.limit + request.offset, 300 if request.forms else 100)
            rows, missing = list_remote(
                self.transport, instrument, str(start), str(end), desired, cache_dir=self.cache.market
            )
            if rows:
                self.cache.update("filings", instrument.issuer_id, rows, str(start), str(end), missing)
        manifest = self.cache.manifest("filings", instrument.issuer_id)
        forms = set(request.forms)
        rows = [
            row
            for row in self.cache.read("filings", instrument.issuer_id, manifest)
            if str(start) <= (row.get("filing_date") or "") <= str(end)
            and (not forms or row["form"] in forms or row["form"].removesuffix("/A") in forms)
        ]
        if request.pit_mode == "as_filed":
            rows = visible(rows, _timestamp(request.as_of), _timestamp(request.captured_before))
        rows.sort(key=lambda row: row["public_at"] or "", reverse=True)
        if not rows:
            missing.append("no_filings_in_window")
        return {
            "rows": rows[request.offset : request.offset + request.limit],
            "data_version": manifest.get("data_version"),
            "coverage": _coverage(rows, "filing_date"),
            "missing": sorted(set(missing)),
            "provider_used": sorted({row["provider"] for row in rows}),
            "metadata": self.metadata,
        }

    def cache_filing(self, request: DocumentRequest):
        instrument = self.instruments.resolve(request.instrument_id)
        rows = self.cache.read("filings", instrument.issuer_id)
        row = next(
            (row for row in rows if request.release_id in (row["release_id"], row["accession"])), None
        )
        if not row:
            raise SourceError("filing_not_listed")
        if row.get("library_path") and (self.cache.root / row["library_path"]).is_file():
            return {key: row[key] for key in ("release_id", "library_sha256", "library_path")}
        content, extension = read_original(self.transport, row)
        cached = self.cache.put_document(content, extension)
        self.cache.update(
            "filings",
            instrument.issuer_id,
            [{**row, **cached}],
            row["filing_date"],
            row["filing_date"],
            [],
            checked=False,
        )
        return {"release_id": row["release_id"], **cached}
