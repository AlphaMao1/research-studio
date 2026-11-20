"""Live human focus and a portable Markdown handoff."""

import re

from research_data.storage import atomic_json, now, write_lock

from .contracts import FocusSet
from .ledger import list_annotations, list_beliefs
from .threads import get_thread, list_threads
from .views import Resolver, _source_ref, rs_target
from .workspace import WorkspaceError, json_bytes, read_bytes, read_json, runtime_path


def _focus_path(project, cache_dir):
    return runtime_path(project, cache_dir, f"focus/{project.slug}.json")


def _raw_focus(path):
    raw = read_bytes(path)
    defaults = FocusSet().model_dump()
    if raw is None:
        return {**defaults, "focus_seq": 0, "updated_at": None}
    saved = read_json(raw)
    return {**defaults, **saved}


def _source_index(project):
    sources = []
    for aid in project.ids("base/sources/*.json"):
        try:
            asset = project.get(aid)
        except WorkspaceError as exc:
            if exc.status != 404:
                raise
            continue
        source = asset.content
        anchors = source.get("anchors")
        sources.append(
            {
                "source_id": aid.rsplit("/", 1)[-1].removesuffix(".json"),
                "aid": aid,
                "etag": asset.etag,
                **{
                    key: source.get(key)
                    for key in ("title", "type", "url", "library_sha256", "published_at")
                },
                "anchor_ids": [
                    anchor["anchor_id"]
                    for anchor in (anchors if isinstance(anchors, list) else [])
                    if isinstance(anchor, dict) and isinstance(anchor.get("anchor_id"), str)
                ],
            }
        )
    return sources


def _aggregate(project, raw):
    beliefs = [belief for belief in list_beliefs(project) if not belief["is_revised"]]
    threads = [
        {
            key: thread[key]
            for key in (
                "round_id",
                "title",
                "question",
                "relation_kind",
                "parent_uris",
                "status",
                "owner_agent",
                "counts",
                "proposal_etag",
                "updated_at",
            )
        }
        for thread in list_threads(project)
        if thread["status"] in {"open", "ready_for_review"}
    ]
    return {
        **raw,
        "active_annotations": list_annotations(project, status="active"),
        "active_beliefs": beliefs,
        "source_index": _source_index(project),
        "active_threads": threads,
    }


def get_focus(project, cache_dir):
    return _aggregate(project, _raw_focus(_focus_path(project, cache_dir)))


def _save_focus(project, cache_dir, fields):
    path = _focus_path(project, cache_dir)
    lock = runtime_path(project, cache_dir, f"focus/{project.slug}.lock")
    with write_lock(lock):
        raw = _raw_focus(path)
        saved = {**raw, **fields, "focus_seq": raw["focus_seq"] + 1, "updated_at": now()}
        atomic_json(path, saved)
    return _aggregate(project, saved)


def set_focus(project, cache_dir, fields):
    spec = FocusSet.model_validate(fields)
    return _save_focus(project, cache_dir, spec.model_dump(exclude_unset=True))


def clear_focus(project, cache_dir):
    return _save_focus(project, cache_dir, FocusSet().model_dump())


def _fenced(language, text):
    tick = chr(96)
    width = max((len(match[0]) for match in re.finditer(f"{tick}+", text)), default=0) + 1
    fence = tick * max(3, width)
    content = text if text.endswith("\n") else text + "\n"
    return f"{fence}{language}\n{content}{fence}"


def _json_block(value):
    return _fenced("json", json_bytes(value).decode("utf-8"))


def _annotation_text(annotation):
    parts = [annotation.get("body")]
    if quote := annotation.get("quote"):
        parts.append("\n".join(f"> {line}" for line in quote.splitlines()))
    if target := annotation.get("target_uri"):
        parts.append(target)
    return "\n\n".join(filter(None, parts))


def _belief_text(belief):
    parts = [belief.get("statement")]
    for label, key in (("依据", "reasoning"), ("证伪条件", "falsifier"), ("修正说明", "revision_note")):
        if value := belief.get(key):
            parts.append(f"**{label}** {value}")
    parts.append(f"证据状态 {belief.get('evidence_status', 'unverified')}")
    if previous := belief.get("supersedes"):
        parts.append(f"前序判断 {previous}")
    parts.extend(belief.get("linked_targets", []))
    if counter := belief.get("counter_evidence"):
        parts.append(_json_block(counter))
    return "\n\n".join(filter(None, parts))


def _thread_text(thread):
    counts = thread["counts"]
    status = (
        f"状态 {thread['status']} · 待审 {counts['pending']} · 采纳 {counts['accepted']} · "
        f"拒绝 {counts['rejected']} · 反驳 {counts['rebutted']}"
    )
    parts = [thread["question"], status, *thread["parent_uris"]]
    return "\n\n".join(filter(None, parts))


def _source_text(source):
    parts = [source["source_id"]]
    if source["published_at"]:
        parts.append(f"发布日期 {source['published_at']}")
    if source["anchor_ids"]:
        parts.append(f"锚点 {', '.join(source['anchor_ids'])}")
    if source["library_sha256"]:
        parts.append(f"原件 SHA-256 {source['library_sha256']}")
    if source["url"]:
        parts.append(str(source["url"]))
    return "\n\n".join(parts)


def _pinned_text(project, resolver, uri):
    try:
        kind, aid, fragment = rs_target(uri, project.slug)
        asset, selection = resolver.rs_asset(kind, aid, fragment)
    except (ValueError, WorkspaceError, OSError) as exc:
        return f"无法读取此定位（{exc.code if isinstance(exc, WorkspaceError) else type(exc).__name__}）"
    if kind == "source" and selection is not None:
        source = {
            key: asset.content[key] for key in ("title", "url", "library_sha256") if key in asset.content
        }
        return _json_block({**source, "anchor": selection})
    if selection is not None:
        return _json_block(selection)
    if kind == "thread":
        thread = get_thread(project, asset.content["round_id"])
        notes = thread.pop("notes")
        return _json_block(thread) + (f"\n\n{_fenced('markdown', notes)}" if notes else "")
    if isinstance(asset.content, str):
        return _fenced("markdown", asset.content)
    if kind == "table":
        return f"{_fenced('csv', asset.content['csv'] or '')}\n\n{_json_block(asset.content['metadata'])}"
    return _json_block(asset.content)


def _pinned_refs(project, focus):
    if focus["active_target"]:
        yield {"uri": focus["active_target"]}
    for ref in focus["pinned_refs"]:
        yield {"uri": ref} if isinstance(ref, str) else ref
    for belief in focus["active_beliefs"]:
        for ref in belief.get("source_refs", []):
            source, anchor = _source_ref(ref)
            if source:
                target = f"rs://{project.slug}/source/{source}"
                yield {"uri": target + (f"#anchor={anchor}" if anchor else "")}


def build_handoff_pack(project, cache_dir):
    focus = get_focus(project, cache_dir)
    manifest = project.get("project.json").content
    parts = [f"# {manifest.get('title') or project.slug} · 研究交接", f"项目 {project.slug}"]
    if manifest.get("summary"):
        parts.append(manifest["summary"])
    if stance := manifest.get("stance"):
        parts += ["## 当前立场", stance if isinstance(stance, str) else _json_block(stance)]
    parts.append("## 实时焦点")
    if focus["active_surface"]:
        parts.append(f"当前界面 {focus['active_surface']}")
    if focus["user_note"]:
        parts.append(focus["user_note"])
    resolver = Resolver(project)
    seen = set()
    for ref in _pinned_refs(project, focus):
        uri, label, quote = ref.get("uri"), ref.get("label"), ref.get("quote")
        if label or quote:
            parts.append("\n\n".join(str(value) for value in (label, quote) if value))
        if isinstance(uri, str) and uri not in seen:
            seen.add(uri)
            parts += [f"### {uri}", _pinned_text(project, resolver, uri)]
    for title, key, id_key, render in (
        ("活跃批注", "active_annotations", "annotation_id", _annotation_text),
        ("活跃判断", "active_beliefs", "belief_id", _belief_text),
        ("探索回合", "active_threads", "round_id", _thread_text),
        ("已有来源", "source_index", "source_id", _source_text),
    ):
        parts.append(f"## {title}")
        for value in focus[key]:
            label = value.get("title") or value.get("target_label") or value[id_key]
            parts += [f"### {label}", render(value)]
        if not focus[key]:
            parts.append("暂无记录。")
    return "\n\n".join(filter(None, parts)) + "\n"
