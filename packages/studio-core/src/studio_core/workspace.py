"""File-native project assets, optimistic writes and library references."""

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from uuid import uuid4

from research_data.storage import Cache, atomic_bytes, now, safe_key, write_lock

DEFAULT_WORKSPACE = "D:/Research_Workspace"
ASSET_PATTERNS = tuple(
    (re.compile(pattern), kind)
    for pattern, kind in (
        (r"project\.json", "project"),
        (r"base/sources/([^/]+)\.json", "source"),
        (r"(?:base|research)/tables/([^/]+)\.csv", "table"),
        (r"research/([^/]+)\.md", "document"),
        (r"research/charts/([^/]+)\.json", "chart"),
        (r"models/([^/]+)/model\.json", "model"),
        (r"models/([^/]+)/scenarios/([^/]+)\.json", "scenario"),
        (r"models/([^/]+)/snapshots/([^/]+)\.json", "snapshot"),
        (r"ledger/beliefs/([^/]+)\.json", "belief"),
        (r"ledger/annotations/([^/]+)\.json", "annotation"),
        (r"threads/([^/]+)/thread\.json", "thread"),
        (r"threads/([^/]+)/notes\.md", "thread_notes"),
        (r"threads/([^/]+)/proposal\.json", "proposal"),
    )
)
TABLE_META_RE = re.compile(r"(?:base|research)/tables/[^/]+\.meta\.json")
SHA256_HEX_RE = re.compile(r"[a-f0-9]{64}")
MARKDOWN_KINDS = {"document", "thread_notes"}
MANAGED_LAYERS = {"ledger", "threads"}
WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"{p}{n}" for p in ("COM", "LPT") for n in range(1, 10))}


class WorkspaceError(Exception):
    def __init__(self, code, status, latest=None, **details):
        super().__init__(code)
        self.code = code
        self.status = status
        self.latest = latest
        self.details = details

    def payload(self):
        result = {"error": {"code": self.code}, **self.details}
        if self.status == 412:
            result.update(
                etag=self.latest.etag if self.latest else None,
                latest=self.latest.as_dict() if self.latest else None,
            )
        return result


def identifier(value):
    if not isinstance(value, str):
        raise ValueError("invalid_asset_id")
    safe_key(value)
    if value.startswith(".") or value.endswith(".") or value.split(".")[0].upper() in WINDOWS_RESERVED:
        raise ValueError("invalid_asset_id")
    return value


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


def digest(content):
    return hashlib.sha256(content).hexdigest()


def inside(root, relative, *, resolved_root=None):
    target = root / relative
    base = resolved_root if resolved_root is not None else root.resolve()
    if not target.resolve().is_relative_to(base):
        raise ValueError("path_outside_storage")
    return target


def runtime_path(project, cache_dir, relative):
    cache = Cache(cache_dir).root
    target = inside(cache, f"studio-runtime/{relative}", resolved_root=cache)
    if target.resolve().is_relative_to(project.root.parent.parent.resolve()):
        raise ValueError("studio_runtime_inside_workspace")
    return target


def require_generic_write(aid: str):
    layer = aid.replace("\\", "/").partition("/")[0]
    if layer.casefold() in MANAGED_LAYERS:
        raise WorkspaceError("asset_managed_endpoint_required", 403)


def asset_kind(aid):
    for pattern, kind in ASSET_PATTERNS:
        if match := pattern.fullmatch(aid):
            for part in match.groups():
                identifier(part)
            return kind
    raise ValueError("invalid_asset_id")


def asset_for_file(relative):
    aid = relative.as_posix()
    if TABLE_META_RE.fullmatch(aid):
        aid = aid.removesuffix(".meta.json") + ".csv"
    try:
        asset_kind(aid)
    except ValueError:
        return None
    return aid


def read_bytes(path):
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def _reject_nonfinite_constant(_value: str):
    raise ValueError("invalid_asset_json")


def read_json(raw):
    try:
        data = json.loads(raw.decode("utf-8-sig"), parse_constant=_reject_nonfinite_constant)
    except (UnicodeError, ValueError) as exc:
        raise ValueError("invalid_asset_json") from exc
    if not isinstance(data, dict):
        raise ValueError("asset_object_required")
    return data


@dataclass(frozen=True)
class Asset:
    aid: str
    kind: str
    etag: str
    content: dict | str

    def as_dict(self):
        return {"aid": self.aid, "kind": self.kind, "etag": self.etag, "content": self.content}


class Project:
    def __init__(self, root):
        self.root = root
        self._resolved_root = root.resolve()
        self.slug = self._resolved_root.name
        self.lock = inside(root, ".studio.lock", resolved_root=self._resolved_root)

    def paths(self, aid):
        kind = asset_kind(aid)
        primary = inside(self.root, aid, resolved_root=self._resolved_root)
        return (
            (
                primary,
                inside(
                    self.root,
                    primary.with_suffix(".meta.json").relative_to(self.root),
                    resolved_root=self._resolved_root,
                ),
            )
            if kind == "table"
            else (primary,)
        )

    def _write_paths(self, aid):
        paths = self.paths(aid)
        root = self._resolved_root
        for path in paths:
            logical = path.relative_to(self.root)
            # Replacing a leaf is atomic even for a symlink. A junction in its parent
            # can redirect the write into or away from a managed directory.
            physical = (path.parent.resolve() / path.name).relative_to(root)
            layers = {logical.parts[0].casefold(), physical.parts[0].casefold()}
            if physical != logical and layers & MANAGED_LAYERS:
                raise WorkspaceError("asset_managed_endpoint_required", 403)
        return paths

    def _read(self, aid):
        paths = self.paths(aid)
        if len(paths) == 1:
            return (read_bytes(paths[0]),)
        if not any(path.is_file() for path in paths):
            return (None, None)
        # A manually created project may have no lock yet. A first Studio writer
        # creates it before changing either file, so recheck after the unlocked read.
        if not self.lock.exists():
            parts = tuple(map(read_bytes, paths))
            if not self.lock.exists():
                return parts
        with write_lock(self.lock):
            return tuple(map(read_bytes, paths))

    def _read_raw_unlocked(self, aid):
        return tuple(map(read_bytes, self.paths(aid)))

    @staticmethod
    def _etag(parts):
        if all(part is None for part in parts):
            return None
        if len(parts) == 1:
            return digest(parts[0])
        framed = b"".join(
            b"-" if part is None else b"+" + len(part).to_bytes(8, "big") + part for part in parts
        )
        return digest(framed)

    def etag(self, aid):
        return self._etag(self._read(aid))

    def _asset(self, aid, parts):
        if all(part is None for part in parts):
            raise WorkspaceError("asset_not_found", 404)
        kind = asset_kind(aid)
        if kind == "table":
            csv, meta = parts
            return Asset(
                aid,
                kind,
                self._etag(parts),
                {
                    "csv": csv.decode("utf-8-sig") if csv is not None else None,
                    "metadata": read_json(meta) if meta is not None else None,
                },
            )
        raw = parts[0]
        return Asset(
            aid, kind, digest(raw), raw.decode("utf-8-sig") if kind in MARKDOWN_KINDS else read_json(raw)
        )

    def get(self, aid):
        return self._asset(aid, self._read(aid))

    def _get_unlocked(self, aid):
        return self._asset(aid, self._read_raw_unlocked(aid))

    def _conflict(self, asset_id, parts, code="etag_mismatch", **details):
        tag = self._etag(parts)
        current = None
        if tag is not None:
            try:
                current = self._asset(asset_id, parts)
            except ValueError:
                raw = [
                    part.decode("utf-8-sig", errors="replace") if part is not None else None
                    for part in parts
                ]
                content = raw[0] if len(raw) == 1 else {"csv": raw[0], "metadata": raw[1]}
                current = Asset(asset_id, asset_kind(asset_id), tag, content)
        return WorkspaceError(code, 412, current, **details)

    def _previous(self, aid, paths, expected_etag):
        previous = tuple(map(read_bytes, paths))
        if expected_etag is not None:
            tag = self._etag(previous)
            candidates = {candidate.strip() for candidate in expected_etag.split(",")}
            if tag is None or not ({"*", tag, f'"{tag}"'} & candidates):
                raise self._conflict(aid, previous)
        return previous

    def _replace(self, paths, previous, parts):
        changed = []
        try:
            for path, old, new in zip(paths, previous, parts, strict=True):
                if old != new:
                    if new is None:
                        path.unlink(missing_ok=True)
                    else:
                        atomic_bytes(path, new)
                    changed.append((path, old))
        except OSError:
            for path, old in reversed(changed):
                if old is None:
                    path.unlink(missing_ok=True)
                else:
                    atomic_bytes(path, old)
            raise

    def put(self, aid, content, expected_etag=None, *, create_only=False):
        require_generic_write(aid)
        with write_lock(self.lock):
            return self._put_unlocked(aid, content, expected_etag, create_only=create_only)

    def _put_unlocked(self, aid, content, expected_etag=None, *, create_only=False):
        paths = self._write_paths(aid)
        kind = asset_kind(aid)
        if kind == "snapshot" and not create_only:
            raise WorkspaceError("snapshot_immutable", 409)
        parts = self._encode(kind, content)
        previous = self._previous(aid, paths, expected_etag)
        if create_only and any(p is not None for p in previous):
            raise WorkspaceError("asset_already_exists", 409)
        if kind == "project" and previous[0] is not None:
            old = read_json(previous[0])
            merged = {**old, **content, "updated_at": now()}
            for field in ("schema_version", "project_id", "slug", "created_at"):
                if merged.get(field) != old.get(field):
                    raise ValueError(f"project_identity_immutable:{field}")
            parts = (json_bytes(merged),)
        self._replace(paths, previous, parts)
        return self._asset(aid, parts)

    @staticmethod
    def _encode(kind, content):
        if kind in MARKDOWN_KINDS:
            if not isinstance(content, str):
                raise ValueError("markdown_text_required")
            return (content.encode("utf-8"),)
        if not isinstance(content, dict):
            raise ValueError("asset_object_required")
        if kind != "table":
            return (json_bytes(content),)
        csv, metadata = content.get("csv"), content.get("metadata", content.get("meta"))
        if not isinstance(csv, str) or not isinstance(metadata, dict):
            raise ValueError("table_csv_and_metadata_required")
        return (csv.encode(), json_bytes(metadata))

    def delete(self, aid, expected_etag=None):
        require_generic_write(aid)
        with write_lock(self.lock):
            self._delete_unlocked(aid, expected_etag)

    def _delete_unlocked(self, aid, expected_etag=None):
        kind = asset_kind(aid)
        if kind in {"snapshot", "project"}:
            raise WorkspaceError(f"{kind}_immutable", 409)
        paths = self._write_paths(aid)
        previous = self._previous(aid, paths, expected_etag)
        if all(p is None for p in previous):
            raise WorkspaceError("asset_not_found", 404)
        self._replace(paths, previous, (None,) * len(paths))

    def ids(self, *patterns):
        patterns = patterns or (
            "project.json",
            "base/sources/*.json",
            "base/tables/*",
            "research/*.md",
            "research/tables/*",
            "research/charts/*.json",
            "models/*/model.json",
            "models/*/scenarios/*.json",
            "models/*/snapshots/*.json",
            "ledger/beliefs/*.json",
            "ledger/annotations/*.json",
            "threads/*/thread.json",
            "threads/*/notes.md",
            "threads/*/proposal.json",
        )
        return sorted(
            {
                aid
                for pattern in patterns
                for path in self.root.glob(pattern)
                if path.is_file() and path.resolve().is_relative_to(self._resolved_root)
                if (aid := asset_for_file(path.relative_to(self.root))) is not None
            }
        )

    def table_id(self, reference):
        if "/" in reference:
            aid = reference if reference.endswith(".csv") else reference + ".csv"
            if asset_kind(aid) != "table":
                raise ValueError("invalid_table_ref")
            return aid
        tid = identifier(reference)
        matches = [
            aid
            for aid in (f"base/tables/{tid}.csv", f"research/tables/{tid}.csv")
            if any(path.is_file() for path in self.paths(aid))
        ]
        if len(matches) > 1:
            raise ValueError("ambiguous_table_ref")
        if not matches:
            raise WorkspaceError("table_not_found", 404)
        return matches[0]

    def library_file(self, sid, cache_dir):
        source = self.get(f"base/sources/{identifier(sid)}.json").content
        root = Cache(cache_dir).library
        sha, stored = source.get("library_sha256"), source.get("library_path")
        if sha is not None and (not isinstance(sha, str) or not SHA256_HEX_RE.fullmatch(sha)):
            raise ValueError("invalid_library_sha256")
        if stored:
            if not isinstance(stored, str):
                raise ValueError("invalid_library_path")
            relative = PurePosixPath(stored.replace("\\", "/"))
            if relative.is_absolute() or ".." in relative.parts or ":" in str(relative):
                raise ValueError("invalid_library_path")
            if relative.parts and relative.parts[0] == "library":
                relative = PurePosixPath(*relative.parts[1:])
            target = inside(root, relative)
            if sha and (target.stem != sha or target.parent.name != sha[:2]):
                raise ValueError("library_path_sha_mismatch")
        elif sha:
            target = next(
                (path for path in sorted(inside(root, sha[:2]).glob(f"{sha}.*")) if path.is_file()), None
            )
        else:
            target = None
        if target is None or not target.is_file():
            raise WorkspaceError("library_file_not_found", 404)
        target = inside(root, target.relative_to(root))
        if sha is None:
            with target.open("rb") as stream:
                sha = hashlib.file_digest(stream, "sha256").hexdigest()
        return target, sha


class Workspace:
    def __init__(self, root=None):
        self.root = Path(root or os.getenv("RESEARCH_WORKSPACE_DIR") or DEFAULT_WORKSPACE).resolve()
        self.projects_root = inside(self.root, "projects")

    def list(self):
        projects = []
        for path in sorted(self.projects_root.glob("*/project.json")):
            try:
                project = Project(inside(self.projects_root, path.parent.name))
                projects.append(project.get("project.json").content)
            except (ValueError, WorkspaceError) as exc:
                projects.append({"slug": path.parent.name, "diagnostics": [{"code": str(exc)}]})
        return projects

    def project(self, pid):
        pid = identifier(pid)
        direct = inside(self.projects_root, pid)
        if inside(direct, "project.json").is_file():
            return Project(direct)
        matches = [
            item["slug"] for item in self.list() if item.get("project_id") == pid and item.get("slug")
        ]
        if len(matches) > 1:
            raise WorkspaceError("ambiguous_project_id", 409)
        if matches:
            return Project(inside(self.projects_root, identifier(matches[0])))
        raise WorkspaceError("project_not_found", 404)

    def init(self, fields):
        slug = identifier(fields["slug"])
        pid = identifier(fields.get("project_id") or str(uuid4()))
        stamp = now()
        content = {
            "schema_version": "studio-project/1",
            "project_id": pid,
            "slug": slug,
            "title": fields.get("title") or slug,
            "summary": fields.get("summary") or "",
            "primary_entities": fields.get("primary_entities") or [],
            "tags": fields.get("tags") or [],
            "created_at": stamp,
            "updated_at": stamp,
        }
        if fields.get("stance") is not None:
            content["stance"] = fields["stance"]
        project = Project(inside(self.projects_root, slug))
        # Serialize the namespace check across new projects, then take the project write lock.
        with write_lock(inside(self.projects_root, ".studio.lock")):
            if any(
                str(p.get("project_id", "")).casefold() == pid.casefold()
                or str(p.get("slug", "")).casefold() == slug.casefold()
                or str(p.get("project_id", "")).casefold() == slug.casefold()
                or str(p.get("slug", "")).casefold() == pid.casefold()
                for p in self.list()
            ):
                raise WorkspaceError("project_already_exists", 409)
            return project.put("project.json", content, create_only=True)
