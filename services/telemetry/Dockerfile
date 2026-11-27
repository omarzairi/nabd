# syntax=docker/dockerfile:1
# telemetry (S4, Go) — build context = repository root (reads contracts/).
#   docker build -f services/telemetry/Dockerfile -t nabd/telemetry:dev .
#   docker build -f services/telemetry/Dockerfile --target test .     # unit tests inside Docker

FROM golang:1.27.4-alpine3.24 AS build
WORKDIR /repo/services/telemetry
COPY services/telemetry/go.mod services/telemetry/go.sum ./
RUN --mount=type=cache,target=/root/go/pkg/mod go mod download
COPY services/telemetry/ ./
COPY contracts/ /repo/contracts/
RUN --mount=type=cache,target=/root/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/telemetry ./cmd/telemetry

FROM build AS test
RUN --mount=type=cache,target=/root/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go test ./...

# Distroless static, non-root (uid 65532). No shell: the health check uses `telemetry healthcheck <url>`.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
WORKDIR /app
COPY --from=build /out/telemetry /app/telemetry
COPY contracts/seed/seed-data.yaml /app/seed-data.yaml
ENV SEED_DATA_PATH=/app/seed-data.yaml \
    GOMEMLIMIT=100MiB
USER 65532:65532
EXPOSE 9090 8084
ENTRYPOINT ["/app/telemetry"]
