# care-orchestrator (S6) — worker Temporal + consommateurs Kafka dans un seul binaire statique.
# Contexte de build = racine du dépôt :
#   docker build -f services/care-orchestrator/Dockerfile -t nabd/care-orchestrator:dev .

# --- Étape 1 : compilation -------------------------------------------------------------------------
FROM golang:1.27.4-alpine3.24 AS build
WORKDIR /src/services/care-orchestrator

# Couche de dépendances mise en cache tant que go.mod / go.sum ne changent pas.
COPY services/care-orchestrator/go.mod services/care-orchestrator/go.sum ./
RUN go mod download

# Le code généré (gen/) est versionné : aucun générateur n'est nécessaire au build.
COPY services/care-orchestrator/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/care-orchestrator ./cmd/care-orchestrator

# --- Étape 2 : image d'exécution minimale, utilisateur non privilégié ------------------------------
FROM alpine:3.24.4
RUN addgroup -S -g 10001 nabd && adduser -S -D -H -u 10001 -G nabd nabd
WORKDIR /app
COPY --from=build /out/care-orchestrator /app/care-orchestrator
# Jeu de données de référence (règles de déclenchement R10, actes facturés) — lu au démarrage.
COPY contracts/seed/seed-data.yaml /app/seed/seed-data.yaml

ENV SEED_DATA_PATH=/app/seed/seed-data.yaml \
    HTTP_PORT=8085 \
    GOMEMLIMIT=100MiB
USER 10001:10001
EXPOSE 8085
# Le healthcheck est défini dans compose : `/app/care-orchestrator healthcheck http://127.0.0.1:8085/health/ready`.
ENTRYPOINT ["/app/care-orchestrator"]
