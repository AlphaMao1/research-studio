"""Fault-tolerant belief links for model runs and captured model previews."""

from collections import defaultdict

from .workspace import identifier, read_json

BELIEF_GLOB = "ledger/beliefs/*.json"


def belief_references(spec, diagnostics, **target):
    refs = spec.get("belief_refs", [])
    if not isinstance(refs, list):
        diagnostics.append(
            {
                "code": "invalid_belief_refs",
                "reason": "invalid_belief_refs",
                "severity": "warning",
                **target,
            }
        )
        return []
    valid = {}
    for ref in refs:
        try:
            valid[identifier(ref)] = None
        except ValueError:
            diagnostics.append(
                {
                    "code": "invalid_belief_ref",
                    "reason": "invalid_belief_ref",
                    "severity": "warning",
                    "detail": ref,
                    **target,
                }
            )
    return list(valid)


class BeliefIndex:
    def __init__(self, files):
        self.beliefs = {}
        self.corrupted = set()
        self.successors = defaultdict(list)
        for aid, raw in files:
            if raw is None:
                continue
            bid = aid.rsplit("/", 1)[-1].removesuffix(".json")
            try:
                if isinstance(raw, Exception):
                    raise raw
                record = read_json(raw)
                if record.get("belief_id") != bid:
                    raise ValueError("belief_id_mismatch")
            except (ValueError, OSError, RecursionError):
                self.corrupted.add(bid)
                continue
            self.beliefs[bid] = record
            if isinstance(previous := record.get("supersedes"), str):
                self.successors[previous].append(bid)

    @classmethod
    def from_project(cls, project):
        def files():
            for aid in project.ids(BELIEF_GLOB):
                try:
                    raw = project._read_raw_unlocked(aid)[0]
                except (ValueError, OSError) as exc:
                    raw = exc
                yield aid, raw

        return cls(files())

    def _revision(self, bid):
        successors = self.successors[bid]
        revision = {"superseded_by": successors[0] if len(successors) == 1 else None}
        current, visited = bid, set()
        while current not in visited:
            visited.add(current)
            following = self.successors.get(current, [])
            if not following:
                return {
                    **revision,
                    "latest_belief_id": current,
                    "latest_belief_title": self.beliefs[current].get("title"),
                }
            if len(following) > 1:
                return {**revision, "latest_belief_id": None, "chain_issue": "revision_fork"}
            current = following[0]
        return {**revision, "latest_belief_id": None, "chain_issue": "revision_cycle"}

    def alerts(self, slug, mid, target_kind, target_id, bid):
        common = {
            "belief_id": bid,
            "target_kind": target_kind,
            "target_id": target_id,
            "target_uri": f"rs://{slug}/model/{mid}#{target_kind}={target_id}",
            "belief_uri": f"rs://{slug}/belief/{bid}",
        }

        def alert(code, severity, summary, **extra):
            return {**common, "code": code, "severity": severity, "summary": summary, **extra}

        if bid in self.corrupted:
            yield alert("belief_corrupted", "warning", "The linked belief file is invalid.")
            return
        if bid not in self.beliefs:
            yield alert("belief_missing", "warning", "The linked belief is missing.")
            return
        belief = self.beliefs[bid]
        kind, status = belief.get("kind"), belief.get("evidence_status")
        common.update(kind=kind, evidence_status=status)
        if self.successors.get(bid):
            yield alert(
                "belief_superseded", "high", "The linked belief has a revision.", **self._revision(bid)
            )
        if status == "contested":
            excerpt = _counter_evidence(belief)
            summary = "The linked belief has been contested."
            if excerpt:
                summary += f" {excerpt}"
            yield alert("belief_contested", "high", summary)
        if status == "unverified" or kind == "open_question":
            summary = (
                "The linked belief is an open question."
                if kind == "open_question"
                else "The linked belief is unverified."
            )
            yield alert("belief_unverified", "info", summary)


def _counter_evidence(belief):
    evidence = belief.get("counter_evidence")
    if isinstance(evidence, list) and evidence:
        latest = evidence[-1]
        if isinstance(latest, dict):
            latest = latest.get("counter_evidence")
        if isinstance(latest, str):
            text = latest.strip()
            return text if len(text) <= 240 else text[:239] + "…"
    return None
