# `clinical-dashboard` — tableau de bord médical (S3)

Service **GraphQL** de Nabd destiné aux soignants (spécification §6.3) : vue 360° d'un patient en **une seule
requête**, filtrage dynamique et pagination Relay, historique de soins agrégé à la demande, fiches d'intervention
d'urgence avec l'étape courante du processus, abonnements temps réel en **SSE**. TypeScript (Node.js LTS), GraphQL
Yoga 6, graphql-js 17.

- Contrat (source de vérité, lu à l'exécution) : `contracts/graphql/clinical-dashboard.graphql`
- Point d'accès : `http://clinical-dashboard:4000/graphql` (via la passerelle : `http://localhost:8000/api/graphql`)
- Événements : AsyncAPI `contracts/asyncapi/nabd-events.v1.yaml` (consommateur `clinical-dashboard`, producteur des
  commandes `nabd.care.commands.v1`)

## Architecture (hexagonale, CQRS)

```
                 ┌──────────────── GraphQL Yoga (/graphql, SSE) ────────────────┐
  JWT Keycloak → │ @auth · BOLA · profondeur 8 · coût · documents persistés     │
                 │ résolveurs → DataLoaders (1 appel par source et par lot)     │
                 └───────┬───────────────┬──────────────┬──────────────┬───────┘
     application/       │ PatientDirectory│ CareHistory  │ Intervention │
     (cas d'usage)      │                 │              │ Commands     │
                 ┌──────▼─────┐  ┌────────▼───┐  ┌───────▼────┐  ┌──────▼──────────────┐
     ports  →    │ ReadModel  │  │ PortalPort │  │ Telemetry  │  │ HubPort  │ Command  │
                 │ Repository │  │ REST       │  │ gRPC       │  │ FHIR     │ Publisher│
                 └──▲─────▲───┘  └────────────┘  └────────────┘  └──────────┴──────────┘
                    │     └─ projections (Idempotent Consumer sur ce_id) ← MessageProcessor
   PostgreSQL / mémoire        (CloudEvents binaire → JSON Schema → tentatives → Dead Letter Channel) ← Kafka
```

| Dossier | Rôle |
|---|---|
| `src/domain/` | Modèle pur : projection du processus d'intervention, agrégation de l'historique, filtres et curseurs, NEWS2. |
| `src/application/` | Ports et cas d'usage (répertoire patients, historique, commandes médecin). |
| `src/schema/`, `src/resolvers/`, `src/loaders/` | SDL chargé depuis `SCHEMA_PATH`, scalaires, directive `@auth`, résolveurs typés (GraphQL Code Generator), DataLoaders. |
| `src/readmodel/` | Projections CQRS, adaptateurs mémoire et PostgreSQL (`pg`, migrations au démarrage). |
| `src/datasources/{portal,telemetry,hub}` | Adaptateurs : portail REST (openapi-fetch), télémétrie gRPC (Connect + protobuf-es), médiation CNAM REST/FHIR ; jeton `svc-dashboard` (client credentials). |
| `src/messaging/` | CloudEvents, validation JSON Schema (Ajv), retries + DLQ, client Kafka `@platformatic/kafka` (ADR-001). |
| `src/subscriptions/` | Pub/sub en mémoire (SSE), flux de constantes `WatchVitals` partagé par patient. |
| `src/http/`, `src/observability/` | Serveur HTTP, sondes, limites de requêtes, logs JSON, OpenTelemetry. |

Patterns nommés dans le code : *API Composition*, *CQRS read model*, *Event-Carried State Transfer*,
*Idempotent Consumer*, *Dead Letter Channel*, *Message Translator*, *Anti-Corruption Layer* (mapping FHIR → modèle),
*Publish-Subscribe*.

### Choix notables

- **Lots** : les contrats du portail, de la télémétrie et du hub n'ont pas de point d'accès « par lot » ; chaque
  lot DataLoader appelle **une fois** le port de la source, et l'adaptateur répartit les appels avec une concurrence
  bornée. Le test « 6 patients → 1 appel par source » le démontre.
- **Données partielles** : une source amont indisponible donne des champs à `null` / listes vides et une erreur
  `UPSTREAM_UNAVAILABLE` (`extensions.datasource`) ; l'identité retombe sur la copie du modèle de lecture.
  `careHistory` échoue en `UPSTREAM_UNAVAILABLE` si le hub est indisponible (montants non nuls dans le contrat).
- **Autorisation** : sans `@auth`, MEDECIN / INFIRMIER / ADMIN ; un jeton **patient** n'accède qu'à `patient(id)`,
  `careHistory(patientId)`, `alertRaised(patientId)`, `vitalsUpdated(patientId)` pour **son** `patient_id`
  (sinon `FORBIDDEN`, OWASP API1). `@auth` sur un champ masque la valeur (`null`). `publishInterventionSheet` : rôle
  `service` **et** `azp = svc-orchestrator`.
- **`riskLevel`** : bande NEWS2 courante, valeur vivante de la télémétrie (filtre évalué via le même lot DataLoader).
- **`vitalsUpdated`** : alimenté par le flux gRPC `WatchVitals` (le dashboard n'est pas consommateur déclaré de
  `nabd.telemetry.vitals.v1` dans l'AsyncAPI), un seul flux amont par patient quel que soit le nombre d'abonnés.
- **Pré-alertes IA** (`nabd.ai.anomalies.v1`) : projetées dans la table `anomalies` ; le SDL ne les expose pas encore.
- **Commandes idempotentes** : le `ce_id` d'une commande (acquittement, fausse alerte) est un UUIDv5 dérivé de
  (intervention, commande, médecin, `x-correlation-id` de la requête) ; une requête rejouée par le client avec le même
  `x-correlation-id` réémet le même `ce_id`. L'orchestrateur doit dédupliquer sur `ce_id` (consommateur idempotent)
  et ses signaux Temporal d'acquittement / de fausse alerte sont sans effet s'ils sont reçus deux fois. La trace locale
  (acquittement, motif) est écrite au mieux après la publication ; l'état de référence revient par `intervention.*`.
- **Consommation Kafka** : seules les erreurs déterministes (enveloppe invalide, schéma, erreur de projection sur la
  donnée) vont en DLQ ; une panne d'infrastructure (PostgreSQL injoignable, délai) laisse l'enregistrement non
  acquitté et le rejoue avec attente exponentielle ; un flux mort est rouvert automatiquement.

## Tests locaux (sans conteneur)

Prérequis : Node.js 22 (machine de développement) ; npm.

```bash
cd services/clinical-dashboard
npm ci
npm run typecheck      # tsc strict (sources + tests)
npm test               # Vitest : unitaires + GraphQL en processus (yoga.fetch), aucun réseau
npm run build          # dist/
```

`npm test` exécute notamment : batching DataLoader (6 patients → 1 appel par source), filtres et curseurs Relay,
limite de profondeur 8 et de coût, `FORBIDDEN` pour un patient qui lit un autre patient, publication de fiche
réservée à `svc-orchestrator`, projection idempotente sur `ce_id` rejoué, abonnements SSE (`interventionUpdated` à
chaque changement d'étape, rien sur un rejeu), DLQ après tentatives bornées, conformité des événements aux JSON
Schemas du contrat.

Exécution locale sans PostgreSQL ni Kafka (modèle de lecture en mémoire, commandes seulement journalisées) :

```bash
npm run build && OTEL_SDK_DISABLED=true node dist/main.js
curl http://localhost:4000/health/ready
```

### Phase conteneurs uniquement

Ces tests démarrent des conteneurs (Testcontainers) et ne font **pas** partie de `npm test` :

```bash
npm run test:int       # *.int.test.ts — Node.js ≥ 22.22 (exigence de @platformatic/kafka)
```

- `test/readmodel/postgres-repository.int.test.ts` : contrat du dépôt sur PostgreSQL 18 + `ce_id` rejoué en
  concurrence (une seule application).
- `test/messaging/kafka.int.test.ts` : aller-retour Kafka réel (`apache/kafka-native:4.4.0`) — projection unique
  malgré la relivraison, message non conforme vers `nabd.telemetry.alerts.v1.dlq.clinical-dashboard`.
- Construction de l'image (`docker build -f services/clinical-dashboard/Dockerfile .`) et parcours de bout en bout
  via la passerelle.

## Code généré (versionné)

| Commande | Sortie |
|---|---|
| `npm run generate:graphql` | `src/generated/graphql.ts` (types des résolveurs, GraphQL Code Generator) |
| `npm run generate:openapi` | `src/generated/portal-api.ts`, `src/generated/hub-api.ts` (openapi-typescript) |
| `npm run generate:proto` | `src/gen/**` (protobuf-es via `buf generate`, module `contracts/proto`) |
| `npm run check:generated` | régénère tout et échoue si le code versionné diffère (CI) |

Le code est versionné pour que la construction de l'image ne dépende pas du Buf Schema Registry (dépendance
`buf.build/bufbuild/protovalidate`).

## Variables d'environnement

Variables du bloc `clinical-dashboard` de `deploy/compose/compose.yaml` :

| Variable | Défaut local | Rôle |
|---|---|---|
| `PORT` | `4000` | Port HTTP |
| `NODE_ENV` | — | `production` : introspection et GraphiQL désactivés |
| `DATABASE_URL` | *(vide → mémoire)* | PostgreSQL du modèle de lecture (base `dashboard`) |
| `KAFKA_BOOTSTRAP` | *(vide → sans Kafka)* | Courtiers Kafka, séparés par des virgules |
| `PORTAL_BASE_URL` | `http://localhost:8083/api/v1` | API REST du portail patient |
| `TELEMETRY_GRPC_ADDRESS` | `localhost:9090` | gRPC de la télémétrie |
| `HUB_BASE_URL` | `http://localhost:8082` | REST/FHIR de la médiation CNAM |
| `KEYCLOAK_ISSUER` | `http://localhost:8000/auth/realms/nabd` | Émetteur attendu des JWT |
| `KEYCLOAK_JWKS_URL` | `<issuer>/protocol/openid-connect/certs` | Clés de signature |
| `KEYCLOAK_AUDIENCE` | `nabd-api` | Audience attendue |
| `KEYCLOAK_TOKEN_URL` | `<issuer>/protocol/openid-connect/token` | Jeton de service (client credentials) |
| `KEYCLOAK_CLIENT_ID` | `svc-dashboard` | Compte de service |
| `KEYCLOAK_CLIENT_SECRET` | *(vide → appels sans jeton)* | Secret du compte de service |
| `OTEL_*` | — | OpenTelemetry standard (`OTEL_SDK_DISABLED=true` pour désactiver) |

Variables supplémentaires (toutes facultatives, absentes du compose) :

| Variable | Défaut | Rôle |
|---|---|---|
| `SCHEMA_PATH` | image : `/app/contracts/graphql/clinical-dashboard.graphql` | SDL du contrat |
| `SEED_DATA_PATH` | image : `/app/contracts/seed/seed-data.yaml` | Jeu de données de référence |
| `EVENT_SCHEMAS_PATH` | image : `/app/contracts/jsonschema` | JSON Schemas des événements |
| `PERSISTED_DOCUMENTS_PATH` | *(vide)* | Liste blanche `{ "<sha256>": "<document>" }` : seuls ces documents sont acceptés |
| `QUERY_MAX_DEPTH` / `QUERY_MAX_COST` | `8` / `5000` | Limites de requête |
| `UPSTREAM_TIMEOUT_MS` | `3000` | Délai des appels sortants |
| `VITALS_WINDOW_SECONDS` / `VITALS_NEWS2_REFRESH_MS` | `900` / `15000` | Fenêtre `GetVitalsWindow`, rafraîchissement NEWS2 du flux |
| `KAFKA_CLIENT_ID` / `KAFKA_MAX_ATTEMPTS` | `clinical-dashboard` / `3` | Client Kafka, tentatives avant DLQ |
| `LOG_LEVEL` / `SHUTDOWN_GRACE_MS` | `info` / `10000` | Logs, délai d'arrêt gracieux (flux SSE) |

## Exploitation

- Sondes : `GET /health/live`, `GET /health/ready` (démarrage terminé, modèle de lecture joignable, consommateur
  Kafka actif).
- Logs JSON : `timestamp, level, service, trace_id, span_id, correlation_id, message` ; jetons et secrets masqués,
  aucun nom de patient journalisé.
- OpenTelemetry : HTTP, fetch (undici), PostgreSQL, GraphQL ; span CONSUMER par événement Kafka, rattaché au
  `traceparent` du producteur ; `traceparent` propagé dans les commandes produites.
- Arrêt gracieux (SIGTERM) : arrêt du consommateur, fermeture des flux de constantes, fin des requêtes en cours
  (flux SSE fermés après `SHUTDOWN_GRACE_MS`), fermeture du producteur et du pool.
- Image : `node:24.22.3-alpine3.24`, utilisateur `node` non root, tas limité à 160 Mio (limite conteneur 256 Mio).
