# syntax=docker/dockerfile:1
# patient-portal (S2) — REST + OpenAPI 3.1, .NET 10.
# Build context = repository root (reads contracts/): docker build -f services/patient-portal/Dockerfile .
# Runtime image: aspnet noble + curl, because the compose healthcheck runs `curl -fsS /health/ready` and the chiseled
# images ship no shell tools (ADR-002). Non-root user `app` (UID 1654, provided by the base image).

FROM mcr.microsoft.com/dotnet/sdk:10.0.404-noble AS build
WORKDIR /src

# 1. Restore from the committed lock files only (layer cached while dependencies do not change).
COPY services/patient-portal/global.json services/patient-portal/nuget.config services/patient-portal/Directory.Build.props services/patient-portal/Directory.Packages.props services/patient-portal/
COPY services/patient-portal/src/PatientPortal.Domain/PatientPortal.Domain.csproj services/patient-portal/src/PatientPortal.Domain/packages.lock.json services/patient-portal/src/PatientPortal.Domain/
COPY services/patient-portal/src/PatientPortal.Infrastructure/PatientPortal.Infrastructure.csproj services/patient-portal/src/PatientPortal.Infrastructure/packages.lock.json services/patient-portal/src/PatientPortal.Infrastructure/
COPY services/patient-portal/src/PatientPortal.Api/PatientPortal.Api.csproj services/patient-portal/src/PatientPortal.Api/packages.lock.json services/patient-portal/src/PatientPortal.Api/
RUN dotnet restore services/patient-portal/src/PatientPortal.Api/PatientPortal.Api.csproj --locked-mode -p:ContinuousIntegrationBuild=true

# 2. Contracts (single source of truth, copied into the image by the Api project) and sources.
COPY contracts/openapi/patient-portal.v1.yaml contracts/openapi/
COPY contracts/seed/seed-data.yaml contracts/seed/
COPY services/patient-portal/src services/patient-portal/src
RUN dotnet publish services/patient-portal/src/PatientPortal.Api/PatientPortal.Api.csproj \
      -c Release -o /app --no-restore -p:ContinuousIntegrationBuild=true -p:UseAppHost=false \
 # Native libraries (librdkafka, SQLite) ship for every OS: keep glibc Linux x64/arm64 (the noble base) only.
 && find /app/runtimes -mindepth 1 -maxdepth 1 ! -name 'linux-x64' ! -name 'linux-arm64' -exec rm -rf {} +

FROM mcr.microsoft.com/dotnet/aspnet:10.0.15-noble AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app .

ENV ASPNETCORE_HTTP_PORTS=8083 \
    SEED_DATA_PATH=/app/seed/seed-data.yaml \
    DOTNET_gcServer=0 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1

EXPOSE 8083
USER $APP_UID
ENTRYPOINT ["dotnet", "PatientPortal.Api.dll"]
