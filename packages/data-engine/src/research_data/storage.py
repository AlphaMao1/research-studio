"""Publish immutable Parquet generations through atomic per-subject manifests."""

import hashlib
import json
import os
import re
import threading
import time
from contextlib import contextmanager, suppress
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

DEFAULT_ROOT = "D:/Research_Cache"
SAFE_KEY_RE = re.compile(r"[A-Za-z0-9_.-]{1,180}")
_duckdb_local = threading.local()
TIME_FIELDS = {
    "bars": "session_date",
    "actions": "ex_date",
    "facts": "period_end",
    "filings": "filing_date",
    "series": "obs_date",
    "valuation": "session_date",
    "segments": "period_end",
    "calendar": "session_date",
    "basic": "as_of",
    "quote": "public_at",
    "estimates": "event_date",
}
KEY_FIELDS = {
    "bars": ("session_date", "provider"),
    "actions": ("ex_date", "provider", "action_type"),
    "facts": (
        "metric_id",
        "period_start",
        "period_end",
        "measure_kind",
        "currency",
        "unit",
        "scope",
        "release_id",
        "source_tag",
        "provider",
    ),
    "filings": ("release_id",),
    "series": ("obs_date", "vintage_date", "provider", "dimensions"),
    "valuation": ("session_date", "provider"),
    "segments": ("period_end", "category", "segment", "release_id"),
    "calendar": ("session_date",),
    "basic": ("as_of", "provider"),
    "quote": ("public_at", "provider"),
    "estimates": ("event_date", "provider", "captured_at"),
}


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def safe_key(value: str) -> str:
    if not SAFE_KEY_RE.fullmatch(value) or value in {".", ".."}:
        raise ValueError("invalid_storage_key")
    return value


def _parquet_connection():
    connection = getattr(_duckdb_local, "connection", None)
    if connection is None:
        connection = duckdb.connect(":memory:", config={"threads": 1})
        _duckdb_local.connection = connection
    return connection


def _parquet_cell(value):
    """Keep Decimal within Decimal128 precision (<=38) so DuckDB never hits Decimal256 corruption."""
    if isinstance(value, Decimal) and value.as_tuple().exponent < -10:
        return value.quantize(Decimal("0.0000000001")).normalize()
    return value


def replace(source: Path, target: Path):
    for delay in (0.0, 0.02, 0.05, 0.1):
        if delay:
            time.sleep(delay)
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if delay == 0.1:
                raise


def atomic_bytes(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{uuid4().hex}.tmp")
    try:
        with temp.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def atomic_json(path: Path, data):
    atomic_bytes(path, (json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode())


@contextmanager
def write_lock(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt

            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(stream.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            if os.name == "nt":
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


class Cache:
    def __init__(self, root: str | Path | None = None, profile: str = "personal_free"):
        self.root = Path(root or os.getenv("RESEARCH_CACHE_DIR") or DEFAULT_ROOT).resolve()
        self.market = self.root / "market"
        self.library = self.root / "library"
        self.profile = profile

    def _manifest_path(self, dataset: str, subject: str) -> Path:
        prefix = "free_demo." if self.profile == "free_demo" else ""
        return self.market / "manifests" / f"{prefix}{dataset}.{safe_key(subject)}.json"

    def manifest(self, dataset: str, subject: str) -> dict:
        path = self._manifest_path(dataset, subject)
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}

    def read(self, dataset: str, subject: str, manifest: dict | None = None) -> list[dict]:
        if manifest is None:
            manifest = self.manifest(dataset, subject)
        paths = [str(self.market / shard["path"]) for shard in manifest.get("partitions", [])]
        if not paths:
            return []
        cursor = _parquet_connection().execute(
            "SELECT * FROM read_parquet(?, union_by_name=true)", [paths]
        )
        columns = [column[0] for column in cursor.description]
        return [dict(zip(columns, row, strict=True)) for row in cursor.fetchall()]

    def update(
        self,
        dataset: str,
        subject: str,
        rows: list[dict],
        start: str,
        end: str,
        missing: list[str],
        *,
        checked: bool = True,
        validate=None,
        coverage_key=None,
    ) -> dict:
        target = self._manifest_path(dataset, subject)
        key_fields = KEY_FIELDS[dataset]

        def key(row):
            return tuple(row.get(field) for field in key_fields)

        with write_lock(target.with_suffix(".lock")):
            old = self.manifest(dataset, subject)
            existing = self.read(dataset, subject, old)
            if validate:
                validate(existing, rows)
            merged = {key(row): row for row in existing}
            for row in rows:
                row_key = key(row)
                previous = merged.get(row_key, {})
                merged[row_key] = {**previous, **row}
                for field in ("first_seen_at", "library_sha256", "library_path"):
                    if previous.get(field) and not row.get(field):
                        merged[row_key][field] = previous[field]
                if previous.get("first_seen_at") and row.get("first_seen_at"):
                    merged[row_key]["first_seen_at"] = min(previous["first_seen_at"], row["first_seen_at"])
                stable = set(previous) | set(row)
                if "captured_at" in previous and all(
                    previous.get(f) == merged[row_key].get(f) for f in stable - {"captured_at"}
                ):
                    merged[row_key]["captured_at"] = previous["captured_at"]
            partitions = old.get("partitions", [])
            if list(merged.values()) != existing:
                prefix = "free_demo." if self.profile == "free_demo" else ""
                folder = self.market / dataset / (prefix + safe_key(subject))
                folder.mkdir(parents=True, exist_ok=True)
                temp = folder / f".{uuid4().hex}.tmp"
                try:
                    fields = sorted({field for row in merged.values() for field in row})
                    table = pa.Table.from_pylist(
                        [{f: _parquet_cell(r.get(f)) for f in fields} for r in merged.values()]
                    )
                    pq.write_table(table, temp, compression="zstd")
                    with temp.open("r+b") as stream:
                        sha = hashlib.file_digest(stream, "sha256").hexdigest()
                        os.fsync(stream.fileno())
                    shard = folder / f"{sha}.parquet"
                    if not shard.exists():
                        replace(temp, shard)
                    partitions = [{"path": shard.relative_to(self.market).as_posix(), "sha256": sha}]
                finally:
                    temp.unlink(missing_ok=True)
            days = sorted(
                str(r[TIME_FIELDS[dataset]])[:10] for r in merged.values() if r.get(TIME_FIELDS[dataset])
            )
            checks = old.get("checks", {})
            coverage_key = coverage_key or dataset
            previous_check = checks.get(coverage_key, {})
            windows = previous_check.get("windows", [])
            checked_at = now()
            if checked and not missing:
                windows = merge_windows([*windows, [start, end]])
                checks[coverage_key] = {"windows": windows, "checked_at": checked_at}
            retained_prev = [
                part for part in old.get("partitions", []) if part not in partitions
            ][:1]
            result = {
                "subject": subject,
                "dataset": dataset,
                "data_version": partitions[0]["sha256"] if partitions else None,
                "partitions": partitions,
                "previous_partitions": retained_prev,
                "coverage": {"from": days[0] if days else None, "through": days[-1] if days else None},
                "checks": checks,
                "missing": missing,
                "last_checked_at": checked_at,
            }
            atomic_json(target, result)
            keep_names = {
                Path(part["path"]).name for part in [*partitions, *retained_prev]
            }
            if partitions:
                shard_dir = (self.market / partitions[0]["path"]).parent
                for candidate in shard_dir.glob("*.parquet"):
                    if candidate.name not in keep_names:
                        with suppress(OSError):
                            candidate.unlink(missing_ok=True)
            return result

    def put_document(self, data: bytes, extension: str) -> dict:
        sha = hashlib.sha256(data).hexdigest()
        path = self.library / sha[:2] / f"{sha}.{extension}"
        if not path.exists():
            atomic_bytes(path, data)
        return {"library_sha256": sha, "library_path": path.relative_to(self.root).as_posix()}


def merge_windows(windows):
    result = []
    for start, end in sorted(windows):
        if result and (date.fromisoformat(start) - date.fromisoformat(result[-1][1])) <= timedelta(days=1):
            result[-1][1] = max(end, result[-1][1])
        else:
            result.append([start, end])
    return result
