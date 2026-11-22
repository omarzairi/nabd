# syntax=docker/dockerfile:1
# Nabd S8 — mcp-server. Build context = repository root (reads contracts/seed):
#   docker build -f services/mcp-server/Dockerfile .

# --- Stage 1: locked dependencies -----------------------------------------------------------------------------------
FROM python:3.14.10-slim-trixie AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
COPY services/mcp-server/pyproject.toml services/mcp-server/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY services/mcp-server/app ./app

# --- Stage 2: runtime (non-root) ------------------------------------------------------------------------------------
FROM python:3.14.10-slim-trixie AS runtime
# curl: used by the compose healthcheck (GET /health/ready).
RUN apt-get update \
    && apt-get install --yes --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 nabd \
    && useradd --system --uid 10001 --gid nabd --home-dir /app --shell /usr/sbin/nologin nabd
WORKDIR /app
COPY --from=build --chown=nabd:nabd /app/.venv /app/.venv
COPY --from=build --chown=nabd:nabd /app/app /app/app
COPY --chown=nabd:nabd contracts/seed/seed-data.yaml /app/seed/seed-data.yaml
ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    SEED_DATA_PATH=/app/seed/seed-data.yaml \
    PORT=8087
USER nabd:nabd
EXPOSE 8087
CMD ["python", "-m", "app.main"]
