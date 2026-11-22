# syntax=docker/dockerfile:1
# integration-hub (S5) — Kotlin / Spring Boot 4.1 / Apache Camel 4.22 / HAPI FHIR R5.
# Build context = repository root (the build reads contracts/):
#   docker build -f services/integration-hub/Dockerfile -t nabd/integration-hub:dev .

# ---------------------------------------------------------------------------------------------------------------------
# Stage 1 — build the executable jar (code generation from contracts/proto and contracts/wsdl included).
# ---------------------------------------------------------------------------------------------------------------------
FROM eclipse-temurin:25.0.5.1_2-jdk-noble AS build
WORKDIR /workspace

# Gradle wrapper and build scripts first: the dependency layer is reused while only sources change.
COPY services/integration-hub/gradlew services/integration-hub/settings.gradle.kts services/integration-hub/build.gradle.kts \
     services/integration-hub/gradle.lockfile services/integration-hub/
COPY services/integration-hub/gradle services/integration-hub/gradle
COPY contracts/proto contracts/proto
COPY contracts/wsdl contracts/wsdl
RUN cd services/integration-hub && chmod +x gradlew && ./gradlew --no-daemon --console=plain dependencies > /dev/null

COPY services/integration-hub/src services/integration-hub/src
RUN cd services/integration-hub && ./gradlew --no-daemon --console=plain bootJar -x test

# OpenTelemetry Java agent (zero-code instrumentation: HTTP server, gRPC, Camel, JDK HttpClient, logback MDC).
ADD --checksum=sha256:da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d \
    https://repo1.maven.org/maven2/io/opentelemetry/javaagent/opentelemetry-javaagent/2.34.0/opentelemetry-javaagent-2.34.0.jar \
    /workspace/opentelemetry-javaagent.jar

# ---------------------------------------------------------------------------------------------------------------------
# Stage 2 — runtime: JRE only, non-root user.
# ---------------------------------------------------------------------------------------------------------------------
FROM eclipse-temurin:25.0.5.1_2-jre-noble AS runtime

# curl is used by the compose healthcheck (GET /health/ready).
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 nabd \
    && useradd --system --uid 10001 --gid nabd --home-dir /app --shell /usr/sbin/nologin nabd

WORKDIR /app
COPY --from=build --chown=10001:10001 /workspace/services/integration-hub/build/libs/integration-hub.jar /app/integration-hub.jar
COPY --from=build --chown=10001:10001 --chmod=0444 /workspace/opentelemetry-javaagent.jar /app/opentelemetry-javaagent.jar
# Shared reference data (patient directory): SEED_DATA_PATH defaults to this file.
COPY --chown=10001:10001 contracts/seed/seed-data.yaml /app/seed/seed-data.yaml

ENV SERVER_PORT=8082 \
    GRPC_PORT=9082 \
    SEED_DATA_PATH=/app/seed/seed-data.yaml \
    OTEL_SERVICE_NAME=integration-hub

USER 10001:10001
EXPOSE 8082 9082

# The agent is passed on the command line (not in JAVA_TOOL_OPTIONS, which compose overrides with the heap setting).
# With OTEL_SDK_DISABLED=true or without a collector the service keeps running: export failures are only logged.
ENTRYPOINT ["java", "-javaagent:/app/opentelemetry-javaagent.jar", "-jar", "/app/integration-hub.jar"]
