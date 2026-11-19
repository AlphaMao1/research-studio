"""Resolve Markdown embeds without rewriting the research document."""

import json
import re
from collections import defaultdict

from .contracts import RunRequest, TableQuery
from .modeling import Model
from .tables import open_table, query_rows
from .workspace import WorkspaceError, asset_kind, identifier

DIRECTIVE = re.compile(r"^ {0,3}::(table|chart|model-view)\{(.*)\}[ \t]*$")
ATTR = re.compile(r'\s*([a-z][a-z0-9_-]*)\s*=\s*("(?:[^"\\]|\\.)*")')
CITATION = re.compile(r"(?<!\\)\[@source:([^\s#\]]+)#([^\s\]]+)\]")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")


def attrs(text):
    result = {}
    offset = 0
    while text[offset:].strip():
        match = ATTR.match(text, offset)
        if not match:
            raise ValueError("invalid_view_attributes")
        key, value = match.groups()
        if key in result:
            raise ValueError(f"duplicate_view_attribute:{key}")
        result[key] = json.loads(value)
        offset = match.end()
    if not result.get("ref"):
        raise ValueError("view_reference_required")
    return result


def _source_ref(ref):
    if isinstance(ref, str):
        return ref.removeprefix("@source:").removeprefix("source:").partition("#")[::2]
    if isinstance(ref, dict):
        return ref.get("source_id"), ref.get("anchor_id")
    raise ValueError("invalid_source_reference")


class Resolver:
    def __init__(self, project):
        self.project = project
        self.models = {}
        self.runs = {}

    def source(self, sid, anchor_id=None):
        asset = self.project.get(f"base/sources/{identifier(sid)}.json")
        if not anchor_id:
            return {"source": asset.as_dict()}
        identifier(anchor_id)
        anchors = asset.content.get("anchors")
        matches = [
            item for item in anchors or [] if isinstance(item, dict) and item.get("anchor_id") == anchor_id
        ]
        if len(matches) != 1:
            raise ValueError("anchor_not_found" if not matches else "duplicate_anchor")
        if not valid_position(matches[0]):
            raise ValueError("invalid_anchor_position")
        return {"source": asset.as_dict(), "anchor": matches[0]}

    def chart(self, chart_id):
        chart = self.project.get(f"research/charts/{identifier(chart_id)}.json")
        spec = chart.content
        source = spec.get("source") or spec.get("data_source") or {}
        reference = spec.get("table_ref")
        if isinstance(source, str):
            reference = reference or source
        elif isinstance(source, dict):
            reference = reference or source.get("table_ref") or source.get("table_id")
        payload = {"asset": chart.as_dict()}
        if reference:
            payload["table"] = query_rows(self.project, reference, TableQuery())
        elif not (
            spec.get("series") or spec.get("data") or (isinstance(source, dict) and source.get("series"))
        ):
            raise ValueError("chart_source_missing")
        return payload

    def model_view(self, ref, scenario):
        target, sep, name = ref.partition("#")
        if not sep or not name:
            raise ValueError("model_output_required")
        if target.startswith("snap:"):
            mid, slash, sid = target.removeprefix("snap:").partition("/")
            if not slash:
                raise ValueError("invalid_snapshot_reference")
            aid = f"models/{identifier(mid)}/snapshots/{identifier(sid)}.json"
        elif target.startswith("snap_"):
            # The frozen architecture also documents an unqualified snapshot reference.
            matches = [aid for aid in self.project.ids() if aid.endswith(f"/snapshots/{target}.json")]
            if len(matches) > 1:
                raise ValueError("ambiguous_snapshot_reference")
            if not matches:
                raise ValueError("snapshot_not_found")
            aid = matches[0]
        else:
            aid = None
        if aid:
            asset = self.project.get(aid)
            payload = asset.content
            origin = {"snapshot_id": payload.get("snapshot_id"), "aid": aid, "etag": asset.etag}
        else:
            if target not in self.models:
                self.models[target] = Model(self.project, target)
            model = self.models[target]
            view = next((v for v in model.views if v.get("id") == name), {})
            waterfall = (
                view.get("node_id") if view.get("chart_type", view.get("type")) == "waterfall" else None
            )
            key = (target, scenario, waterfall)
            if key not in self.runs:
                self.runs[key] = model.run(
                    RunRequest(scenario_id=scenario, waterfall=[waterfall] if waterfall else [])
                )
            payload = self.runs[key]
            origin = {"run_id": payload["run_id"]}
        outputs = payload.get("outputs") or {}
        result = {
            **origin,
            "calendar": payload.get("calendar", {}),
            "scenario_id": payload.get("scenario_id"),
            "diagnostics": payload.get("diagnostics", []),
        }
        if name in outputs:
            return {**result, "output": outputs[name], "output_id": name}
        view = next((v for v in payload.get("views", []) if v.get("id") == name), None)
        if view is None:
            raise ValueError("model_view_not_found")
        selection = view.get("outputs") or ([view["node_id"]] if view.get("node_id") else list(outputs))
        if not isinstance(selection, list) or any(not isinstance(item, str) for item in selection):
            raise ValueError("invalid_model_view_outputs")
        if missing := next((item for item in selection if item not in outputs), None):
            raise ValueError(f"view_output_not_found:{missing}")
        return {
            **result,
            "view": view,
            "outputs": {item: outputs[item] for item in selection},
            "waterfall": payload.get("waterfall", {}).get(view.get("node_id")),
            "sensitivity": payload.get("sensitivity"),
        }

    def resolve(self, markdown):
        views, citations, diagnostics = [], [], []
        fence = None
        for number, text in enumerate(markdown.splitlines(), start=1):
            if match := FENCE.match(text):
                marker, tail = match.groups()
                if fence is None:
                    fence = marker
                    continue
                if marker[0] == fence[0] and len(marker) >= len(fence) and not tail.strip():
                    fence = None
                    continue
            if fence or text.startswith(("    ", "\t")):
                continue
            if match := DIRECTIVE.match(text):
                kind, parameters = match.groups()
                view = {"kind": kind, "line": number}
                try:
                    options = attrs(parameters)
                    ref = options["ref"]
                    view.update(ref=ref, attributes=options)
                    if kind == "table":
                        columns = options.get("columns")
                        data = query_rows(
                            self.project,
                            ref,
                            TableQuery(
                                columns=[column.strip() for column in columns.split(",")]
                                if columns
                                else None
                            ),
                        )
                    elif kind == "chart":
                        data = self.chart(ref)
                    else:
                        data = self.model_view(ref, options.get("scenario", "base"))
                    view["data"] = data
                    diagnostics.extend(
                        {**item, "line": number, "ref": ref} for item in data.get("diagnostics", [])
                    )
                except (ValueError, WorkspaceError, TypeError) as exc:
                    diagnostics.append({"code": str(exc), "line": number, "ref": view.get("ref")})
                views.append(view)
                continue
            if text.lstrip().startswith(("::table{", "::chart{", "::model-view{")):
                diagnostics.append({"code": "invalid_view_directive", "line": number})
            prose = re.sub(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)", "", text)
            for citation in CITATION.finditer(prose):
                sid, anchor_id = citation.groups()
                item = {"source_id": sid, "anchor_id": anchor_id, "line": number}
                try:
                    item.update(self.source(sid, anchor_id))
                except (ValueError, WorkspaceError, TypeError) as exc:
                    diagnostics.append({"code": str(exc), **item})
                citations.append(item)
        return {"views": views, "citations": citations, "diagnostics": diagnostics}


def resolve(project, request):
    if request.markdown is not None:
        markdown = request.markdown
    elif request.doc_slug is not None:
        markdown = project.get(f"research/{identifier(request.doc_slug)}.md").content
    else:
        raise ValueError("markdown_or_doc_slug_required")
    return Resolver(project).resolve(markdown)


def valid_position(anchor):
    page = anchor.get("pdf_page")
    if page is not None:
        pages = list(page.values()) if isinstance(page, dict) else [page]
        if not pages or any(type(p) is not int or p < 1 for p in pages):
            return False
    span = anchor.get("time_range_ms")
    if span is not None:
        if isinstance(span, dict):
            span = [span.get("start_ms"), span.get("end_ms")]
        if (
            not isinstance(span, list)
            or len(span) != 2
            or any(type(n) is not int for n in span)
            or span[0] < 0
            or span[0] >= span[1]
        ):
            return False
    return True


def source_diagnostics(source):
    anchors = source.get("anchors") or []
    if not isinstance(anchors, list):
        return [{"code": "invalid_source_anchors"}]
    seen = set()
    issues = []
    for item in anchors:
        aid = item.get("anchor_id") if isinstance(item, dict) else None
        try:
            identifier(aid)
            if aid in seen:
                raise ValueError("duplicate_anchor")
            seen.add(aid)
            if not valid_position(item):
                raise ValueError("invalid_anchor_position")
        except ValueError as exc:
            issues.append({"code": str(exc), "anchor_id": aid})
    return issues


def add_source(project, request):
    sid = identifier(request.source_id)
    payload = request.model_dump(mode="json", exclude={"expected_etag"})
    return project.put(f"base/sources/{sid}.json", payload, request.expected_etag)


def _asset_title(kind: str, content) -> str | None:
    if kind == "document" and isinstance(content, str):
        for line in content.splitlines():
            stripped = line.strip()
            if stripped.startswith("# "):
                return stripped[2:].strip() or None
        return None
    if not isinstance(content, dict):
        return None
    if kind == "table":
        meta = content.get("metadata")
        if isinstance(meta, dict) and isinstance(meta.get("title"), str):
            return meta["title"].strip() or None
        return None
    title = content.get("title")
    if isinstance(title, str) and title.strip():
        return title.strip()
    narrative = content.get("narrative")
    if isinstance(narrative, dict) and isinstance(narrative.get("title"), str):
        return narrative["title"].strip() or None
    return None


def show_project(project, *, check=False):
    assets = defaultdict(list)
    diagnostics = []
    resolver = Resolver(project)
    for aid in project.ids():
        kind = asset_kind(aid)
        layer = aid.split("/", 1)[0] if "/" in aid else "project"
        item = {"aid": aid, "kind": kind}
        assets[layer].append(item)
        try:
            asset = project.get(aid)
            item["etag"] = asset.etag
            title = _asset_title(kind, asset.content)
            if title:
                item["title"] = title
            if not check:
                continue
            content = asset.content
            if kind == "source":
                issues = source_diagnostics(content)
            elif kind == "table":
                issues = open_table(asset).diagnostics
                for ref in (content.get("metadata") or {}).get("source_refs", []) or []:
                    try:
                        resolver.source(*_source_ref(ref))
                    except (ValueError, WorkspaceError, TypeError) as exc:
                        issues.append({"code": str(exc), "ref": ref})
            elif kind == "document":
                issues = resolver.resolve(content)["diagnostics"]
            elif kind == "chart":
                resolver.chart(aid.rsplit("/", 1)[1].removesuffix(".json"))
                issues = []
            elif kind == "model":
                mid = aid.split("/")[1]
                if mid not in resolver.models:
                    resolver.models[mid] = Model(project, mid)
                model = resolver.models[mid]
                if (mid, "base", None) not in resolver.runs:
                    resolver.runs[mid, "base", None] = model.run(RunRequest())
                issues = resolver.runs[mid, "base", None]["diagnostics"]
            else:
                issues = []
            diagnostics.extend({"aid": aid, **issue} for issue in issues)
        except (ValueError, WorkspaceError, TypeError) as exc:
            diagnostics.append({"code": str(exc), "aid": aid})
    return {
        "project": project.get("project.json").content,
        "assets": {key: assets[key] for key in ("project", "base", "research", "models")},
        "diagnostics": diagnostics,
    }
