"""Capture the data for a model preview and describe its structural and output changes."""

from dataclasses import dataclass
from decimal import Decimal, localcontext
from functools import cached_property
from typing import Any

from research_data.contracts import json_data

from .belief_index import BELIEF_GLOB, BeliefIndex
from .model_graph import formula_summary
from .workspace import Asset, WorkspaceError, identifier

SECTIONS = ("inputs", "assumptions", "nodes", "views", "checks")
UNITS = ("unit", "currency", "scale")
RawParts = tuple[bytes | None, ...] | OSError | ValueError


@dataclass
class ModelSnapshot:
    model: Asset | None
    project_id: str
    table_ids: dict[str, str | Exception]
    parts: dict[str, RawParts]
    scenario_aids: list[str]
    belief_aids: list[str]
    data_etags: dict[str, str]

    def table_id(self, reference):
        result = self.table_ids[reference]
        if isinstance(result, Exception):
            raise result
        return result

    def get(self, project, aid):
        parts = self.parts.get(aid, (None,))
        if isinstance(parts, Exception):
            raise parts
        return project._asset(aid, parts)

    @cached_property
    def beliefs(self):
        def raw(aid):
            parts = self.parts[aid]
            return parts[0] if isinstance(parts, tuple) else parts

        return BeliefIndex((aid, raw(aid)) for aid in self.belief_aids)


def _table_references(definition):
    inputs = definition.get("inputs")
    for spec in inputs if isinstance(inputs, list) else []:
        if isinstance(spec, dict):
            reference = spec.get("table_ref", spec.get("table"))
            if isinstance(reference, str):
                yield reference


def capture_model_snapshot(project, mid, candidate):
    """Read through unlocked helpers while the caller owns the project lock."""
    try:
        before = project._get_unlocked(f"models/{mid}/model.json")
    except WorkspaceError as exc:
        if exc.status != 404:
            raise
        before = None
    project_id = project._get_unlocked("project.json").content["project_id"]
    refs = dict.fromkeys(
        (*_table_references(before.content if before else {}), *_table_references(candidate))
    )
    table_ids, table_aids = {}, {}
    for ref in refs:
        try:
            aid = project.table_id(ref)
            table_ids[ref] = aid
            table_aids[aid] = None
        except (ValueError, WorkspaceError, OSError) as exc:
            table_ids[ref] = exc
    scenarios = project.ids(f"models/{mid}/scenarios/*.json")
    beliefs = project.ids(BELIEF_GLOB)
    parts, data_etags = {}, {}
    for aid in sorted({*table_aids, *scenarios, *beliefs}):
        try:
            raw = project._read_raw_unlocked(aid)
            parts[aid] = raw
            if (tag := project._etag(raw)) is not None:
                data_etags[aid] = tag
        except (ValueError, OSError) as exc:
            parts[aid] = exc
    return ModelSnapshot(before, project_id, table_ids, parts, scenarios, beliefs, data_etags)


def pending_model_candidate(project, mid, round_id, item_id):
    root = f"threads/{identifier(round_id)}"
    item_id = identifier(item_id)
    thread = project._get_unlocked(f"{root}/thread.json")
    if thread.content.get("status") == "archived":
        raise WorkspaceError("thread_archived", 409)
    try:
        proposal = project._get_unlocked(f"{root}/proposal.json")
    except WorkspaceError as exc:
        if exc.status != 404:
            raise
        raise WorkspaceError("proposal_item_not_found", 404, item_id=item_id) from exc
    items = proposal.content.get("items", [])
    item = next((entry for entry in items if entry["item_id"] == item_id), None)
    if item is None:
        raise WorkspaceError("proposal_item_not_found", 404, item_id=item_id)
    if item["status"] != "pending":
        raise WorkspaceError("proposal_item_not_pending", 409, item_id=item_id)
    if item["op"] != "propose_model_revision":
        raise WorkspaceError("invalid_proposal_op", 400, item_id=item_id)
    if item["payload"].get("model_id") != mid:
        raise WorkspaceError("model_id_mismatch", 400, model_id=mid)
    related = [
        {"item_id": entry["item_id"], "table_id": entry["payload"].get("table_id"), "title": entry["title"]}
        for entry in items
        if entry["status"] == "pending" and entry["op"] == "upsert_table"
    ]
    return item["payload"].get("model"), proposal.etag, related


def _section(model, section, candidate_diagnostics=None):
    if model is None:
        return {}, []
    if section in ("views", "checks"):
        diagnostics = []
        index = model._indexed(section, diagnostics=diagnostics)
        if candidate_diagnostics is not None:
            candidate_diagnostics.extend(
                item
                for item in diagnostics
                if item["code"] in ("invalid_model_identifier", "duplicate_model_identifier")
            )
    else:
        diagnostics = model.diagnostics
        index = getattr(model, section)
    ignored = [
        item.get("id")
        for item in diagnostics
        if item.get("field") == section
        and item["code"]
        in ("invalid_model_identifier", "duplicate_model_identifier", "invalid_model_entry")
    ]
    return index, ignored


def _entry(model, section, key, spec):
    label = spec.get("label", spec.get("title"))
    result = {"id": key, "label": label if isinstance(label, str) else key}
    kind = model.kinds[key] if section == "nodes" else spec.get("kind")
    if isinstance(kind, str):
        result["kind"] = kind
    return result


def _section_diff(before, after, section, diagnostics):
    left, ignored_left = _section(before, section)
    right, ignored_right = _section(after, section, diagnostics)
    common = left.keys() & right.keys()
    added, removed, modified = [], [], []
    for key, spec in right.items():
        if key not in left:
            entry = _entry(after, section, key, spec)
            summary = formula_summary(spec) if section in ("nodes", "checks") else spec.get("mechanism")
            if not summary:
                summary = spec.get("mechanism")
            if isinstance(summary, str) and summary:
                entry["summary"] = summary
            added.append(entry)
            continue
        old = left[key]
        changes = {
            field: {"before": old.get(field), "after": spec.get(field)}
            for field in sorted(old.keys() | spec.keys())
            if field not in old or field not in spec or old[field] != spec[field]
        }
        if changes:
            modified.append(
                {
                    "id": key,
                    "label": _entry(after, section, key, spec)["label"],
                    "changed_fields": list(changes),
                    "field_diffs": changes,
                }
            )
    removed.extend(_entry(before, section, key, spec) for key, spec in left.items() if key not in right)
    result: dict[str, Any] = {
        "added": added,
        "removed": removed,
        "modified": modified,
        "order_changed": [key for key in left if key in common] != [key for key in right if key in common],
    }
    if ignored_left or ignored_right:
        result["ignored_entries"] = {
            "before": {"count": len(ignored_left), "ids": ignored_left},
            "after": {"count": len(ignored_right), "ids": ignored_right},
        }
    return result


def _graph_delta(before, after):
    old_nodes = dict.fromkeys(node["id"] for node in before.get("nodes", []))
    new_nodes = dict.fromkeys(node["id"] for node in after["nodes"])

    def index(graph):
        return {(edge["source"], edge["target"], edge["kind"]): edge for edge in graph.get("edges", [])}

    old_edges, new_edges = index(before), index(after)
    return {
        "added_nodes": [key for key in new_nodes if key not in old_nodes],
        "removed_nodes": [key for key in old_nodes if key not in new_nodes],
        "added_edges": [edge for key, edge in new_edges.items() if old_edges.get(key) != edge],
        "removed_edges": [edge for key, edge in old_edges.items() if new_edges.get(key) != edge],
    }


def structure_diff(before, after, old_run, new_run):
    old = before.definition if before else {}
    old_calendar, new_calendar = old.get("calendar"), after.definition.get("calendar")
    return {
        "title_changed": old.get("title") != after.definition.get("title"),
        "calendar_changed": old_calendar != new_calendar,
        "before_calendar": old_calendar,
        "after_calendar": new_calendar,
        **{section: _section_diff(before, after, section, new_run["diagnostics"]) for section in SECTIONS},
        "graph_delta": _graph_delta(old_run.get("graph", {}), new_run["graph"]),
    }


def _changes(left, right, *, compatible):
    delta = delta_pct = None
    if compatible and left is not None and right is not None:
        with localcontext() as context:
            context.prec = 38
            old = Decimal(str(left))
            delta = Decimal(str(right)) - old
            delta_pct = delta / abs(old) if old else None
    return {"before": left, "after": right, "delta": json_data(delta), "delta_pct": json_data(delta_pct)}


def _period_deltas(left, right, status):
    deltas = {}
    for period in dict.fromkeys((*left, *right)):
        if period not in left:
            period_status = "added"
        elif period not in right:
            period_status = "removed"
        elif status == "unit_changed":
            period_status = status
        else:
            period_status = "unchanged" if left[period] == right[period] else "changed"
        deltas[period] = {
            "status": period_status,
            **_changes(
                left.get(period), right.get(period), compatible=period_status in {"changed", "unchanged"}
            ),
        }
    return deltas


def output_deltas(before, after):
    def visible(run):
        return {
            key: output
            for key, output in run.get("outputs", {}).items()
            if output["chart_role"] != "hidden"
        }

    left, right = visible(before), visible(after)
    changes = {}
    for key in dict.fromkeys((*left, *right)):
        old, new = left.get(key, {}), right.get(key, {})
        display = new or old
        old_kind, new_kind = old.get("kind"), new.get("kind")
        old_value, new_value = old.get("value"), new.get("value")
        if not old:
            status = "added"
        elif not new:
            status = "removed"
        elif old_kind != new_kind:
            status = "kind_changed"
        elif any(old[field] != new[field] for field in UNITS):
            status = "unit_changed"
        else:
            status = "unchanged" if old_value == new_value else "changed"
        entry = {
            "label": display["label"],
            "before_kind": old_kind,
            "after_kind": new_kind,
            **{field: display[field] for field in UNITS},
            "status": status,
        }
        if "series" in (old_kind, new_kind):
            entry["periods"] = _period_deltas(
                old_value if old_kind == "series" else {},
                new_value if new_kind == "series" else {},
                status,
            )
        if "series" not in (old_kind, new_kind) or "scalar" in (old_kind, new_kind):
            entry.update(
                _changes(
                    old_value if old_kind != "series" else None,
                    new_value if new_kind != "series" else None,
                    compatible=status in {"changed", "unchanged"},
                )
            )
        changes[key] = entry
    return changes


def _assumption_dimensions(spec):
    scale = spec.get("scale")
    return {
        "unit": spec.get("unit"),
        "currency": spec.get("currency"),
        "scale": 1 if scale in (None, "") else scale,
    }


def affected_scenarios(project, snapshot, before, after):
    old = before.assumptions if before else {}
    new = after.assumptions
    impacts = []
    for aid in snapshot.scenario_aids:
        entry = {
            "scenario_id": aid.rsplit("/", 1)[-1].removesuffix(".json"),
            "title": None,
            "removed_assumptions": [],
            "already_dangling_assumptions": [],
            "changed_unit_or_scale_assumptions": [],
            "error": None,
        }
        impacts.append(entry)
        try:
            spec = snapshot.get(project, aid).content
            if isinstance(spec.get("title"), str):
                entry["title"] = spec["title"]
            overrides = spec.get("overrides", {})
            if not isinstance(overrides, dict):
                raise ValueError("invalid_scenario_overrides")  # noqa: TRY004
        except (ValueError, WorkspaceError, OSError, RecursionError) as exc:
            entry["error"] = str(exc)
            continue
        for key in overrides:
            if key not in old:
                entry["already_dangling_assumptions"].append(key)
            elif key not in new:
                entry["removed_assumptions"].append(key)
            else:
                old_unit, new_unit = _assumption_dimensions(old[key]), _assumption_dimensions(new[key])
                if old_unit != new_unit:
                    entry["changed_unit_or_scale_assumptions"].append(
                        {
                            "id": key,
                            **{f"before_{field}": old_unit[field] for field in UNITS},
                            **{f"after_{field}": new_unit[field] for field in UNITS},
                        }
                    )
    return impacts
