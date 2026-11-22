# care-orchestrator (S6) — orchestrateur du processus métier

Service **Go 1.27 + Temporal** qui exécute de façon durable le processus « prise en charge automatisée d'une
urgence à domicile » (spécification §7), modélisé en BPMN 2.0 dans
[`docs/architecture/diagrams/emergency-care.bpmn`](../../docs/architecture/diagrams/emergency-care.bpmn).
C'est la partie « Orchestration et processus métier » de la plateforme : une **saga orchestrée** qui relie
gRPC, SOAP (via le hub), REST, GraphQL, IA et Kafka.

## Rôle et protocoles

| Sens | Protocole | Interlocuteur | Usage |
|---|---|---|---|
| Entrée | Kafka `nabd.telemetry.alerts.v1` | telemetry | `alert.raised` → démarrage du workflow (règle R10) |
| Entrée | Kafka `nabd.care.commands.v1` | clinical-dashboard | `intervention.acknowledge` / `intervention.false-alarm` → signaux Temporal |
| Sortie | gRPC `nabd.coverage.v1` | integration-hub (→ SOAP CNAM) | `GetPatientRecord`, `CheckCoverage`, `IssueCareSheet` |
| Sortie | REST (OpenAPI) | patient-portal | `POST /emergency/ambulance-dispatches`, `POST /emergency/appointments` + compensations |
| Sortie | REST (OpenAPI) | ai-copilot | `POST /v1/briefings` (contexte pseudonymisé) |
| Sortie | GraphQL | clinical-dashboard | mutation `publishInterventionSheet` |
| Sortie | Kafka `nabd.care.interventions.v1` | clinical-dashboard | `intervention.step.changed`, `intervention.completed` (CloudEvents binaire) |
| Sortie | Kafka `<topic>.dlq.care-orchestrator` | ops | *Dead Letter Channel* |

Le service n'expose aucune API métier : uniquement les sondes HTTP `GET /health/live` et `GET /health/ready`
(port 8085). `ready` vérifie à la demande que le worker est démarré, que Temporal répond et que Kafka est joignable.

## Le workflow `EmergencyCareWorkflow`

- **Identifiant du workflow = `alertId`**, file de tâches `emergency-care`, politique de réutilisation
  *reject duplicate* : une alerte rejouée ne démarre jamais un second processus ; le consommateur traite
  « déjà démarré » comme un succès.
- **Requête** `currentStep` (identifiant de l'élément BPMN actif) ; **signaux** `acknowledge` et `falseAlarm`.
  Après l'escalade, `currentStep` reste `AWAITING_ACK` : l'escalade est un événement de bordure **non
  interruptif**, le processus attend toujours le médecin. L'escalade se lit dans l'événement d'étape `ESCALATED`
  et dans le statut `ESCALATED` de l'intervention.
- Un signal reçu avant `AWAITING_ACK` est mis en attente et pris en compte à l'arrivée sur l'étape ; un signal
  reçu après la décision du médecin est journalisé et ignoré (une seule décision clôt une intervention).
- **Les événements d'étape passent par une boîte d'envoi ordonnée interne au workflow (décision R17)** : une
  coroutine de workflow les publie un par un, dans l'ordre ; le chemin de soins ne les attend jamais. Un bus
  Kafka lent ou en panne ne retarde donc pas l'ambulance. La boîte est vidée avant la clôture, 30 s au plus.
- Chaque changement d'étape publie `intervention.step.changed` ; `step` est l'identifiant de l'élément BPMN,
  ce qui permet au client Web de surligner l'étape active.

| Étape (id BPMN) | Action | Si l'étape échoue |
|---|---|---|
| `TRIGGERED` | alerte reçue | — |
| `PATIENT_CONTEXT` | dossier patient certifié (gRPC → SOAP) | poursuite sans contexte clinique |
| `COVERAGE_CHECK` | droits CNAM | `UNAVAILABLE` / `DEADLINE_EXCEEDED` réessayés (4 tentatives) puis couverture `UNKNOWN` ; `CLOSED` ou `UNKNOWN` → facturation `TO_REGULARIZE`. **Une urgence n'est jamais refusée.** |
| `ROUTING_DECISION` | règles explicites : risque `HIGH` ou chute avec immobilité → ambulance, sinon téléconsultation | — |
| `AMBULANCE_DISPATCH` / `EMERGENCY_APPOINTMENT` | réservation REST avec `Idempotency-Key` = `{interventionId}:ambulance-dispatch` ou `{interventionId}:emergency-appointment` (contrat du portail) | **réessais durables (décision R16)** : sans limite de tentatives pendant 15 min, 30 s au plus entre deux essais (401, 408, 429, 5xx, 409, réseau) ; refus permanent (autres 4xx) ou fenêtre épuisée → le processus **continue**, marqué « prise en charge non organisée — action manuelle requise » (événement d'étape, synthèse et première recommandation de la fiche), jusqu'à l'acquittement et l'escalade ; aucune feuille de soins n'est émise |
| `AI_BRIEFING` | fiche IA, délai court, aucune nouvelle tentative | **fiche de repli déterministe** (`RULES`) |
| `SHEET_PUBLISHED` | mutation GraphQL | 6 tentatives, puis étape signalée **dégradée** ; le processus continue (attente d'acquittement, escalade) et se termine `COMPLETED` |
| `AWAITING_ACK` | attente du médecin | minuterie → `ESCALATED` (l'attente continue) ; `falseAlarm` → `COMPENSATING` → `FALSE_ALARM` |
| `CARE_SHEET_ISSUED` | feuille de soins certifiée | clôture « à régulariser » (les soins ont eu lieu, rien n'est annulé) |
| `COMPLETED` | fin | — |

Compensations (ordre inverse des réservations) : annulation de l'envoi d'ambulance, libération du créneau.

**Règle de sécurité du patient (décision R14).** Les compensations ne s'exécutent **que** sur une décision clinique
explicite : le signal `falseAlarm` émis par un médecin. Une panne technique d'une étape hors soins (fiche IA,
publication GraphQL, publication d'un événement, émission de la feuille de soins) ne défait **jamais** des soins
engagés : l'étape est réessayée selon sa politique, puis dégradée (événement d'étape `FAILED` avec
`attributes.degraded = true`, ou journal si le bus d'événements est lui-même en panne) et le processus continue
jusqu'à `COMPLETED`. L'annulation technique du workflow ne compense pas non plus.

## Exploitation : alerte rangée en DLQ (décision R15)

Conformément au contrat d'événements, une alerte que le service n'a pas pu traiter après **3 tentatives** est
déplacée vers `nabd.telemetry.alerts.v1.dlq.care-orchestrator` (en-têtes `dlq_*` : motif, nombre de tentatives,
horodatage). Cas typique : indisponibilité prolongée de Temporal. **Le processus d'urgence n'est alors pas démarré
automatiquement : un opérateur doit rejouer le message** vers `nabd.telemetry.alerts.v1` une fois Temporal rétabli
(valeur, clé et en-têtes `ce_*` recopiés tels quels). Le rejeu est sans risque : l'identifiant du workflow étant
l'`alertId`, une alerte déjà prise en charge n'est jamais démarrée deux fois. Pendant la panne, l'alerte reste
visible des médecins : le tableau de bord la consomme avec son propre consommateur.

## Architecture (hexagonale)

```
cmd/care-orchestrator      binaire : worker + consommateurs + sondes ; sous-commande `healthcheck <url>`
internal/domain            règles pures (R10, orientation, facturation, fiche de repli, pseudonyme, étapes)
internal/workflow          EmergencyCareWorkflow (code déterministe)
internal/activities        activités Temporal = cas d'usage ; ports sortants
internal/clients/*         adaptateurs : auth (client credentials), coverage (gRPC), portal, ai, dashboard
internal/events            éditeur CloudEvents (mode binaire)
internal/consumer          consommateur idempotent, DLQ, passerelle Temporal (démarrage exactement une fois)
internal/platform/*        configuration, journaux JSON, OpenTelemetry, sondes, Kafka (franz-go), jeu de référence
gen/                       code généré versionné à partir de `contracts/` (voir `gen/generate.go`)
docs/                      ADR du service
```

Patterns nommés dans le code : *Saga orchestrée / Process Manager*, *Idempotent Consumer*, *Dead Letter Channel*,
*Tolerant Reader*, clé d'idempotence, repli (dégradation gracieuse), humain dans la boucle.

## Tests

Aucun conteneur n'est nécessaire pour la suite par défaut :

```bash
cd services/care-orchestrator
go vet ./...
go test ./...
```

| Paquet | Ce qui est vérifié |
|---|---|
| `internal/domain` | règle R10, orientation, facturation, fiche de repli, pseudonyme, clés d'idempotence |
| `internal/workflow` | `testsuite` Temporal, activités simulées : ambulance, téléconsultation, droits fermés, CNAM injoignable, repli IA, escalade, fausse alerte + compensation, échec après réservation, requête `currentStep` |
| `internal/clients/*` | `httptest` et serveur gRPC en mémoire (`bufconn`) : requêtes conformes aux contrats, jeton de service, classification des erreurs |
| `internal/events` | CloudEvents binaire ; charges utiles validées contre les schémas JSON de `contracts/jsonschema` |
| `internal/consumer` | même alerte livrée deux fois → un seul démarrage ; commandes → signaux ; DLQ |
| `internal/platform/kafka` | client franz-go contre `kfake` (faux cluster Kafka en processus) |
| `internal/platform/seed` | jeu de référence ; cohérence étapes ↔ contrat ↔ identifiants BPMN |

Tests d'intégration (étiquette de build `integration`, exclus par défaut) :

```bash
go test -tags integration ./internal/e2e/...
```

`internal/e2e` démarre un **vrai serveur Temporal de développement en tant que processus local**
(`testsuite.StartDevServer`, téléchargement unique du CLI Temporal, sans conteneur) et prouve qu'une alerte rejouée
produit exactement un workflow et un envoi d'ambulance. **Phase conteneurs** : scénarios de bout en bout avec les
vrais Kafka, Keycloak, hub, portail, IA et tableau de bord (`docker compose --profile apps`).

Régénérer le code des contrats (nécessite Node.js pour `npx @bufbuild/buf`) : `go generate ./gen/...`.

## Variables d'environnement

Noms identiques au bloc `care-orchestrator` de `deploy/compose/compose.yaml`.

| Variable | Défaut (exécution locale) | Rôle |
|---|---|---|
| `HTTP_PORT` | `8085` | sondes de santé |
| `TEMPORAL_ADDRESS` | `localhost:7233` | serveur Temporal |
| `TEMPORAL_NAMESPACE` | `nabd` | espace de noms |
| `TEMPORAL_TASK_QUEUE` | `emergency-care` | file de tâches |
| `KAFKA_BOOTSTRAP` | `localhost:9092` | courtiers (liste séparée par des virgules) |
| `COVERAGE_GRPC_ADDRESS` | `localhost:9082` | gRPC du hub |
| `PORTAL_BASE_URL` | `http://localhost:8083/api/v1` | API REST du portail |
| `DASHBOARD_GRAPHQL_URL` | `http://localhost:4000/graphql` | GraphQL du tableau de bord |
| `AI_COPILOT_URL` | `http://localhost:8086` | copilote IA |
| `ESCALATION_TIMEOUT` | valeur du jeu de référence (120 s) | délai d'escalade, ex. `2m` |
| `KEYCLOAK_TOKEN_URL` | `http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token` | jeton client-credentials |
| `KEYCLOAK_CLIENT_ID` | `svc-orchestrator` | compte de service |
| `KEYCLOAK_CLIENT_SECRET` | — (**obligatoire**) | secret du compte de service, jamais journalisé |
| `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_SDK_DISABLED`, … | standard | OpenTelemetry (traces et métriques OTLP) |

Variables **supplémentaires**, absentes du bloc compose (toutes facultatives, valeurs par défaut sûres) :

| Variable | Défaut | Rôle |
|---|---|---|
| `SEED_DATA_PATH` | `/app/seed/seed-data.yaml` (copié dans l'image) | jeu de données de référence |
| `AI_BRIEFING_TIMEOUT` | `10s` | délai maximal de la fiche IA avant repli |
| `ALERT_MAX_AGE` | `24h` | âge maximal (`raisedAt`) d'une alerte pour démarrer un processus ; au-delà elle est consommée sans effet |
| `PSEUDONYM_SALT` | valeur de développement | sel du pseudonyme patient envoyé à l'IA (à définir hors démonstration) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Exécution locale : `KEYCLOAK_CLIENT_SECRET=… SEED_DATA_PATH=../../contracts/seed/seed-data.yaml go run ./cmd/care-orchestrator`.
Le processus démarre même si Temporal, Kafka ou le collecteur OTLP sont absents : il **attend** que Temporal soit
sain (frontal joignable et espace de noms présent, attente exponentielle plafonnée à 15 s, `ready` = 503), puis
démarre le worker **une seule fois** — le SDK mémorise `worker.Start()`, un démarrage en échec ne peut pas être
retenté sur le même worker. Si ce démarrage unique échoue, ou si le serveur de sondes ne peut pas ouvrir son port,
le processus s'arrête avec un code non nul et la politique `restart` du conteneur le relance.

## Observabilité et sécurité

- Journaux JSON : `timestamp, level, service, trace_id, span_id, correlation_id, message`.
- W3C Trace Context de bout en bout : en-tête Kafka `traceparent` → intercepteur OpenTelemetry de Temporal →
  activités → HTTP (`otelhttp`) et gRPC (`otelgrpc`) → événements publiés.
- Chaque appel sortant porte le jeton du compte de service `svc-orchestrator` (mis en cache jusqu'à expiration).
- Minimisation des données : ni nom ni identifiant CNAM dans l'historique du workflow ; l'IA ne reçoit qu'un
  pseudonyme salé du patient.
