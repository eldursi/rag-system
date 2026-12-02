"""Conditional project_or_space ownership for writers and removed-project_or_space cleanup.

An existing claim blocks a new invocation unless the caller can prove the previous
invocation stopped (``expired_claim``: past ``expiresAt``, which lies past the Lambda timeout). Interrupted in-flight pairs
must be repaired under the new claim before the caller can write new work.
"""
from __future__ import annotations

import json
from collections.abc import Callable
from datetime import datetime, timezone

from .engine import StateCorruptError
from .checkpoint_store import CheckpointConflict


def expired_claim(store, project_or_space: str, now: datetime) -> Callable[[str], bool]:
    """The ``stopped`` proof of spec 9.1.3: Lambda ends every call at its timeout, and a claim's
    ``expiresAt`` lies past that timeout, so a claim past ``expiresAt`` has no live writer."""

    def stopped(invocation: str) -> bool:
        body, _ = store.read(project_or_space)
        claim = (json.loads(body) if body else {}).get("claim") or {}
        try:
            expiry = datetime.strptime(claim.get("expiresAt"), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            return False
        return claim.get("invocation") == invocation and expiry < now

    return stopped


class CheckpointOwned(Exception):
    """A project_or_space is already claimed or awaits repair."""


def _encode(state: dict) -> bytes:
    return json.dumps(state, sort_keys=True, separators=(',', ':')).encode('utf-8')


def claim_checkpoint(store, project_or_space: str, invocation: str, expires_at: str, *,
                stopped: Callable[[str], bool] | None = None) -> 'CheckpointClaim':
    """Claim one project_or_space. ``stopped`` must verify the earlier invocation has stopped."""
    if not invocation or not expires_at:
        raise ValueError('claim requires invocation and expiry')
    body, etag = store.read(project_or_space)
    try:
        state = json.loads(body) if body is not None else {'version': 1, 'entries': {}}
    except ValueError:
        state = None
    if not isinstance(state, dict):
        # Refuse before any read of the source or any write: an Owner restores or deletes the object.
        raise StateCorruptError(f'project_or_space {project_or_space} checkpoint is corrupt; delete it once to rebuild the project_or_space')
    prior = state.pop('claim', None)
    repair_keys = []
    if prior is not None:
        if (not isinstance(prior, dict) or not isinstance(prior.get('invocation'), str)
                or not prior['invocation'] or not isinstance(prior.get('expiresAt'), str)
                or not isinstance(prior.get('inFlight'), list)
                or any(not isinstance(key, str) or not key for key in prior['inFlight'])):
            raise ValueError('invalid project_or_space claim')
        if stopped is None or stopped(prior['invocation']) is not True:
            raise CheckpointOwned(project_or_space)
        repair_keys = list(prior['inFlight'])
    claim = {'invocation': invocation, 'expiresAt': expires_at, 'inFlight': repair_keys}
    etag = store.write(project_or_space, _encode({**state, 'claim': claim}), etag)
    return CheckpointClaim(store, project_or_space, state, claim, etag, bool(repair_keys))


class CheckpointClaim:
    def __init__(self, store, project_or_space, state, claim, etag, needs_repair):
        self._store, self._scope = store, project_or_space
        self.project_or_space = project_or_space
        self.state, self._claim, self._etag = state, claim, etag
        self._needs_repair, self._closed = needs_repair, False

    @property
    def needs_repair(self) -> bool:
        return self._needs_repair

    def _save(self, state, claim):
        if self._closed:
            raise CheckpointConflict(self._scope)
        if not isinstance(state, dict) or 'claim' in state:
            raise ValueError('checkpoint state must not contain a claim')
        try:
            etag = self._store.write(self._scope, _encode({**state, 'claim': claim}), self._etag)
        except Exception:
            self._closed = True
            raise
        self.state, self._claim, self._etag = dict(state), claim, etag

    def repair(self, repair_pair: Callable[[str], None]) -> None:
        """Rewrite every interrupted pair without the SHA gate, then record repair."""
        if self._closed:
            raise CheckpointConflict(self._scope)
        if not self._needs_repair:
            raise CheckpointOwned(self._scope)
        for key in self._claim['inFlight']:
            repair_pair(key)
        self._save(self.state, {**self._claim, 'inFlight': []})
        self._needs_repair = False

    def before_write(self, keys: list[str]) -> None:
        if self._needs_repair or self._claim['inFlight']:
            raise CheckpointOwned(self._scope)
        if not keys or any(not isinstance(key, str) or not key for key in keys):
            raise ValueError('in-flight keys must be nonempty strings')
        self._save(self.state, {**self._claim, 'inFlight': list(keys)})

    def checkpoint(self, state: dict) -> None:
        if self._needs_repair:
            raise CheckpointOwned(self._scope)
        self._save(state, {**self._claim, 'inFlight': []})

    def finish(self, state: dict) -> None:
        if self._needs_repair or self._claim['inFlight']:
            raise CheckpointOwned(self._scope)
        if self._closed:
            raise CheckpointConflict(self._scope)
        if not isinstance(state, dict) or 'claim' in state:
            raise ValueError('checkpoint state must not contain a claim')
        try:
            self._store.write(self._scope, _encode(state), self._etag)
        finally:
            self._closed = True

    def delete(self) -> None:
        if self._needs_repair or self._claim['inFlight'] or self.state.get('entries'):
            raise CheckpointOwned(self._scope)
        if self._closed:
            raise CheckpointConflict(self._scope)
        try:
            self._store.delete(self._scope, self._etag)
        finally:
            self._closed = True
