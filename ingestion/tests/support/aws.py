"""``boto3`` and ``botocore`` stand-ins for the Lambda entry points (``lambda_handler``): no SDK install, no AWS."""
from __future__ import annotations

import types


class ClientError(Exception):
    """botocore's ClientError: ``response["Error"]["Code"]``."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class BotoCoreError(Exception):
    pass


class FakeBoto3:
    """``boto3`` for 1 handler call. ``resource("dynamodb").Table(name)`` answers from ``tables`` and
    ``client(name)`` from ``clients``; an unknown name raises KeyError, so a test proves which names the
    handler reads from its environment. Records each client's ``config`` and each session's region."""

    def __init__(self, tables: dict | None = None, clients: dict | None = None) -> None:
        self.tables, self.clients = tables or {}, clients or {}
        self.client_config: dict = {}
        self.regions: list = []
        self.session = types.SimpleNamespace(Session=self._session)

    def _session(self, region_name=None):
        self.regions.append(region_name)
        return self

    def resource(self, name: str, **_):
        assert name == "dynamodb", name
        return types.SimpleNamespace(Table=lambda table: self.tables[table])

    def client(self, name: str, config=None, **_):
        self.client_config[name] = config
        return self.clients[name]

    def modules(self) -> dict:
        """The ``sys.modules`` entries for ``mock.patch.dict``. ``botocore.config.Config`` returns its kwargs."""
        return {
            "boto3": self, "botocore": types.ModuleType("botocore"),
            "botocore.config": types.SimpleNamespace(Config=lambda **kwargs: kwargs),
            "botocore.exceptions": types.SimpleNamespace(ClientError=ClientError, BotoCoreError=BotoCoreError),
        }
