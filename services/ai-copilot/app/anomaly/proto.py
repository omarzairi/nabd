"""Protobuf bindings generated from `contracts/proto` by `tools/gen_proto.py` into `gen/` (never committed).

`gen/` holds absolute packages (`nabd.*`, `buf.validate`) as protoc emits them; it is put on `sys.path` here so
the service runs the same way locally (`uv run`) and in the image (`/app/gen`).
"""

from __future__ import annotations

import sys
from pathlib import Path

_GEN = Path(__file__).resolve().parents[2] / "gen"
if _GEN.is_dir() and str(_GEN) not in sys.path:
    sys.path.append(str(_GEN))

from nabd.events.v1 import vitals_event_pb2  # noqa: E402
from nabd.telemetry.v1 import telemetry_pb2  # noqa: E402

__all__ = ["telemetry_pb2", "vitals_event_pb2"]
