"""Generate the Python protobuf modules consumed by ai-copilot from `contracts/proto` (contract-first).

Steps (the output is never committed, see contracts/proto/buf.gen.yaml):
1. `buf export` the contracts module together with its `buf.build/bufbuild/protovalidate` dependency (pinned by
   `buf.lock`) into `build/proto/` — skipped when `--proto-dir` points at an existing export (Docker build stage).
2. `grpc_tools.protoc --python_out --pyi_out` into `gen/` (imported with `gen/` on `sys.path`).

Usage: `uv run python tools/gen_proto.py [--proto-dir DIR]`.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent.parent
CONTRACTS_PROTO = SERVICE_DIR.parent.parent / "contracts" / "proto"
EXPORT_DIR = SERVICE_DIR / "build" / "proto"
GEN_DIR = SERVICE_DIR / "gen"
PROTO_FILES = (
    "buf/validate/validate.proto",
    "nabd/telemetry/v1/telemetry.proto",
    "nabd/events/v1/vitals_event.proto",
)


def export_contracts(target: Path) -> None:
    """Export the Buf module (and its dependencies) with the Buf CLI distributed on npm."""
    npx = shutil.which("npx")
    if npx is None:
        raise SystemExit("npx introuvable : installez Node.js ou passez --proto-dir vers un export Buf existant.")
    if target.exists():
        shutil.rmtree(target)
    subprocess.run(  # noqa: S603 — fixed argument list, no shell
        [npx, "--yes", "@bufbuild/buf@1.75.0", "export", str(CONTRACTS_PROTO), "--output", str(target)],
        check=True,
    )


def generate(proto_dir: Path) -> None:
    from grpc_tools import protoc  # build-time dependency (dependency group `codegen`)

    if GEN_DIR.exists():
        shutil.rmtree(GEN_DIR)
    GEN_DIR.mkdir(parents=True)
    include = Path(protoc.__file__).parent / "_proto"  # google/protobuf/*.proto bundled with grpcio-tools
    args = [
        "grpc_tools.protoc",
        f"-I{proto_dir}",
        f"-I{include}",
        f"--python_out={GEN_DIR}",
        f"--pyi_out={GEN_DIR}",
        *PROTO_FILES,
    ]
    if protoc.main(args) != 0:
        raise SystemExit("échec de protoc")
    # Make every generated directory an importable package.
    for directory in [GEN_DIR, *[p for p in GEN_DIR.rglob("*") if p.is_dir()]]:
        (directory / "__init__.py").touch()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proto-dir", type=Path, default=None, help="export Buf déjà réalisé (étape Docker)")
    options = parser.parse_args()
    proto_dir: Path = options.proto_dir or EXPORT_DIR
    if options.proto_dir is None:
        export_contracts(proto_dir)
    generate(proto_dir)
    print(f"code protobuf généré dans {GEN_DIR}", file=sys.stderr)


if __name__ == "__main__":
    main()
