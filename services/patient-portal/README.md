# patient-portal (S2) — Portail patient REST

Service **REST + OpenAPI 3.1** de Nabd, en **C# / .NET 10** (ASP.NET Core Minimal APIs, EF Core 10).
Il expose le profil et les coordonnées des patients, les praticiens et leurs créneaux, le cycle de vie des
rendez-vous, l'historique des ordonnances, ainsi que les deux ressources d'urgence appelées par l'orchestrateur
(créneau d'urgence, envoi d'ambulance + annulation). Port interne **8083**, base `/api/v1`
(via la passerelle : `http://localhost:8000/api/portal/v1`).

Le contrat [`contracts/openapi/patient-portal.v1.yaml`](../../contracts/openapi/patient-portal.v1.yaml) est la
**source de vérité** : le service le sert tel quel (`GET /openapi/patient-portal.v1.yaml`, interface Scalar sur
`/docs`) et **valide les corps de requête contre ses propres schémas** au démarrage de chaque requête.

## Architecture (hexagonale)

| Projet | Rôle |
|---|---|
| `src/PatientPortal.Domain` | Cœur pur : agrégats (`Slot`, `Appointment`, `Patient`, `AmbulanceDispatch`, `Ambulance`), événements de domaine, et couche application (cas d'utilisation `AppointmentService`, `EmergencyCareService`, `PatientProfileService`, `PortalReadService`, `AmbulanceMissionService` ; ports `IPortalUnitOfWork`, `IPortalQueries`, `IIdGenerator`). Aucune dépendance d'infrastructure ([ADR-001](docs/adr-001-structure-hexagonale.md)). |
| `src/PatientPortal.Infrastructure` | Adaptateurs pilotés : EF Core (PostgreSQL + migrations, SQLite pour les tests), *Transactional Outbox*, relais Kafka (Confluent.Kafka, CloudEvents mode binaire), import du jeu de données, magasin d'idempotence, tâches de fond. |
| `src/PatientPortal.Api` | Adaptateur pilotant HTTP : endpoints, JWT, problem+json (RFC 9457), validation par le contrat, filtre d'idempotence, ETag/If-Match, pagination par curseur, santé, logs JSON, OpenTelemetry. |
| `tests/PatientPortal.Tests` | xUnit v3 (Microsoft Testing Platform) : domaine, persistance SQLite, API (`WebApplicationFactory`), conformité au contrat, intégration (Testcontainers, étiquetés). |

Patrons nommés dans le code : *Aggregate*, *Unit of Work*, *Repository*, *Transactional Outbox*, *Idempotent Receiver*,
*Message Translator* (événement de domaine → CloudEvent), *Optimistic Concurrency* (version = ETag), *CQRS* léger
(lecture sans suivi), *Saga compensation* (annulations idempotentes).

## Garanties principales

- **Double réservation impossible** : jeton de concurrence (`version`) sur le créneau **et** index unique partiel
  `appointments(slot_id) WHERE status = 'BOOKED'` ; deux réservations simultanées → un `201`, les autres `409 SLOT_UNAVAILABLE`.
- **Idempotence** (`Idempotency-Key` obligatoire sur les `POST` de création) : la ressource créée, son événement
  d'outbox et la réponse mémorisée sont validés **dans la même transaction** ; rejeu → la même réponse `201` à l'octet
  près, une seule ligne ; corps différent → `422` ; requête d'origine en cours (verrou consultatif PostgreSQL) → `409`
  ([ADR-003](docs/adr-003-idempotence-transactionnelle.md)).
- **BOLA (OWASP API1)** : un jeton `patient` n'atteint que son `patient_id` (`403` problem+json sinon) ; les rôles
  admis par opération sont ceux de `x-required-roles` ; `/emergency/*` exige le rôle `service` **et** `azp = svc-orchestrator`.
- **Concurrence optimiste** : `ETag` = version (`"3"`), `If-Match` obligatoire sur `PUT`/`PATCH` (`428` absent, `412` périmé).
- **Événements** : outbox transactionnelle → `nabd.portal.appointments.v1` / `nabd.portal.dispatches.v1`, CloudEvents 1.0
  mode binaire (`ce_*`, `traceparent`, `correlationid`), clé = `patientId`, ordre préservé, livraison au moins une fois.

## Lancer les tests localement (sans conteneur)

SDK .NET 10 utilisateur : `%LOCALAPPDATA%\Microsoft\dotnet10\dotnet.exe` (10.0.404, épinglé par `global.json`, qui
active aussi le mode *Microsoft Testing Platform* de `dotnet test`).

```bash
cd services/patient-portal
DOTNET=~/AppData/Local/Microsoft/dotnet10/dotnet.exe
$DOTNET test --solution PatientPortal.slnx
# exclure explicitement les tests d'intégration (déjà ignorés sans NABD_RUN_INTEGRATION=1) :
tests/PatientPortal.Tests/bin/Debug/net10.0/PatientPortal.Tests.exe -trait- "Category=Integration"
# phase conteneur (Docker disponible) : NABD_RUN_INTEGRATION=1 puis -trait "Category=Integration"
```

Les tests d'API démarrent la vraie application en mémoire (environnement `Testing`, SQLite partagé en mémoire initialisé
depuis `contracts/seed/seed-data.yaml`, horloge figée au jour J 10:00 UTC, clé JWT de test).

### Test de contrat (Schemathesis)

```bash
DOTNET=~/AppData/Local/Microsoft/dotnet10/dotnet.exe services/patient-portal/scripts/contract-test.sh
```

Le script démarre l'API en environnement `Testing`, fabrique un jeton (`scripts/mint_test_token.py`) et lance
`uvx schemathesis run … --checks all`. Résultat de référence (Schemathesis 4.33.4, 14/14 opérations, phases
exemples, couverture, fuzzing et *stateful*) : **aucune erreur 5xx, aucun écart de schéma, d'en-tête ou de type de
contenu**. Restent 11 signalements heuristiques attendus, imposés par le contrat : `428` quand `If-Match` manque
(ST203 attend 400), `412` pour l'ETag d'exemple `"3"`, `422` pour la clé d'idempotence d'exemple réutilisée avec un
autre corps, et `400` pour un curseur opaque fabriqué (ST202).

## Exécuter le service

- **Compose** (phase conteneur) : `docker compose -f deploy/compose/compose.yaml --profile apps up -d patient-portal`.
- **Local sans PostgreSQL** (comme le test de contrat) :
  `ASPNETCORE_ENVIRONMENT=Testing Database__Provider=Sqlite ConnectionStrings__Portal="Data Source=portal;Mode=Memory;Cache=Shared" Auth__TestSigningKey=… dotnet run --project src/PatientPortal.Api`.
- Au démarrage : migration EF Core (PostgreSQL) ou création du schéma (SQLite), puis import idempotent du jeu de
  données (une ligne déjà présente n'est jamais modifiée ; les créneaux sont datés relativement au jour du premier chargement).
- Disponibilités glissantes : au démarrage puis toutes les 6 h, chaque praticien reçoit des créneaux libres de 30 min
  sur les 14 prochains jours, heure de Tunis (lundi–vendredi 09:00–12:00 et 14:00–16:00, samedi 09:00–12:00 ;
  présentiel et téléconsultation en alternance si le praticien l'accepte). Un créneau existant, quel que soit son
  statut, n'est jamais modifié ni chevauché ; l'identifiant dérive du praticien et de l'heure, ce qui empêche deux
  réplicas de créer le même créneau. Sans cela, le jeu de données ne laissait plus rien à réserver après quelques jours.

## Variables d'environnement

| Variable | Défaut local | Rôle |
|---|---|---|
| `ASPNETCORE_HTTP_PORTS` / `ASPNETCORE_URLS` | `8083` / — | Port ou adresse d'écoute ; l'image fixe `ASPNETCORE_HTTP_PORTS=8083`, compose ne le redéfinit pas. |
| `ConnectionStrings__Portal` | `Host=localhost;Port=5432;Database=portal;Username=portal` | Base PostgreSQL (compose : mot de passe `PORTAL_DB_PASSWORD`). |
| `Database__Provider` | `Postgres` | `Postgres` ou `Sqlite` — `Sqlite` est refusé au démarrage hors de l'environnement `Testing`. |
| `KAFKA_BOOTSTRAP` | `localhost:9094` | Courtier Kafka (compose : `kafka:9092`). |
| `KEYCLOAK_ISSUER` | `http://localhost:8000/auth/realms/nabd` | Émetteur attendu des jetons. |
| `KEYCLOAK_JWKS_URL` | `http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs` | Clés de signature (compose : réseau interne). |
| `KEYCLOAK_AUDIENCE` | `nabd-api` | Audience attendue. |
| `SEED_DATA_PATH` | `<app>/seed/seed-data.yaml` | Jeu de données partagé (copié dans l'image). |
| `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_PROTOCOL`, `OTEL_SDK_DISABLED`… | — | OpenTelemetry standard ; collecteur absent = télémétrie perdue, jamais d'erreur. |
| `Portal__Emergency__AllowedClients` | `svc-orchestrator` | Comptes de service admis sur `/emergency/*` (liste séparée par des virgules). |
| `Portal__Emergency__SlotSearchWindowMinutes` | `60` | Fenêtre de recherche d'un créneau d'urgence avant création à la volée. |
| `Portal__Outbox__Enabled` / `__BatchSize` / `__PollIntervalMilliseconds` / `__MaxBackoffSeconds` / `__MaxAttempts` / `__PublishedRetentionHours` | `true` / `50` / `500` / `60` / `10` / `168` | Relais de l'outbox (ordre garanti par clé patientId : un message en échec ne bloque que les événements de son patient ; après `MaxAttempts` échecs il est mis de côté — `parked_at` — pour un opérateur) et purge horaire des lignes publiées au-delà de la rétention. `Enabled=false` coupe relais et purge. |
| `Portal__Ambulance__SimulateMissions` / `__OnSceneMinutes` / `__TickSeconds` | `true` / `20` / `30` | Progression simulée des missions (la flotte fictive libère ses ambulances). |
| `Portal__Availability__Enabled` / `__HorizonDays` / `__PeriodHours` / `__TimeZone` | `true` / `14` / `6` / `Africa/Tunis` | Disponibilités glissantes (créneaux ordinaires générés depuis le modèle hebdomadaire). |
| `Auth__TestSigningKey` | — | **Uniquement** en environnement `Testing` (décision R4) ; le service refuse de démarrer sinon. |

Aucune variable supplémentaire n'est requise par rapport au bloc `patient-portal` de `deploy/compose/compose.yaml`.

## Points d'exploitation

- `GET /health/live` (processus), `GET /health/ready` (base de données) — anonymes, utilisés par le healthcheck compose (`curl`).
- Logs JSON une ligne par événement : `timestamp, level, service, trace_id, span_id, correlation_id, message` (+ `category`, `exception`) ;
  `correlation_id` = `X-Correlation-Id`, sinon `X-Request-Id` (passerelle), sinon l'identifiant de trace ; jamais de jeton ni de nom complet.
- Arrêt gracieux (20 s) : le relais d'outbox s'arrête proprement, le producteur Kafka vide sa file.

## Ce qui ne tourne qu'en phase conteneur

- `tests/…/Integration/PostgresConcurrencyTests` (PostgreSQL 18 via Testcontainers : migrations, réservations réellement
  parallèles, verrou consultatif « requête en cours ») et `KafkaPublishingTests` (Kafka 4.4 : en-têtes CloudEvents).
  Étiquetés `Category=Integration`, ignorés sauf si `NABD_RUN_INTEGRATION=1`.
- Construction de l'image (`docker build -f services/patient-portal/Dockerfile .`) et healthcheck compose
  ([ADR-002](docs/adr-002-image-conteneur.md)).

## Décisions

- [ADR-001 — Structure hexagonale en trois projets](docs/adr-001-structure-hexagonale.md)
- [ADR-002 — Image conteneur noble + curl plutôt que chiseled](docs/adr-002-image-conteneur.md)
- [ADR-003 — Idempotence transactionnelle](docs/adr-003-idempotence-transactionnelle.md)
- [ADR-004 — Validation des requêtes par les schémas du contrat](docs/adr-004-validation-par-le-contrat.md)
