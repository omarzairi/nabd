# syntax=docker/dockerfile:1
# device-simulator (S9, Rust) — build context = repository root (reads contracts/).
#   docker build -f services/device-simulator/Dockerfile -t nabd/device-simulator:dev .
#   docker build -f services/device-simulator/Dockerfile --target test .     # tests inside Docker

FROM rust:1.100.1-slim-trixie AS build
WORKDIR /repo/services/device-simulator
# protoc is vendored (protoc-bin-vendored); TLS is not needed (internal HTTP only).
COPY contracts/proto/ /repo/contracts/proto/
COPY contracts/seed/ /repo/contracts/seed/
COPY services/device-simulator/ ./
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/repo/services/device-simulator/target \
    cargo build --release --locked && cp target/release/device-simulator /device-simulator

FROM build AS test
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    cargo test --locked && cargo clippy --locked --all-targets -- -D warnings

# Distroless with glibc, non-root (uid 65532). No shell: the health check uses `device-simulator healthcheck <url>`.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2
WORKDIR /app
COPY --from=build /device-simulator /app/device-simulator
COPY contracts/seed/seed-data.yaml /app/seed-data.yaml
COPY services/device-simulator/scenarios/ /app/scenarios/
ENV SEED_DATA_PATH=/app/seed-data.yaml \
    SCENARIOS_DIR=/app/scenarios
USER 65532:65532
EXPOSE 8088
ENTRYPOINT ["/app/device-simulator"]
