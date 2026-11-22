# syntax=docker/dockerfile:1
# Nabd S7 — ai-copilot. Build context = repository root (reads contracts/):
#   docker build -f services/ai-copilot/Dockerfile .

# --- Stage 1: export the Protobuf contracts (module + buf.validate dependency pinned by buf.lock) ---------------
FROM bufbuild/buf:1.75.0 AS proto
WORKDIR /contracts
COPY contracts/proto/ ./proto/
RUN ["buf", "export", "./proto", "--output", "/export"]

# --- Stage 2: locked dependencies + generated protobuf modules ----------------------------------------------------
FROM python:3.14.10-slim-trixie AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
COPY services/ai-copilot/pyproject.toml services/ai-copilot/uv.lock ./
# grpcio-tools (group `codegen`) is needed only to run protoc in this stage.
RUN uv sync --frozen --no-default-groups --group codegen --no-install-project
COPY --from=proto /export /tmp/proto
COPY services/ai-copilot/tools ./tools
RUN uv run --no-sync python tools/gen_proto.py --proto-dir /tmp/proto
# Exact sync: removes grpcio-tools from the runtime environment.
RUN uv sync --frozen --no-default-groups --no-install-project
COPY services/ai-copilot/app ./app

# --- Stage 3: runtime (non-root) ------------------------------------------------------------------------------------
FROM python:3.14.10-slim-trixie AS runtime
# curl: used by the compose healthcheck (GET /health/ready).
RUN apt-get update \
    && apt-get install --yes --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 nabd \
    && useradd --system --uid 10001 --gid nabd --home-dir /app --shell /usr/sbin/nologin nabd
WORKDIR /app
COPY --from=build --chown=nabd:nabd /app/.venv /app/.venv
COPY --from=build --chown=nabd:nabd /app/gen /app/gen
COPY --from=build --chown=nabd:nabd /app/app /app/app
COPY --chown=nabd:nabd contracts/seed/seed-data.yaml /app/seed/seed-data.yaml
ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    SEED_DATA_PATH=/app/seed/seed-data.yaml \
    PORT=8086
USER nabd:nabd
EXPOSE 8086
# uvicorn handles SIGTERM gracefully (lifespan: Kafka consumer closed, producer flushed).
CMD ["python", "-m", "app.main"]
