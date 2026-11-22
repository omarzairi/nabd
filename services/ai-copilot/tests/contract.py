"""Contract helper: validate JSON documents against a schema of contracts/openapi/ai-copilot.v1.yaml."""

from __future__ import annotations

from functools import cache
from typing import Any

import yaml
from jsonschema import Draft202012Validator

from tests.conftest import REPO_ROOT

OPENAPI_PATH = REPO_ROOT / "contracts" / "openapi" / "ai-copilot.v1.yaml"


@cache
def _components() -> dict[str, Any]:
    document = yaml.safe_load(OPENAPI_PATH.read_text(encoding="utf-8"))
    components: dict[str, Any] = document["components"]
    return components


def contract_validator(schema_name: str) -> Draft202012Validator:
    """OpenAPI 3.1 schemas are JSON Schema 2020-12: validate with local `#/components/...` references."""
    schema = {"$ref": f"#/components/schemas/{schema_name}", "components": _components()}
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def assert_valid(schema_name: str, document: Any) -> None:
    errors = sorted(contract_validator(schema_name).iter_errors(document), key=lambda e: list(e.path))
    assert not errors, [f"{list(e.path)}: {e.message}" for e in errors]
