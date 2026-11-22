# syntax=docker/dockerfile:1.12
# =====================================================================================================================
# Nabd — clinical-dashboard (S3, TypeScript, GraphQL Yoga). Build context = repository root (reads contracts/):
#   docker build -f services/clinical-dashboard/Dockerfile -t nabd/clinical-dashboard:dev .
# Generated code (GraphQL resolver types, OpenAPI types, protobuf-es) is committed: no network access to the Buf
# Schema Registry is needed here. The contract SDL is copied as is and read at runtime (SCHEMA_PATH).
# =====================================================================================================================
ARG NODE_IMAGE=node:24.22.3-alpine3.24

# --- Build: install with the lockfile, compile TypeScript, keep production dependencies only ------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY services/clinical-dashboard/package.json services/clinical-dashboard/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY services/clinical-dashboard/tsconfig.json services/clinical-dashboard/tsconfig.build.json ./
COPY services/clinical-dashboard/src ./src
RUN npm run build \
 && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

# --- Runtime: non-root, contracts beside the application -------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
# curl: used by the compose health check (`curl -fsS http://127.0.0.1:4000/health/ready`).
RUN apk add --no-cache curl
ENV NODE_ENV=production \
    PORT=4000 \
    SCHEMA_PATH=/app/contracts/graphql/clinical-dashboard.graphql \
    SEED_DATA_PATH=/app/contracts/seed/seed-data.yaml \
    EVENT_SCHEMAS_PATH=/app/contracts/jsonschema
WORKDIR /app/service
COPY contracts/graphql/clinical-dashboard.graphql /app/contracts/graphql/
COPY contracts/seed/seed-data.yaml /app/contracts/seed/
COPY contracts/jsonschema/*.schema.json /app/contracts/jsonschema/
COPY --from=build /build/package.json ./
COPY --from=build /build/node_modules ./node_modules
COPY --from=build /build/dist ./dist
# Unprivileged user of the official image (uid 1000); files stay owned by root, read-only for the process.
USER node
EXPOSE 4000
STOPSIGNAL SIGTERM
# Heap capped below the 256 MiB container limit (native memory: gRPC/HTTP buffers, Kafka client).
CMD ["node", "--max-old-space-size=160", "--import", "./dist/observability/otel.js", "dist/main.js"]
