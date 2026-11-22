# telemetry — S4 (Go 1.27, gRPC)

Service d'**ingestion IoT temps réel** de Nabd : il reçoit les flux bidirectionnels des capteurs à domicile, calcule
le score **NEWS2** exactement selon la table du Royal College of Physicians (2017), détecte les **chutes**, lève des
**alertes** anti-rebond (persistance N = 3, hystérésis 5 %) et les publie sur Kafka (CloudEvents 1.0) ; il expose
les constantes en direct et les alertes aux soignants. Aucun LLM dans le chemin d'alerte (règles déterministes).

## Protocoles

| Interface | Détail |
|---|---|
| gRPC `:9090` | `nabd.telemetry.v1.DeviceGateway/Connect` (bidirectionnel, capteurs), `MonitoringService` (`WatchVitals`, `GetVitalsWindow`), `AlertService` (`SubscribeAlerts`, `AcknowledgeAlert`, `ListAlerts`), `grpc.health.v1.Health`, réflexion. Contrat : `contracts/proto/nabd/telemetry/v1/telemetry.proto`. Validation **protovalidate** ; erreurs `google.rpc.Status` avec `ErrorInfo` (domaine `telemetry.nabd.tn`) et `BadRequest`. |
| HTTP `:8084` | `GET /health/live`, `GET /health/ready` (base de données requise ; Kafka signalé, mode dégradé), `GET /metrics` (Prometheus). |
| Kafka | `nabd.telemetry.alerts.v1` : `tn.nabd.telemetry.alert.raised.v1` / `alert.acknowledged.v1` (JSON conforme à `contracts/jsonschema`, via **outbox transactionnelle**) ; `nabd.telemetry.vitals.v1` : `VitalsBatchEvent` Protobuf toutes les 5 s par patient. Mode binaire `ce_*`, clé = `patientId`, `correlationid` = `alertId` (ou `batch_id`), `traceparent`. Toute alerte est publiée avec son risque (décision R10). |

## Architecture (hexagonale)

```
cmd/telemetry            racine de composition, arrêt gracieux, sous-commande healthcheck
internal/domain          langage métier (LOINC/UCUM, NEWS2, alertes)                       — pur
internal/news2           score NEWS2 (échelles SpO2 1 et 2, bandes, règle du paramètre à 3) — pur
internal/fall            automate de chute à 3 phases + fenêtre d'annulation               — pur
internal/rules           moteur de règles : constats, persistance, épisodes, hystérésis     — pur
internal/app             cas d'usage + ports (Store, Publisher, EventFactory, Metrics) ;
                         Aggregator (ticks), Idempotent Receiver, Publish-Subscribe Channel,
                         Transactional Outbox + Polling Publisher
internal/stream          adaptateur gRPC (intercepteurs JWT / protovalidate / récupération de panique)
internal/protomap        correspondance domaine ↔ Protobuf
internal/store           adaptateurs mémoire et PostgreSQL (pgx, migrations SQL embarquées)
internal/kafka           CloudEvents + producteur franz-go
internal/auth            validation JWT Keycloak (JWKS) et politique d'autorisation
internal/httpapi         sondes et métriques
internal/platform        configuration, données de référence, logs JSON, OpenTelemetry
gen/                     code généré par Buf depuis contracts/proto (versionné)
```

Décisions : [ADR 001 — moteur de règles](docs/adr-001-moteur-de-regles-par-episode.md),
[ADR 002 — session de capteur](docs/adr-002-session-capteur-resiliente.md),
[ADR 003 — outbox des alertes](docs/adr-003-outbox-transactionnelle-des-alertes.md).

## Sécurité

- Capteurs : jeton de compte de service (`client_credentials`) avec le rôle `service` et `azp` ∈ `DEVICE_CLIENT_IDS`
  (par défaut `svc-simulator`) ; le capteur doit être apparié au patient (`devices` du jeu de données), sinon
  `PERMISSION_DENIED`.
- `MonitoringService` / `AlertService` : rôles `medecin`, `infirmier`, `admin`, `service` (tous les patients) ;
  `patient` limité à ses propres données (revendication `patient_id`, contrôle BOLA). Acquittement : soignants et
  comptes de service ; un utilisateur n'acquitte que sous son propre compte (`preferred_username`).
- Jeton validé localement : signature (JWKS), émetteur, audience `nabd-api`, expiration. Aucun jeton ni nom de
  patient n'est journalisé.

## Variables d'environnement

| Variable | Défaut (exécution locale) | Rôle |
|---|---|---|
| `GRPC_PORT` / `HTTP_PORT` | `9090` / `8084` | Ports |
| `DATABASE_URL` | *(vide → stockage en mémoire)* | PostgreSQL (`postgres://telemetry:…@postgres:5432/telemetry`) |
| `KAFKA_BOOTSTRAP` | *(vide → pas de publication, outbox conservée)* | Courtiers Kafka |
| `KEYCLOAK_ISSUER` | `http://localhost:8000/auth/realms/nabd` | Émetteur attendu |
| `KEYCLOAK_JWKS_URL` | `http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs` | Clés de signature |
| `KEYCLOAK_AUDIENCE` | `nabd-api` | Audience attendue |
| `SEED_DATA_PATH` | `/app/seed-data.yaml` | Jeu de données (appariement capteurs, échelle SpO2, règles d'alerte) |
| `DEVICE_CLIENT_IDS` | `svc-simulator` | Comptes de service autorisés comme capteurs *(absente du compose : défaut suffisant)* |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `VITALS_BATCH_INTERVAL` / `VITALS_RETENTION` / `SHUTDOWN_TIMEOUT` | `5s` / `24h` / `10s` | Réglages *(facultatifs, absents du compose)* |
| `OTEL_*` | standard | Traces/métriques OTLP ; un collecteur absent n'empêche jamais le démarrage |

## Tests

```bash
cd services/telemetry
go vet ./...
go test ./...                       # tests unitaires et en processus (gRPC via bufconn)
go test -tags integration ./...     # phase conteneurs : PostgreSQL (DATABASE_URL) et Kafka (KAFKA_BOOTSTRAP)
```

Points couverts : chaque ligne de la table NEWS2 (échelles 1 et 2), bandes et score partiel ; automate de chute
(chute confirmée, mouvement ou annulation dans la fenêtre) ; un échantillon aberrant isolé ne lève aucune alerte,
trois consécutifs en lèvent une seule ; déconnexion / reconnexion avec renvoi des mesures → pas de panique, pas
d'alerte en double ; `IncreaseSamplingRate` dès que le risque confirmé atteint MEDIUM ; charge utile Kafka identique à
l'exemple du contrat et valide contre le JSON Schema ; suite de contrat du port `Store` (mémoire ; PostgreSQL en
phase conteneurs).

**Phase conteneurs uniquement** : `internal/store/postgres_integration_test.go` (PostgreSQL réel) et
`internal/kafka/producer_integration_test.go` (Kafka réel), étiquette de build `integration` ; construction de
l'image (`docker build -f services/telemetry/Dockerfile .`, cible `test` pour lancer les tests dans Docker).

## Régénérer le code gRPC

```bash
cd services/telemetry
npx --yes @bufbuild/buf@1.75.0 generate ../../contracts/proto --template buf.gen.yaml \
  --path ../../contracts/proto/nabd/telemetry --path ../../contracts/proto/nabd/events
```
