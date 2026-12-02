"""DynamoDB table doubles for the control table (lock and Last complete sync items)."""
from __future__ import annotations

import json
import pathlib
import types
from datetime import datetime, timedelta, timezone

from common.engine import utc_iso

SOURCE_RECORD = json.loads(
    (pathlib.Path(__file__).resolve().parents[3] / "contracts" / "source-record.contract.json").read_text("utf-8"))


class ConditionalCheckFailed(Exception):
    """Stands in for botocore's ClientError with that code, without importing botocore."""

    def __init__(self) -> None:
        super().__init__("conditional request failed")
        self.response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class Cancelled(Exception):
    """Stands in for botocore's ClientError for a cancelled TransactWriteItems."""

    def __init__(self, reasons: list[str]) -> None:
        super().__init__("transaction cancelled")
        self.response = {
            "Error": {"Code": "TransactionCanceledException"},
            "CancellationReasons": [{"Code": r} for r in reasons],
        }


class EmptyValueMap(Exception):
    """Stands in for botocore's ClientError when a request sends an empty ExpressionAttributeValues map:
    DynamoDB rejects it with ValidationException ("ExpressionAttributeValues must not be empty")."""

    def __init__(self) -> None:
        super().__init__("ExpressionAttributeValues must not be empty")
        self.response = {"Error": {"Code": "ValidationException"}}


def refuse_empty_values(values) -> None:
    """Like DynamoDB: the argument may be omitted, but a map that is sent must not be empty."""
    if values is not None and not values:
        raise EmptyValueMap()


class FakeTable:
    """A table of 1 item that EVALUATES the condition expression it is given, so the tests check
    the expression the lock really sends, not a copy of the lock rules. It models DynamoDB's
    rule for a missing attribute: a comparison against an absent attribute is false. An item that
    lacks `lockExpiresAt` is therefore locked forever."""

    def __init__(self, item: dict | None = None) -> None:
        self.item = item
        self.puts: list[dict] = []
        self.deletes: list[dict] = []
        self.conditions: list[str] = []

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803 - boto3 casing
        return {"Item": dict(self.item)} if self.item and self.item.get("pk") == Key["pk"] else {}

    def _evaluate(self, expression: str, values: dict) -> bool:
        if expression is None:
            return True
        if " AND " in expression:
            return all(self._evaluate(part, values) for part in expression.split(" AND "))
        self.conditions.append(expression)
        held = self.item
        for clause in [c.strip() for c in expression.split(" OR ")]:
            if clause.startswith("attribute_not_exists("):
                attr = clause[len("attribute_not_exists(") : -1]
                if held is None or attr not in held:
                    return True
                continue
            for op in ("<=", ">=", "<", ">", "="):
                if f" {op} " in clause:
                    attr, placeholder = [part.strip() for part in clause.split(f" {op} ", 1)]
                    if held is None or attr not in held:
                        break  # DynamoDB: a comparison on an absent attribute is false
                    actual, expected = held[attr], values[placeholder]
                    if (
                        (op == "=" and actual == expected)
                        or (op == "<=" and actual <= expected)
                        or (op == ">=" and actual >= expected)
                        or (op == "<" and actual < expected)
                        or (op == ">" and actual > expected)
                    ):
                        return True
                    break
            else:
                raise AssertionError(f"FakeTable cannot evaluate clause: {clause!r}")
        return False

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        refuse_empty_values(ExpressionAttributeValues)
        if not self._evaluate(ConditionExpression, ExpressionAttributeValues or {}):
            raise ConditionalCheckFailed()
        self.item = dict(Item)
        self.puts.append(dict(Item))

    def delete_item(self, Key, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        refuse_empty_values(ExpressionAttributeValues)
        if not self._evaluate(ConditionExpression, ExpressionAttributeValues or {}):
            raise ConditionalCheckFailed()
        self.deletes.append(dict(Key))
        self.item = None


class FakeControlTable:
    """The control table, one item per ``pk``. Conditions are evaluated by ``FakeTable``.
    ``transact_write_items`` is all-or-nothing and, like DynamoDB, refuses two actions on one item.
    ``meta.client`` takes plain Python values because it stands in for a boto3 RESOURCE's client,
    which serialises AttributeValues itself (see ``lock.commit``)."""

    name = "control"

    def __init__(self) -> None:
        self.items: dict[str, dict] = {}
        self.transactions = 0
        self.meta = types.SimpleNamespace(client=types.SimpleNamespace(transact_write_items=self._transact))

    def _allowed(self, pk: str, condition, values) -> bool:
        refuse_empty_values(values)
        return FakeTable(self.items.get(pk))._evaluate(condition, values or {})

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        if not self._allowed(Item["pk"], ConditionExpression, ExpressionAttributeValues):
            raise ConditionalCheckFailed()
        self.items[Item["pk"]] = dict(Item)

    def delete_item(self, Key, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        if not self._allowed(Key["pk"], ConditionExpression, ExpressionAttributeValues):
            raise ConditionalCheckFailed()
        self.items.pop(Key["pk"], None)

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803
        item = self.items.get(Key["pk"])
        return {"Item": dict(item)} if item else {}

    def _transact(self, TransactItems):  # noqa: N803
        self.transactions += 1
        pks = []
        reasons = []
        for action in TransactItems:
            (kind, body), = action.items()
            assert body["TableName"] == self.name
            pk = (body.get("Item") or body.get("Key"))["pk"]
            pks.append(pk)
            ok = self._allowed(pk, body.get("ConditionExpression"), body.get("ExpressionAttributeValues"))
            reasons.append("None" if ok else "ConditionalCheckFailed")
        if len(set(pks)) != len(pks):
            raise AssertionError("DynamoDB refuses two actions on one item in a transaction")
        if "ConditionalCheckFailed" in reasons:
            raise Cancelled(reasons)
        for action in TransactItems:
            (kind, body), = action.items()
            if kind == "Put":
                self.items[body["Item"]["pk"]] = dict(body["Item"])
            elif kind == "Delete":
                self.items.pop(body["Key"]["pk"], None)
            else:
                raise AssertionError(f"unexpected transaction action {kind}")


def held_table(owner: str, source: str) -> FakeControlTable:
    """A control table whose ``source`` lock is held by ``owner`` until far in the future."""
    table = FakeControlTable()
    table.items[f"lock#{source}"] = {"pk": f"lock#{source}", "lockOwner": owner,
                                     "lockExpiresAt": "2999-01-01T00:00:00Z", "acquiredAt": "2026-11-19T03:00:00Z"}
    return table


def acquire(table, source: str, owner: str, now: datetime | None = None, seconds: int = 14400) -> None:
    """Seed ``source`` as held by ``owner``, for tests of the commit, release and owner checks. The
    acquisition rules themselves are tested through ``DynamoSourceLock.acquire_import``
    (``tests/test_scheduled_ownership.py``). Raises ``ConditionalCheckFailed`` when another owner holds it."""
    moment = now or datetime.now(timezone.utc)
    table.put_item(
        Item={"pk": f"lock#{source}", "lockOwner": owner,
              "lockExpiresAt": utc_iso(moment + timedelta(seconds=seconds)), "acquiredAt": utc_iso(moment)},
        ConditionExpression="attribute_not_exists(pk) OR lockOwner = :me",
        ExpressionAttributeValues={":me": owner},
    )
