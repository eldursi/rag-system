"""Remove projects_or_spaces no longer configured for import in bounded, repeatable checkpoint batches."""
import json
from datetime import datetime, timezone

from .engine import decode_checkpoint, listing_key, metadata_key
from .checkpoint_claim import CheckpointOwned, claim_checkpoint, expired_claim


class CleanupUnsafe(Exception):
    """A checkpoint cannot safely authorise removal of its documents."""


def cleanup_removed_content(adapter, checkpoints, objects, assert_owner, limit, should_stop, invocation, expires_at,
                           now=None):
    """Delete at most ``limit`` entries, then persist the smaller checkpoints.

    It also counts the configured projects_or_spaces whose checkpoint still has a claim (``unrepaired``): ImportSource
    sends no request while one exists, so a torn pair is never indexed. The source lock must remain held. A live claim (another call) ends this call with ``more``. An
    expired claim belongs to a stopped call (spec 9.1.3): its torn pairs are repaired first.
    """
    from .import_worker import repairer  # the one repair of a torn step

    now = now or datetime.now(timezone.utc)
    assert_owner()
    unrepaired = 0  # configured projects_or_spaces whose checkpoint still has a claim: a crashed writer's pair may be torn
    allowed = set(adapter.projects_or_spaces)
    allowed_prefixes = tuple(adapter.document_prefix(project_or_space) for project_or_space in allowed)
    projects_or_spaces = iter(checkpoints.list_projects_or_spaces())
    remaining = limit
    while not should_stop():
        try:
            project_or_space = next(projects_or_spaces)
        except StopIteration:
            return {"status": "done", "unrepaired": unrepaired}
        if project_or_space in allowed:
            # After the Map no worker call runs, so a claim left here is a crashed writer's: its in-flight pair
            # may be torn until the next call of that project_or_space repairs it. ImportSource then sends no request.
            raw, _ = checkpoints.read(project_or_space)
            if raw is not None and json.loads(raw).get("claim") is not None:
                unrepaired += 1
            continue
        if remaining <= 0:
            return {"status": "more", "unrepaired": unrepaired}
        raw, _ = checkpoints.read(project_or_space)
        if raw is None:
            continue
        assert_owner()
        try:
            claim = claim_checkpoint(checkpoints, project_or_space, invocation, expires_at, stopped=expired_claim(checkpoints, project_or_space, now))
        except CheckpointOwned:
            return {"status": "more", "unrepaired": unrepaired}
        if claim.needs_repair:
            claim.repair(repairer(adapter, objects, claim, assert_owner))
        payload = claim.state
        state = decode_checkpoint(adapter, json.dumps(payload).encode("utf-8"))
        prefix = adapter.document_prefix(project_or_space)
        if any(not key.startswith(prefix) or key.startswith(allowed_prefixes) for key in state.entries):
            raise CleanupUnsafe(f"{project_or_space} checkpoint contains a key outside its exclusive project_or_space")

        selected = sorted(state.entries)[:remaining]
        if selected:
            assert_owner()
            claim.before_write(selected)
        deleted = []
        for key in selected:
            if should_stop():
                break
            assert_owner()
            objects.delete(metadata_key(key))
            assert_owner()
            objects.delete(key)
            deleted.append(key)
            remaining -= 1

        for key in deleted:
            del payload["entries"][key]
        assert_owner()
        claim.checkpoint(payload)
        assert_owner()
        if not payload.get("entries"):
            assert_owner()
            objects.delete(listing_key(adapter, project_or_space))  # a saved listing (spec 3.1) goes with its checkpoint
            claim.delete()
        else:
            claim.finish(payload)
            return {"status": "more", "unrepaired": unrepaired}
    return {"status": "more", "unrepaired": unrepaired}
