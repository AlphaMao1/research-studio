"""Exploration drafts, human review batches and their reversible file changes."""

import os
from base64 import b64decode, b64encode
from pathlib import PurePosixPath
from uuid import uuid4

from pydantic import TypeAdapter
from research_data.storage import atomic_bytes, now, write_lock

from .contracts import EvidenceStatus, ProposalSubmit, ReviewRequest, SourceRefs, ThreadOpen
from .ledger import (
    BELIEF_GLOB,
    annotation_aid,
    belief_aid,
    belief_revision,
    belief_successors,
    new_annotation,
    new_belief,
)
from .modeling import normalize_model_candidate
from .workspace import (
    WorkspaceError,
    asset_for_file,
    asset_kind,
    digest,
    identifier,
    json_bytes,
    read_bytes,
    read_json,
    runtime_path,
)

THREAD_GLOB = "threads/*/thread.json"
DECISIONS = {"accept": "accepted", "reject": "rejected", "rebut": "rebutted"}
DECISION_FIELDS = {"decision_at": None, "rebuttal_annotation_id": None, "applied_promote_id": None}
MISSING_ETAG = object()
SOURCE_REFS = TypeAdapter(SourceRefs)
EVIDENCE_STATUS = TypeAdapter(EvidenceStatus)


def _aid(round_id, filename="thread.json"):
    return f"threads/{identifier(round_id)}/{filename}"


def _optional_asset(project, aid):
    parts = project._read_raw_unlocked(aid)
    return project._asset(aid, parts) if parts[0] is not None else None


def _counts(items):
    counts = dict.fromkeys(("pending", *DECISIONS.values()), 0)
    for item in items:
        counts[item["status"]] += 1
    return counts


def _status(counts):
    if counts["pending"]:
        return "ready_for_review"
    return "reviewed" if any(counts.values()) else "open"


def _view(project, thread, *, detail=False):
    rid = thread["round_id"]
    proposal = _optional_asset(project, _aid(rid, "proposal.json"))
    items = proposal.content.get("items", []) if proposal else []
    result = {**thread, "counts": _counts(items), "proposal_etag": proposal.etag if proposal else None}
    if detail:
        notes = _optional_asset(project, _aid(rid, "notes.md"))
        result.update(
            notes=notes.content if notes else None,
            notes_etag=notes.etag if notes else None,
            proposal=proposal.content if proposal else None,
        )
    return result


def _thread_assets(project):
    for aid in project.ids(THREAD_GLOB):
        if asset := _optional_asset(project, aid):
            yield asset


def list_threads(project):
    return [_view(project, asset.content) for asset in _thread_assets(project)]


def get_thread(project, round_id):
    return _view(project, project._get_unlocked(_aid(round_id)).content, detail=True)


def open_thread(project, fields):
    spec = ThreadOpen.model_validate(fields)
    rid = spec.round_id if spec.round_id is not None else f"round_{uuid4().hex}"
    stamp = now()
    thread = {
        **spec.model_dump(),
        "round_id": rid,
        "status": "open",
        "promote_history": [],
        "last_promote_id": None,
        "created_at": stamp,
        "updated_at": stamp,
    }
    with write_lock(project.lock):
        project._put_unlocked(_aid(rid), thread, create_only=True)
        return _view(project, thread, detail=True)


def _editable(thread):
    if thread["status"] == "archived":
        raise WorkspaceError("thread_archived", 409)


def _same_etag(expected, current):
    return expected == current or (current is not None and expected == f'"{current}"')


def _draft_etag(project, aid, parts, expected):
    if expected is MISSING_ETAG:
        raise WorkspaceError("expected_etag_required", 428)
    if not _same_etag(expected, project._etag(parts)):
        raise project._conflict(aid, parts, aid=aid)


def save_notes(project, round_id, markdown, expected_etag=MISSING_ETAG):
    aid = _aid(round_id, "notes.md")
    with write_lock(project.lock):
        _editable(project._get_unlocked(_aid(round_id)).content)
        _draft_etag(project, aid, project._read_raw_unlocked(aid), expected_etag)
        return project._put_unlocked(aid, markdown)


def _submitted_items(previous, proposed):
    decided = {item["item_id"]: item for item in previous if item["status"] != "pending"}
    seen, pending = set(), []
    for spec in proposed:
        item_id = identifier(spec.item_id)
        if item_id in seen:
            raise ValueError("duplicate_proposal_item_id")
        seen.add(item_id)
        if item_id in decided:
            if any(decided[item_id].get(k) != v for k, v in spec.model_dump(exclude_unset=True).items()):
                raise WorkspaceError("proposal_item_frozen", 409, item_id=item_id)
        else:
            if spec.status != "pending" or any(getattr(spec, key) is not None for key in DECISION_FIELDS):
                raise WorkspaceError("proposal_item_must_be_pending", 409, item_id=item_id)
            pending.append(spec.model_dump())
    return [*decided.values(), *pending]


def submit_proposal(project, round_id, fields, expected_etag=MISSING_ETAG):
    spec = ProposalSubmit.model_validate(fields)
    expected = spec.model_dump(exclude_unset=True).get("expected_etag", MISSING_ETAG)
    if expected_etag is not MISSING_ETAG:
        expected = expected_etag
    for target in spec.base_etags:
        asset_kind(target)
    thread_aid, aid = _aid(round_id), _aid(round_id, "proposal.json")
    with write_lock(project.lock):
        thread = project._get_unlocked(thread_aid).content
        _editable(thread)
        batch = _Batch(project)
        parts = batch.parts(aid)
        _draft_etag(project, aid, parts, expected)
        previous = read_json(parts[0]).get("items", []) if parts[0] is not None else []
        items = _submitted_items(previous, spec.items)
        batch.put(
            aid,
            {
                "round_id": thread["round_id"],
                "summary": spec.summary,
                "base_etags": spec.base_etags,
                "items": items,
            },
        )
        updated = {**thread, "status": _status(_counts(items)), "updated_at": now()}
        batch.put(thread_aid, updated)
        _apply_files(project, batch.changes(), "proposal_write_failed")
        return _view(project, updated, detail=True)


def archive_thread(project, round_id):
    aid = _aid(round_id)
    with write_lock(project.lock):
        thread = project._get_unlocked(aid).content
        if thread["status"] != "archived":
            thread = {**thread, "status": "archived", "updated_at": now()}
            project._put_unlocked(aid, thread)
        return _view(project, thread, detail=True)


class _Batch:
    """An in-memory view of the original disk and the final bytes for each path."""

    def __init__(self, project, *, base_etags=None, force=False):
        self.project = project
        self.base_etags = base_etags or {}
        self.force = force
        self.before = {}
        self.after = {}

    def parts(self, aid, *, original=False):
        parts = []
        for path in self.project.paths(aid):
            if path not in self.before:
                self.before[path] = read_bytes(path)
            parts.append(self.before[path] if original else self.after.get(path, self.before[path]))
        return tuple(parts)

    def get(self, aid):
        return self.project._asset(aid, self.parts(aid)).content

    def stage(self, aid, parts):
        self.parts(aid)
        self.after.update(zip(self.project._write_paths(aid), parts, strict=True))

    def put(self, aid, content, *, create_only=False):
        if create_only and self.project._etag(self.parts(aid)) is not None:
            raise WorkspaceError("asset_already_exists", 409, aid=aid)
        self.stage(aid, self.project._encode(asset_kind(aid), content))

    def check_base(self, aid):
        if self.force:
            return
        original = self.parts(aid, original=True)
        current = self.project._etag(original)
        if aid not in self.base_etags:
            if current is not None:
                raise self.project._conflict(aid, original, "base_etag_required", aid=aid)
        elif self.base_etags[aid] != current:
            raise self.project._conflict(aid, original, "base_etag_mismatch", aid=aid)

    def successors(self):
        aids = set(self.project.ids(BELIEF_GLOB))
        aids.update(
            path.relative_to(self.project.root).as_posix()
            for path in self.after
            if path.parent == self.project.root / "ledger" / "beliefs"
        )
        return belief_successors(self.get(aid) for aid in sorted(aids))

    def changes(self):
        return {
            path: (self.before[path], after)
            for path, after in self.after.items()
            if self.before[path] != after
        }


def _file_etag(content):
    return digest(content) if content is not None else None


def _write_file(path, content):
    if content is None:
        path.unlink(missing_ok=True)
    else:
        atomic_bytes(path, content)


def _apply_files(project, changes, error_code, *, finish=None):
    written = []
    try:
        for path, (before, after) in changes.items():
            _write_file(path, after)
            written.append((path, before, _file_etag(after)))
        if finish is not None:
            finish()
    except OSError as exc:
        unrestored = []
        for path, before, expected in reversed(written):
            try:
                if _file_etag(read_bytes(path)) != expected:
                    unrestored.append(path.relative_to(project.root).as_posix())
                else:
                    _write_file(path, before)
            except OSError:
                unrestored.append(path.relative_to(project.root).as_posix())
        raise WorkspaceError(error_code, 500, unrestored_paths=unrestored) from exc


def _merged_anchors(previous, incoming, force):
    if not isinstance(incoming, list) or not isinstance(previous, list):
        raise ValueError("invalid_source_anchors")  # noqa: TRY004
    merged = {}
    for anchor in previous:
        anchor_id = identifier(anchor.get("anchor_id") if isinstance(anchor, dict) else None)
        if anchor_id in merged:
            raise ValueError("duplicate_anchor")
        merged[anchor_id] = anchor
    for anchor in incoming:
        anchor_id = identifier(anchor.get("anchor_id") if isinstance(anchor, dict) else None)
        old = merged.get(anchor_id)
        if old is None:
            merged[anchor_id] = anchor
        elif force:
            merged[anchor_id] = {**old, **anchor}
        elif any(old.get(k) != v for k, v in anchor.items()):
            raise WorkspaceError("source_anchor_conflict", 409, anchor_id=anchor_id)
    return list(merged.values())


def _add_source(batch, payload):
    sid = identifier(payload.get("source_id"))
    aid = f"base/sources/{sid}.json"
    batch.check_base(aid)
    parts = batch.parts(aid)
    current = read_json(parts[0]) if parts[0] is not None else None
    anchors = payload.get("anchors", [])
    if current is None:
        merged = {**payload, "anchors": _merged_anchors([], anchors, batch.force)}
    else:
        if not batch.force and any(
            key in payload and payload[key] != current.get(key)
            for key in ("url", "library_sha256", "library_path")
        ):
            raise WorkspaceError("source_identity_conflict", 409, aid=aid)
        merged = {
            **current,
            **({k: v for k, v in payload.items() if k != "anchors"} if batch.force else {}),
        }
        if "anchors" in payload:
            merged_anchors = _merged_anchors(current.get("anchors") or [], anchors, batch.force)
            if anchors:
                merged["anchors"] = merged_anchors
    if merged != current:
        batch.put(aid, merged)


def _upsert_document(batch, payload):
    aid = f"research/{identifier(payload.get('doc_slug'))}.md"
    batch.check_base(aid)
    mode = payload.get("mode", "replace")
    markdown = batch.project._encode("document", payload.get("markdown"))[0]
    if mode == "append":
        markdown = (batch.parts(aid)[0] or b"") + markdown
        markdown.decode("utf-8-sig")
    elif mode != "replace":
        raise ValueError("invalid_document_mode")
    batch.stage(aid, (markdown,))


def _with_evidence(belief, refs, status, stamp):
    source_refs = []
    for ref in [*belief.get("source_refs", []), *refs]:
        if ref not in source_refs:
            source_refs.append(ref)
    return {**belief, "source_refs": source_refs, "evidence_status": status, "updated_at": stamp}


def _review_belief(batch, item, decision, rid, stamp):
    payload, override = item["payload"], decision.human_override
    bid = identifier(payload.get("belief_id"))
    aid = belief_aid(bid)
    batch.check_base(aid)
    if item["op"] == "propose_belief":
        fields = {
            **payload,
            **{
                k: override[k]
                for k in ("title", "statement", "kind", "reasoning", "falsifier")
                if k in override
            },
            "origin_thread_id": rid,
        }
        batch.put(aid, new_belief(bid, fields, stamp), create_only=True)
        return

    belief = batch.get(aid)
    refs = SOURCE_REFS.validate_python(payload.get("source_refs", []))
    if item["op"] == "attach_evidence_to_belief":
        status = EVIDENCE_STATUS.validate_python(
            override.get("evidence_status", payload.get("evidence_status", belief.get("evidence_status")))
        )
        batch.put(aid, _with_evidence(belief, refs, status, stamp))
        return

    contested = _with_evidence(belief, refs, "contested", stamp)
    contested["counter_evidence"] = [
        *belief.get("counter_evidence", []),
        {
            "round_id": rid,
            "item_id": item["item_id"],
            "counter_evidence": payload.get("counter_evidence"),
            "source_refs": refs,
            "suggested_statement": payload.get("suggested_statement"),
        },
    ]
    batch.put(aid, contested)
    if override.get("revise") is True:
        statement = override.get("statement")
        if not isinstance(statement, str) or not statement.strip():
            raise ValueError("human_revision_statement_required")
        new_id = identifier(override.get("new_belief_id"))
        successor_aid = belief_aid(new_id)
        batch.check_base(successor_aid)
        updates = {
            **{
                k: override[k]
                for k in ("title", "kind", "reasoning", "falsifier", "revision_note")
                if k in override
            },
            "statement": statement,
            "origin_thread_id": rid,
        }
        successor = belief_revision(contested, new_id, updates, batch.successors(), stamp)
        batch.put(successor_aid, successor, create_only=True)


def _accept(batch, item, decision, rid, stamp):
    payload = item["payload"]
    match item["op"]:
        case "add_source":
            _add_source(batch, payload)
        case "upsert_document":
            _upsert_document(batch, payload)
        case "upsert_table":
            aid = f"research/tables/{identifier(payload.get('table_id'))}.csv"
            batch.check_base(aid)
            batch.put(aid, payload)
        case "upsert_chart":
            aid = f"research/charts/{identifier(payload.get('chart_id'))}.json"
            batch.check_base(aid)
            batch.put(aid, payload.get("spec"))
        case "propose_model_revision":
            mid = identifier(payload.get("model_id"))
            raw_model = decision.human_override.get("model", payload.get("model"))
            model = normalize_model_candidate(mid, raw_model)
            aid = f"models/{mid}/model.json"
            batch.check_base(aid)
            batch.put(aid, model)
        case "attach_evidence_to_belief" | "challenge_belief" | "propose_belief":
            _review_belief(batch, item, decision, rid, stamp)
        case "address_annotation":
            aid = annotation_aid(payload.get("annotation_id"))
            batch.check_base(aid)
            annotation = batch.get(aid)
            if annotation["status"] == "resolved":
                raise WorkspaceError("annotation_already_resolved", 409, aid=aid)
            summary = payload.get("response_summary")
            if summary is not None and not isinstance(summary, str):
                raise ValueError("invalid_annotation_response_summary")
            batch.put(
                aid,
                {
                    **annotation,
                    "status": "addressed",
                    "addressed_by_thread": rid,
                    "response_summary": summary,
                    "updated_at": stamp,
                },
            )
        case _:
            raise ValueError("invalid_proposal_op")


def _rebut(batch, item, text, rid, stamp):
    if not text or not text.strip():
        raise ValueError("rebuttal_text_required")
    annotation_id = f"ann_{uuid4().hex}"
    uri = f"rs://{batch.project.slug}/thread/{rid}#item={item['item_id']}"
    fields = {
        "target_uri": uri,
        "target_label": item["title"] or item["item_id"],
        "body": text,
        "intent": "challenge",
    }
    annotation = new_annotation(batch.project, annotation_id, fields, stamp)
    batch.put(annotation_aid(annotation_id), annotation, create_only=True)
    return annotation_id


def _snapshot_path(project, cache_dir, promote_id):
    return runtime_path(project, cache_dir, f"undo/{project.slug}/{identifier(promote_id)}.json")


def _snapshot_before(project, snapshot):
    before = {}
    try:
        files = snapshot["before"]
        required = {_aid(snapshot["round_id"]), _aid(snapshot["round_id"], "proposal.json")}
        if files.keys() != snapshot["post_etags"].keys() or not required <= files.keys():
            raise ValueError("incomplete_snapshot")
        for relative, image in files.items():
            aid = asset_for_file(PurePosixPath(relative))
            path = next(
                p for p in project._write_paths(aid) if p.relative_to(project.root).as_posix() == relative
            )
            before[path] = b64decode(image["data_b64"], validate=True) if image["existed"] else None
    except (KeyError, StopIteration, TypeError, ValueError, AttributeError) as exc:
        raise WorkspaceError("undo_snapshot_unavailable", 409) from exc
    return before


def _load_snapshot(path):
    if (raw := read_bytes(path)) is None:
        return None
    try:
        return read_json(raw)
    except ValueError as exc:
        raise WorkspaceError("undo_snapshot_unavailable", 409) from exc


def _snapshot_bytes(project, changes, result):
    before, post_etags = {}, {}
    for path, (original, after) in changes.items():
        relative = path.relative_to(project.root).as_posix()
        before[relative] = {"existed": original is not None}
        if original is not None:
            before[relative]["data_b64"] = b64encode(original).decode("ascii")
        post_etags[relative] = _file_etag(after)
    return json_bytes(
        {
            "round_id": result["round_id"],
            "promote_id": result["promote_id"],
            "before": before,
            "post_etags": post_etags,
            "result": result,
            "undone": False,
        }
    )


def _history_entry(thread, promote_id):
    return next(
        (
            entry
            for entry in thread["promote_history"]
            if entry["promote_id"] == promote_id and not entry["undone"]
        ),
        None,
    )


def _selected_items(items, decisions):
    lookup = {item["item_id"]: item for item in items}
    selected = {}
    for decision in decisions:
        item = lookup.get(decision.item_id)
        if item is None or item["status"] != "pending":
            raise WorkspaceError("proposal_item_not_pending", 409, item_id=decision.item_id)
        if decision.item_id in selected:
            raise ValueError("duplicate_review_decision")
        selected[decision.item_id] = decision
    return selected


def _unique_model_revisions(items, selected):
    seen = set()
    for item in items:
        decision = selected.get(item["item_id"])
        if decision is not None and decision.action == "accept" and item["op"] == "propose_model_revision":
            mid = identifier(item["payload"].get("model_id"))
            key = os.path.normcase(mid)
            if key in seen:
                raise WorkspaceError("duplicate_model_revision_in_batch", 409, model_id=mid)
            seen.add(key)


def review_thread(project, cache_dir, round_id, fields):
    spec = ReviewRequest.model_validate(fields)
    promote_id = identifier(spec.promote_id)
    with write_lock(project.lock):
        thread = project._get_unlocked(_aid(round_id)).content
        rid = thread["round_id"]
        thread_aid, proposal_aid = _aid(rid), _aid(rid, "proposal.json")
        if previous := _history_entry(thread, promote_id):
            return previous["result"]
        snapshot_path = _snapshot_path(project, cache_dir, promote_id)
        snapshot = _load_snapshot(snapshot_path)
        if snapshot is not None:
            if snapshot.get("round_id") != rid or snapshot.get("promote_id") != promote_id:
                raise WorkspaceError("promote_id_already_used", 409)
            if snapshot.get("undone"):
                return snapshot["result"]

        batch = _Batch(project, force=spec.force)
        parts = batch.parts(proposal_aid)
        if not _same_etag(spec.proposal_etag, project._etag(parts)):
            raise project._conflict(proposal_aid, parts, "proposal_etag_mismatch", aid=proposal_aid)
        _editable(thread)
        proposal = read_json(parts[0])
        items = proposal["items"]
        selected = _selected_items(items, spec.decisions)
        _unique_model_revisions(items, selected)
        if snapshot is not None:
            unrestored = [
                path.relative_to(project.root).as_posix()
                for path, original in _snapshot_before(project, snapshot).items()
                if read_bytes(path) != original
            ]
            if unrestored:
                raise WorkspaceError("review_snapshot_pending", 409, unrestored_paths=unrestored)
        elif any(_history_entry(asset.content, promote_id) for asset in _thread_assets(project)):
            raise WorkspaceError("promote_id_already_used", 409)

        batch.base_etags = proposal["base_etags"]
        stamp = now()
        for item in items:
            if (decision := selected.get(item["item_id"])) is None:
                continue
            annotation_id = None
            if decision.action == "accept":
                _accept(batch, item, decision, rid, stamp)
            elif decision.action == "rebut":
                annotation_id = _rebut(batch, item, decision.rebuttal_text, rid, stamp)
            item.update(
                status=DECISIONS[decision.action],
                decision_at=stamp,
                rebuttal_annotation_id=annotation_id,
                applied_promote_id=promote_id,
            )

        counts = _counts(items)
        status = _status(counts)
        batch.put(proposal_aid, proposal)
        result = {
            "round_id": rid,
            "promote_id": promote_id,
            "timestamp": stamp,
            "item_ids": [item["item_id"] for item in items if item["item_id"] in selected],
            "status": status,
            "counts": counts,
            "proposal_etag": project._etag(batch.parts(proposal_aid)),
        }
        history = {key: result[key] for key in ("promote_id", "timestamp", "item_ids")}
        history.update(undone=False, result=result)
        thread.update(
            status=status,
            updated_at=stamp,
            last_promote_id=promote_id,
            promote_history=[*thread["promote_history"], history],
        )
        batch.put(thread_aid, thread)
        changes = batch.changes()
        try:
            atomic_bytes(snapshot_path, _snapshot_bytes(project, changes, result))
        except OSError as exc:
            raise WorkspaceError("undo_snapshot_write_failed", 500, unrestored_paths=[]) from exc
        _apply_files(project, changes, "review_write_failed")
        return result


def undo_thread(project, cache_dir, round_id, promote_id):
    promote_id = identifier(promote_id)
    thread_aid = _aid(round_id)
    with write_lock(project.lock):
        thread = project._get_unlocked(thread_aid).content
        rid = thread["round_id"]
        if promote_id != thread["last_promote_id"]:
            raise WorkspaceError("undo_not_last_promote", 409)
        path = _snapshot_path(project, cache_dir, promote_id)
        snapshot = _load_snapshot(path)
        if (
            snapshot is None
            or snapshot.get("round_id") != rid
            or snapshot.get("promote_id") != promote_id
            or snapshot.get("undone")
        ):
            raise WorkspaceError("undo_snapshot_unavailable", 409)
        changes, drifted = {}, []
        for target, before in _snapshot_before(project, snapshot).items():
            relative = target.relative_to(project.root).as_posix()
            after = read_bytes(target)
            if _file_etag(after) != snapshot["post_etags"][relative]:
                drifted.append(relative)
            changes[target] = after, before
        if drifted:
            raise WorkspaceError("undo_post_etag_mismatch", 412, drifted_paths=drifted)
        snapshot["undone"] = True
        marked = json_bytes(snapshot)
        _apply_files(project, changes, "undo_write_failed", finish=lambda: atomic_bytes(path, marked))
        return {
            "round_id": rid,
            "promote_id": promote_id,
            "undone": True,
            "thread": get_thread(project, rid),
        }
