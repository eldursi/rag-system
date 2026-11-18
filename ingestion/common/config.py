"""Environment readers for every source's ``Config.from_env``: fail at cold start on a missing
required variable, not mid-run."""
from __future__ import annotations


def required(name: str, env: dict[str, str]) -> str:
    value = env.get(name)
    if not value:
        raise RuntimeError(f"missing required env var: {name}")
    return value


def csv(name: str, env: dict[str, str]) -> tuple[str, ...]:
    """A comma-separated list; blank items are dropped and an unset variable is empty."""
    raw = env.get(name, "")
    return tuple(part.strip() for part in raw.split(",") if part.strip())
