"""Human-owned judgments and annotations, stored one record per asset."""

from uuid import uuid4

from research_data.storage import now, write_lock

from .contracts import (
    AnnotationCreate,
    AnnotationFields,
    AnnotationUpdate,
    BeliefCreate,
    BeliefFields,
    BeliefRevise,
    BeliefUpdate,
)
from .views import rs_target
from .workspace import WorkspaceError, identifier

BELIEF_GLOB = "ledger/beliefs/*.json"
ANNOTATION_GLOB = "ledger/annotations/*.json"


def belief_aid(belief_id):
    return f"ledger/beliefs/{identifier(belief_id)}.json"


def annotation_aid(annotation_id):
    return f"ledger/annotations/{identifier(annotation_id)}.json"


def _ledger_assets(project, pattern):
    for aid in project.ids(pattern):
        try:
            yield project._get_unlocked(aid)
        except WorkspaceError as exc:
            if exc.status != 404:
                raise


def belief_assets(project):
    return list(_ledger_assets(project, BELIEF_GLOB))


def belief_successors(beliefs):
    successors = {}
    for item in beliefs:
        if isinstance(previous := item.get("supersedes"), str):
            successors.setdefault(previous, item["belief_id"])
    return successors


def _belief_result(asset, successors):
    successor = successors.get(asset.content["belief_id"])
    return {
        **asset.content,
        "counter_evidence": asset.content.get("counter_evidence", []),
        "etag": asset.etag,
        "superseded_by": successor,
        "is_revised": successor is not None,
    }


def list_beliefs(project):
    assets = belief_assets(project)
    successors = belief_successors(asset.content for asset in assets)
    return [_belief_result(asset, successors) for asset in assets]


def get_belief(project, belief_id):
    asset = project._get_unlocked(belief_aid(belief_id))
    return _belief_result(asset, belief_successors(a.content for a in belief_assets(project)))


def new_belief(belief_id, fields, stamp, *, supersedes=None):
    data = BeliefFields.model_validate(fields).model_dump()
    if data["supersedes"] not in (None, supersedes):
        raise WorkspaceError("belief_supersedes_immutable", 409)
    return {
        "belief_id": identifier(belief_id),
        **data,
        "supersedes": supersedes,
        "created_at": stamp,
        "updated_at": stamp,
    }


def create_belief(project, fields):
    spec = BeliefCreate.model_validate(fields)
    bid = spec.belief_id if spec.belief_id is not None else f"b_{uuid4().hex}"
    content = new_belief(bid, spec.model_dump(), now())
    with write_lock(project.lock):
        asset = project._put_unlocked(belief_aid(bid), content, create_only=True)
        return _belief_result(asset, {})


def _current(project, aid, expected_etag):
    parts = project._previous(aid, project.paths(aid), expected_etag)
    return project._asset(aid, parts).content


def update_belief(project, belief_id, fields):
    spec = BeliefUpdate.model_validate(fields)
    updates = spec.model_dump(exclude_unset=True, exclude={"expected_etag"})
    aid = belief_aid(belief_id)
    with write_lock(project.lock):
        current = _current(project, aid, spec.expected_etag)
        if updates.get("supersedes", current.get("supersedes")) != current.get("supersedes"):
            raise WorkspaceError("belief_supersedes_immutable", 409)
        successors = belief_successors(asset.content for asset in belief_assets(project))
        asset = project._put_unlocked(aid, {**current, **updates, "updated_at": now()})
        return _belief_result(asset, successors)


def delete_belief(project, belief_id, expected_etag=None):
    aid = belief_aid(belief_id)
    with write_lock(project.lock):
        current = _current(project, aid, expected_etag)
        successors = belief_successors(asset.content for asset in belief_assets(project))
        if current.get("supersedes") is not None or current["belief_id"] in successors:
            raise WorkspaceError("belief_in_revision_chain", 409)
        project._delete_unlocked(aid)


def belief_revision(current, new_belief_id, updates, successors, stamp):
    previous = current["belief_id"]
    if previous in successors:
        raise WorkspaceError("belief_not_chain_tip", 409)
    fields = {**current, "supersedes": None, "revision_note": None, "origin_thread_id": None, **updates}
    return new_belief(new_belief_id, fields, stamp, supersedes=previous)


def revise_belief(project, belief_id, fields):
    spec = BeliefRevise.model_validate(fields)
    updates = spec.model_dump(exclude_unset=True, exclude={"expected_etag", "new_belief_id"})
    with write_lock(project.lock):
        current = _current(project, belief_aid(belief_id), spec.expected_etag)
        successors = belief_successors(asset.content for asset in belief_assets(project))
        content = belief_revision(current, spec.new_belief_id, updates, successors, now())
        asset = project._put_unlocked(belief_aid(spec.new_belief_id), content, create_only=True)
        return _belief_result(asset, successors)


def _annotation_result(asset):
    return {**asset.content, "etag": asset.etag}


def list_annotations(project, *, status=None, target_uri=None):
    return [
        _annotation_result(asset)
        for asset in _ledger_assets(project, ANNOTATION_GLOB)
        if (status is None or asset.content.get("status") == status)
        and (target_uri is None or asset.content.get("target_uri") == target_uri)
    ]


def get_annotation(project, annotation_id):
    return _annotation_result(project._get_unlocked(annotation_aid(annotation_id)))


def new_annotation(project, annotation_id, fields, stamp):
    data = AnnotationFields.model_validate(fields).model_dump()
    if data["target_uri"]:
        rs_target(data["target_uri"], project.slug)
    return {
        "annotation_id": identifier(annotation_id),
        **data,
        "created_at": stamp,
        "updated_at": stamp,
    }


def create_annotation(project, fields):
    spec = AnnotationCreate.model_validate(fields)
    aid = spec.annotation_id if spec.annotation_id is not None else f"ann_{uuid4().hex}"
    content = new_annotation(project, aid, spec.model_dump(), now())
    with write_lock(project.lock):
        asset = project._put_unlocked(annotation_aid(aid), content, create_only=True)
        return _annotation_result(asset)


def update_annotation(project, annotation_id, fields):
    spec = AnnotationUpdate.model_validate(fields)
    updates = spec.model_dump(exclude_unset=True, exclude={"expected_etag"})
    if updates.get("target_uri"):
        rs_target(updates["target_uri"], project.slug)
    aid = annotation_aid(annotation_id)
    with write_lock(project.lock):
        current = _current(project, aid, spec.expected_etag)
        asset = project._put_unlocked(aid, {**current, **updates, "updated_at": now()})
        return _annotation_result(asset)


def delete_annotation(project, annotation_id, expected_etag=None):
    with write_lock(project.lock):
        project._delete_unlocked(annotation_aid(annotation_id), expected_etag)
