# syntax=docker/dockerfile:1
# =====================================================================================================================
# Nabd — web client (React SPA served by nginx). Build context = repository root:
#   docker build -f web/Dockerfile -t nabd/web:dev .
# Stage 1 builds the static bundle with Node LTS; stage 2 serves it with nginx running as a non-root user.
# The same image runs everywhere: gateway URL and console links are injected when the container starts
# (/config.js), never baked into the bundle.
# =====================================================================================================================

FROM node:26.13.1-alpine3.24 AS build
WORKDIR /repo/web

# Dependencies first: this layer is rebuilt only when the lockfile changes.
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

COPY web/ ./

# `npm run build` = BPMN sync + type check + Vite build. The BPMN model of the emergency process is read from
# docs/architecture/diagrams/ when it exists (bind-mounted, not copied into a layer); otherwise the client
# falls back to its placeholder diagram. API types are generated code committed to the repository, so the
# build needs no access to the Buf Schema Registry.
RUN --mount=type=bind,source=docs/architecture,target=/repo/docs/architecture,readonly \
    npm run build && rm -f dist/config.js


FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24 AS runtime

LABEL org.opencontainers.image.title="nabd-web" \
      org.opencontainers.image.description="Nabd — client Web unique (espaces Patient, Soignant, Administration)" \
      org.opencontainers.image.source="https://nabd.tn"

# Runtime configuration (see web/README.md). Defaults match the local Compose deployment.
ENV NABD_GATEWAY_URL=http://localhost:8000 \
    NABD_OIDC_AUTHORITY= \
    NABD_OIDC_CLIENT_ID=nabd-web \
    NABD_GRAFANA_URL=http://localhost:3000 \
    NABD_TEMPORAL_UI_URL=http://localhost:8233 \
    NABD_KAFKA_UI_URL=http://localhost:8090 \
    NABD_DEMO_MODE=false

# The official entrypoint renders /etc/nginx/templates/*.template with envsubst (only defined environment
# variables are substituted, nginx variables such as $uri are left alone) and runs /docker-entrypoint.d/*.sh.
COPY web/nginx/default.conf.template web/nginx/security-headers.inc.template /etc/nginx/templates/
COPY --chmod=0755 web/nginx/40-nabd-config.sh /docker-entrypoint.d/40-nabd-config.sh
COPY --from=build /repo/web/dist /usr/share/nginx/html

# nginx-unprivileged already runs as uid 101 (nginx) and listens on an unprivileged port.
USER 101
EXPOSE 8080
