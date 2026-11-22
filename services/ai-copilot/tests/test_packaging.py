"""Every third-party module imported by `app/` must be a declared *runtime* dependency (not dev-only)."""

from __future__ import annotations

import ast
import re
import sys
import tomllib
from importlib.metadata import packages_distributions

from tests.conftest import SERVICE_DIR

LOCAL = {"app", "nabd", "buf"}  # the service itself and the generated protobuf packages


def _normalise(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def test_app_imports_are_runtime_dependencies() -> None:
    project = tomllib.loads((SERVICE_DIR / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    declared = {_normalise(re.split(r"[=<>!~\[ ]", spec)[0]) for spec in project["dependencies"]}
    distributions = packages_distributions()
    missing: dict[str, list[str]] = {}
    for path in (SERVICE_DIR / "app").rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else []
            if isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                names = [node.module]
            for name in names:
                top = name.split(".")[0]
                if top in LOCAL or top in sys.stdlib_module_names:
                    continue
                dists = {_normalise(d) for d in distributions.get(top, [top])}
                if not dists & declared:
                    missing.setdefault(top, sorted(dists))
    assert not missing, f"undeclared runtime dependencies: {missing}"
