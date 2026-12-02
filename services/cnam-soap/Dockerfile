# syntax=docker/dockerfile:1
# =====================================================================================================================
# cnam-soap (S1) — SOAP 1.1/1.2 legacy CNAM + DPI service (Java 25, Spring Boot 4.1, Spring-WS 5).
# Build context = repository root (the contract WSDL/XSD and the seed are read from contracts/):
#   docker build -f services/cnam-soap/Dockerfile -t nabd/cnam-soap:dev .
# The build stage runs the unit and in-process test suite (./mvnw verify); Testcontainers tests (tag "integration")
# run separately with ./mvnw verify -Pintegration on a host with Docker.
# =====================================================================================================================

FROM eclipse-temurin:26.0.2.1_1-jdk-noble AS build
# Without unzip the Maven wrapper silently fetches the .tar.gz distribution, whose SHA-256 is not the pinned one.
RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace

# Maven wrapper and POM first: the dependency layer is cached until pom.xml changes.
COPY services/cnam-soap/mvnw services/cnam-soap/pom.xml services/cnam-soap/
COPY services/cnam-soap/.mvn services/cnam-soap/.mvn
WORKDIR /workspace/services/cnam-soap
RUN --mount=type=cache,target=/root/.m2 chmod +x mvnw && ./mvnw -B -ntp dependency:go-offline

# Contract (JAXB generation, served WSDL/XSD, examples used by the tests), seed and sources.
COPY contracts/wsdl /workspace/contracts/wsdl
COPY contracts/seed /workspace/contracts/seed
COPY services/cnam-soap/src src
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -ntp verify

# ---------------------------------------------------------------------------------------------------------------------
FROM eclipse-temurin:26.0.2.1_1-jre-noble

# curl: compose health check (GET /health/ready). Non-root runtime user.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 cnam \
    && useradd --system --uid 10001 --gid cnam --home-dir /app --shell /usr/sbin/nologin cnam

WORKDIR /app
COPY --from=build /workspace/services/cnam-soap/target/cnam-soap.jar /app/cnam-soap.jar
COPY --from=build /workspace/services/cnam-soap/target/agent/opentelemetry-javaagent.jar /app/opentelemetry-javaagent.jar
COPY contracts/seed/seed-data.yaml /app/seed/seed-data.yaml

ENV SERVER_PORT=8081 \
    SEED_DATA_PATH=/app/seed/seed-data.yaml \
    OTEL_SERVICE_NAME=cnam-soap \
    OTEL_JAVAAGENT_LOGGING=application

USER 10001:10001
EXPOSE 8081

# JAVA_TOOL_OPTIONS (compose: -XX:MaxRAMPercentage=75) is read by the JVM itself; the OpenTelemetry agent reads the
# standard OTEL_* variables and never prevents start-up when the collector is unreachable.
ENTRYPOINT ["java", "-javaagent:/app/opentelemetry-javaagent.jar", "-jar", "/app/cnam-soap.jar"]
