"""Period evaluation order and the condensed causal graph."""

from collections import defaultdict, deque
from dataclasses import dataclass
from graphlib import CycleError, TopologicalSorter

from .formulas import CompiledFormula, FormulaError


def _components(graph):
    """Tarjan's algorithm with explicit DFS frames for long dependency chains."""
    indices, low, active = {}, {}, set()
    stack, components = [], []

    def mark(key):
        indices[key] = low[key] = len(indices)
        active.add(key)
        stack.append(key)
        return key, iter(graph[key])

    for root in graph:
        if root in indices:
            continue
        frames = [mark(root)]
        while frames:
            key, neighbors = frames[-1]
            for neighbor in neighbors:
                if neighbor not in indices:
                    frames.append(mark(neighbor))
                    break
                if neighbor in active:
                    low[key] = min(low[key], indices[neighbor])
            else:
                frames.pop()
                if frames:
                    parent = frames[-1][0]
                    low[parent] = min(low[parent], low[key])
                if low[key] == indices[key]:
                    component = {stack.pop()}
                    while key not in component:
                        component.add(stack.pop())
                    active.difference_update(component)
                    components.append(component)
    return components


def _cycle_path(graph, key, component):
    # Find a dependency path that closes back at the named node.
    parents, pending = {key: None}, deque([key])
    while pending:
        current = pending.popleft()
        for dependency in graph[current]:
            if dependency == key:
                path = [key]
                while current is not None:
                    path.append(current)
                    current = parents[current]
                return " -> ".join(reversed(path))
            if dependency in component and dependency not in parents:
                parents[dependency] = current
                pending.append(dependency)


@dataclass(frozen=True)
class PeriodOrder:
    keys: tuple[str, ...]
    errors: dict[str, FormulaError]
    cycle_edges: set[tuple[str, str]]


def period_order(graph):
    try:
        return PeriodOrder(tuple(TopologicalSorter(graph).static_order()), {}, set())
    except CycleError:
        errors, edges = {}, set()
        for component in _components(graph):
            if len(component) == 1:
                key = next(iter(component))
                if key not in graph[key]:
                    continue
            for key in component:
                errors[key] = FormulaError("cycle_detected", _cycle_path(graph, key, component))
                edges.update((dep, key) for dep in graph[key] if dep in component)
        acyclic = {key: () if key in errors else deps for key, deps in graph.items()}
        return PeriodOrder(tuple(TopologicalSorter(acyclic).static_order()), errors, edges)


def _layers(keys, edges):
    forward = {key: [] for key in keys}
    for source, target, _ in edges:
        forward[source].append(target)
    components = _components(forward)
    membership = {key: index for index, group in enumerate(components) for key in group}
    parents = {index: set() for index in range(len(components))}
    for source, target, _ in edges:
        upstream, downstream = membership[source], membership[target]
        if upstream != downstream:
            parents[downstream].add(upstream)
    ranks = {}
    for group in TopologicalSorter(parents).static_order():
        ranks[group] = max((ranks[parent] + 1 for parent in parents[group]), default=0)
    node_ranks = {key: ranks[membership[key]] for key in keys}
    layers = [[] for _ in range(max(node_ranks.values(), default=-1) + 1)]
    for key, rank in node_ranks.items():
        layers[rank].append(key)
    return node_ranks, layers, membership


def _text(spec, field):
    value = spec.get(field)
    return value if isinstance(value, str) else None


def source_refs(spec):
    refs = spec.get("source_refs")
    return [ref for ref in refs if isinstance(ref, (str, dict))] if isinstance(refs, list) else []


def formula_summary(spec):
    if spec.get("kind") == "qualitative":
        return None
    branches = [f"{field}: {spec[field]}" for field in ("actuals", "forecast") if _text(spec, field)]
    if isinstance(overrides := spec.get("period_expressions"), dict):
        branches.extend(
            f"{period}: {value}" for period, value in overrides.items() if isinstance(value, str)
        )
    if expression := _text(spec, "expression"):
        branches.append(expression)
    return " | ".join(branches) or None


def _qualitative_edges(model, specs, diagnostics):
    for key, kind in model.kinds.items():
        if kind != "qualitative":
            continue
        for field in ("depends_on", "affects"):
            if field not in specs[key]:
                continue
            refs = specs[key][field]
            for ref in refs if isinstance(refs, list) else [refs]:
                if (
                    not isinstance(refs, list)
                    or not isinstance(ref, str)
                    or ref not in specs
                    or (field == "affects" and ref in model.inputs)
                ):
                    diagnostics.append(
                        {
                            "code": "unknown_graph_ref",
                            "reason": "unknown_graph_ref",
                            "severity": "warning",
                            "node_id": key,
                            "field": field,
                            "detail": ref,
                        }
                    )
                else:
                    source, target = (ref, key) if field == "depends_on" else (key, ref)
                    yield source, target, "qualitative"


def build_graph(model, diagnostics):
    specs = model.inputs | model.assumptions | model.nodes
    declaration = {key: index for index, key in enumerate(specs)}
    coverage = defaultdict(set)
    numeric_cycles = defaultdict(set)
    self_lagged = set()
    for index, branches in enumerate(model.period_formulas):
        for edge in model.orders[index].cycle_edges:
            numeric_cycles[edge].add(index)
        for key, branch in branches.items():
            if not isinstance(branch, CompiledFormula):
                continue
            for source in branch.direct_at(index) & specs.keys():
                coverage[source, key, "direct"].add(index)
            for source in branch.delayed_deps & specs.keys():
                if source == key:
                    self_lagged.add(key)
                else:
                    coverage[source, key, "lagged"].add(index)
    for edge in _qualitative_edges(model, specs, diagnostics):
        coverage.setdefault(edge, set())

    edge_keys = sorted(coverage, key=lambda edge: (declaration[edge[0]], declaration[edge[1]], edge[2]))
    ranks, layers, groups = _layers(specs, edge_keys)
    qualitative_groups = {
        groups[source]
        for source, target, kind in edge_keys
        if kind == "qualitative" and groups[source] == groups[target]
    }
    qualitative_members = defaultdict(list)
    for key, group in groups.items():
        if group in qualitative_groups:
            qualitative_members[group].append(key)
    for members in sorted(qualitative_members.values(), key=lambda group: min(map(declaration.get, group))):
        diagnostics.append(
            {
                "code": "qualitative_graph_cycle",
                "reason": "qualitative_graph_cycle",
                "severity": "warning",
                "node_ids": sorted(members, key=declaration.get),
            }
        )

    numeric = {key: [] for key, kind in model.kinds.items() if kind != "qualitative"}
    for source, target, kind in edge_keys:
        if kind == "direct" and source in numeric and target in numeric:
            numeric[source].append(target)
    direct_groups = {key: index for index, group in enumerate(_components(numeric)) for key in group}
    edges = []
    for source, target, kind in edge_keys:
        offsets = coverage[source, target, kind]
        edge = {
            "source": source,
            "target": target,
            "kind": kind,
            "periods": (
                [model.periods[index] for index in sorted(offsets)]
                if model.calendar
                and model.kinds.get(target) == "series"
                and 0 < len(offsets) < len(model.periods)
                else None
            ),
        }
        if kind == "direct":
            cycles = numeric_cycles.get((source, target), set())
            if cycles:
                edge["numeric_cycle"] = True
            if (
                len(model.periods) > 1
                and source != target
                and source in numeric
                and target in numeric
                and direct_groups[source] == direct_groups[target]
                and offsets - cycles
            ):
                edge["cross_period_reversal"] = True
        if groups[source] == groups[target] and groups[source] in qualitative_groups:
            edge["qualitative_cycle"] = True
        edges.append(edge)

    drivers = {
        source
        for source, target, kind in edge_keys
        if kind == "direct" and source != target and target in numeric
    }
    errors = {
        error.get(field)
        for error in diagnostics
        if error.get("severity") not in ("warning", "info")
        for field in ("input_id", "assumption_id", "node_id")
    }
    nodes = []
    for key, spec in specs.items():
        role = _text(spec, "chart_role")
        kind = model.kinds.get(key)
        if key in model.inputs:
            category = kind = "input"
        elif key in model.assumptions:
            category = kind = "assumption"
        elif kind == "qualitative":
            category = kind
        else:
            category = (
                "output" if key not in drivers or role in ("primary", "hero", "valuation") else "driver"
            )
        nodes.append(
            {
                "id": key,
                "label": _text(spec, "label") if isinstance(spec.get("label"), str) else key,
                "category": category,
                "kind": kind,
                "layer": ranks[key],
                "hidden": role == "hidden",
                "chart_role": role,
                "stance_kind": _text(spec, "stance_kind"),
                "mechanism": _text(spec, "mechanism"),
                "belief_refs": model.belief_refs.get(key, []),
                "source_refs": source_refs(spec),
                "open_question": _text(spec, "open_question"),
                "formula_summary": formula_summary(spec) if key in numeric else None,
                "self_lagged": key in self_lagged,
                "has_error": key in errors,
            }
        )
    return {"nodes": nodes, "edges": edges, "layers": layers}
