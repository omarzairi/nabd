# Nabd — Documentation d'architecture (arc42)

> **Nabd** (نبض, « pouls ») — plateforme d'hôpital connecté et de suivi de santé à domicile.
> Projet de *Service Oriented Computing*, ENICAR, 3ᵉ année ING GINF, 2026-2027.
>
> Ce document suit le gabarit **arc42** [ARC42] et la notation **C4** [C4]. Il décrit le système **tel qu'il est
> réalisé** ; la spécification de conception ([`design-spec.md`](design-spec.md)) reste la référence d'intention.
> Les clés entre crochets renvoient à la bibliographie
> [`docs/research/04-architecture-references.md`](../research/04-architecture-references.md) ; les décisions sont
> dans [`docs/adr/`](../adr/README.md). Toutes les données de patients sont **fictives**.

## 1. Introduction et objectifs

### 1.1 Ce que fait le système

Un établissement de santé doit faire coopérer un système d'assurance maladie historique en **SOAP**, un portail
patient en **REST**, un tableau de bord médical en **GraphQL** et des capteurs connectés en **gRPC**. Nabd montre
qu'une architecture orientée services fait communiquer ces mondes de façon fiable, traçable et sécurisée, chacun
dans son protocole, reliés par des adaptateurs de traduction explicites et un bus d'événements.

Le scénario central : un capteur à domicile détecte une détresse ; en quelques secondes la plateforme lit le
dossier certifié du patient, vérifie sa couverture, dépêche une ambulance ou réserve une téléconsultation,
rédige une fiche d'intervention et l'affiche chez le médecin, qui acquitte ; une feuille de soins certifiée est
alors émise.

### 1.2 Objectifs de qualité

| Priorité | Objectif | Ce que cela signifie ici |
|---|---|---|
| 1 | **Sûreté du patient** | Une urgence n'est jamais perdue, jamais refusée pour une raison administrative, jamais défaite par une panne annexe |
| 2 | **Interopérabilité** | Quatre protocoles, sept langages, des contrats comme seul couplage |
| 3 | **Fiabilité** | Reprise après panne sans doublon (idempotence, exécution durable, boîtes d'envoi) |
| 4 | **Sécurité** | Moindre privilège par rôle et par ressource, vérifié dans chaque service |
| 5 | **Explicabilité** | Chaque décision est sourcée, chaque traduction est visible, le processus se suit en direct |

### 1.3 Parties prenantes

| Partie prenante | Attente |
|---|---|
| Patient | Gérer ses rendez-vous et ordonnances, être secouru vite, ne voir que ses propres données |
| Médecin, infirmier | Une vue consolidée, des alertes fiables, une fiche d'intervention exploitable |
| Administrateur | Piloter la démonstration (simulateur), inspecter les échanges de protocoles |
| Jury du module | Les quatre protocoles, l'orchestrateur, la passerelle, le client unique, les Dockerfile, la documentation des contrats — et des choix justifiés |
| Équipe de réalisation | Des contrats stables, des services testables sans infrastructure |
| Agents IA (Claude Desktop, Claude Code) | Des outils MCP sûrs, sous l'identité de l'utilisateur |

## 2. Contraintes

| Contrainte | Conséquence d'architecture |
|---|---|
| Cahier des charges : au moins 4 services sur 4 protocoles, un orchestrateur, une API Gateway, un client Web unique, un Dockerfile par microservice, WSDL / OpenAPI / SDL / `.proto` | Structure du catalogue de services (§5) |
| Portable de 16 Go, environ 8 Go libres | Limite mémoire par conteneur, profils Compose, IA par API et non par modèle local |
| Windows 11 + Docker Desktop (WSL2) | `.wslconfig` documenté (VM de 10 Go), fins de ligne LF, scripts `dev.sh` et `dev.ps1` |
| Démonstration possible hors ligne | Repli déterministe pour toutes les fonctions d'IA |
| Données de santé | Jeu de données fictif ; pseudonymisation avant tout envoi à un modèle |
| Licences libres sans réserve | Temporal (MIT) plutôt que Camunda 8, APISIX plutôt que Kong (ADR-0004, ADR-0006) |
| Versions épinglées | Images par étiquette exacte, fichiers de verrouillage versionnés |

**Organisation de la réalisation.** Les contrats ont été écrits et relus en premier, puis la plateforme, puis les
services en parallèle, chacun dans son propre arbre de travail git et son propre dossier (arbitrage R1). La branche
de la plateforme a été fusionnée avant sa revue pour débloquer les services (R12). **Pendant la réalisation, aucun
conteneur n'a été lancé** (R13) : chaque service est vérifié par ses tests unitaires et en processus ; les tests qui
demandent PostgreSQL, Kafka ou Keycloak réels sont écrits, étiquetés et réservés à la phase conteneurs. Cette
limite est reprise au §11.

## 3. Contexte et périmètre

![Diagramme de contexte (C4 niveau 1)](diagrams/c4-contexte.svg)

| Voisin | Nature | Échange |
|---|---|---|
| Patient, soignant, administrateur | Personnes | Navigateur → passerelle (HTTPS : REST, GraphQL et SSE, gRPC-Web, OIDC) |
| Agent IA externe | Logiciel client | MCP *Streamable HTTP*, serveur protégé OAuth 2.1 |
| Capteurs médicaux | Système externe, **simulé** par `device-simulator` | Flux gRPC bidirectionnel vers `telemetry` |
| CNAM et dossier patient certifié | Système legacy, **simulé** par `cnam-soap` | SOAP 1.1/1.2 + WS-Security, uniquement à travers `integration-hub` |
| API Anthropic | Système externe **optionnel** | HTTPS, contexte pseudonymisé ; absente → règles |

Hors périmètre : certification médicale, données réelles, haute disponibilité multi-nœuds, application mobile
native.

## 4. Stratégie de solution

| Problème | Choix | Décision |
|---|---|---|
| Faire coopérer quatre protocoles sans bus central | Microservices orientés événements, médiation seulement aux frontières | ADR-0001 |
| Quel langage pour quel service | Le plus mûr pour le protocole du service, conventions communes | ADR-0002 |
| Neuf services développés en parallèle | Contrats d'abord, code généré | ADR-0003 |
| Processus long qui ne doit rien perdre | Saga orchestrée sur Temporal, modèle BPMN | ADR-0004, ADR-0013 |
| Diffuser les faits métier | Kafka, CloudEvents binaire, boîte d'envoi, consommateurs idempotents | ADR-0005, ADR-0008 |
| Point d'entrée unique | APISIX : JWT, gRPC-Web, JSON↔SOAP | ADR-0006 |
| Parler au legacy sans le subir | Couche anti-corruption, modèle canonique FHIR R5 | ADR-0007, ADR-0014 |
| Identité de bout en bout | Keycloak, audience par ressource, échange de jeton | ADR-0009 |
| IA utile mais non critique | Hors du chemin d'alerte, repli par règles | ADR-0010, ADR-0011 |
| Propriété des données | Une base et un rôle par service | ADR-0012 |

Principes transverses : architecture **hexagonale** dans chaque service [HEX-COCKBURN] (domaine pur, cas d'usage et
ports, adaptateurs de protocole) ; « *smart endpoints, dumb pipes* » [FOWLER-MS] ; configuration par
l'environnement [12FACTOR] ; un patron d'intégration **nommé dans le code** là où il est réalisé [EIP-BOOK].

## 5. Vue des blocs de construction

### 5.1 Niveau 2 — conteneurs

![Diagramme de conteneurs (C4 niveau 2)](diagrams/c4-conteneurs.svg)

| Service | Langage / socle | Protocole exposé | Rôle | Port |
|---|---|---|---|---|
| `cnam-soap` | Java 25, Spring Boot 4.1, Spring-WS, WSS4J | **SOAP** 1.1/1.2 + WSDL | Legacy CNAM et dossier patient certifié | 8081 |
| `patient-portal` | C# / .NET 10, Minimal APIs, EF Core | **REST** + OpenAPI 3.1 | Profil, créneaux, rendez-vous, ordonnances, ambulances | 8083 |
| `clinical-dashboard` | TypeScript, Node.js, GraphQL Yoga | **GraphQL** + SSE | Vue médicale consolidée (modèle de lecture) | 4000 |
| `telemetry` | Go 1.27, grpc-go, protovalidate | **gRPC** | Ingestion des capteurs, NEWS2, chute, alertes | 9090 (+ 8084 santé) |
| `integration-hub` | Kotlin 2.3 (JDK 25), Spring Boot 4.1, Camel 4.22, HAPI FHIR R5 | gRPC + REST/FHIR | Médiation, traduction, couche anti-corruption | 8082, 9082 |
| `care-orchestrator` | Go 1.27, SDK Temporal | — (sondes seulement) | Saga « prise en charge d'urgence » | 8085 |
| `ai-copilot` | Python 3.14, FastAPI, SDK Anthropic | REST | Fiche d'intervention, assistant patient, anomalies | 8086 |
| `mcp-server` | Python 3.14, SDK MCP 2.3.0 | **MCP** (Streamable HTTP) | Outils de la plateforme pour agents IA | 8087 |
| `device-simulator` | Rust (édition 2024), tokio, tonic | client gRPC + REST de contrôle | Capteurs virtuels, scénarios cliniques | 8088 |
| `web` | TypeScript, React 19, Vite, nginx | — | Client Web unique | 8080 |
| `api-gateway` | Apache APISIX 3.20 (standalone) | HTTP | Point d'entrée unique | 9080 → hôte **8000** |

Infrastructure : PostgreSQL 18, Kafka 4.4 (KRaft), Temporal (serveur de développement), Keycloak 26.8,
`grafana/otel-lgtm` (profil `observability`).

**Qui parle à qui.** Les appels synchrones suivent le protocole natif du service appelé. Les faits métier
passent par Kafka :

| Topic | Producteur | Consommateurs | Contenu |
|---|---|---|---|
| `nabd.telemetry.vitals.v1` | telemetry | ai-copilot | Lots de constantes (Protobuf) |
| `nabd.telemetry.alerts.v1` | telemetry | care-orchestrator, clinical-dashboard | `alert.raised`, `alert.acknowledged` |
| `nabd.ai.anomalies.v1` | ai-copilot | clinical-dashboard | Pré-alertes (signal faible, non décisionnel) |
| `nabd.portal.appointments.v1` | patient-portal | clinical-dashboard | `appointment.booked`, `cancelled`, `rescheduled` |
| `nabd.portal.dispatches.v1` | patient-portal | clinical-dashboard | `ambulance.dispatched`, `cancelled` |
| `nabd.care.interventions.v1` | care-orchestrator | clinical-dashboard | `intervention.step.changed`, `intervention.completed` |
| `nabd.care.commands.v1` | clinical-dashboard | care-orchestrator | `intervention.acknowledge`, `intervention.false-alarm` |

### 5.2 Niveau 3 — `integration-hub`

![Composants de integration-hub (C4 niveau 3)](diagrams/c4-composants-integration-hub.svg)

Le hub est le **seul** chemin vers la CNAM. Chaque route Camel porte le nom du patron qu'elle réalise :

| Patron | Route | Rôle |
|---|---|---|
| *Anti-Corruption Layer* [MS-ACL] | `anti-corruption-layer.cnam-soap` | Le vocabulaire français du legacy reste confiné au traducteur JAXB |
| *Message Translator* [EIP-MT] | `message-translator.*` | Canonique ↔ SOAP, Protobuf, JSON, XML |
| *Canonical Data Model* [EIP-CDM] | `canonical-data-model.pivot`, `.validate` | Pivot FHIR R5 entre les routes |
| *Content Enricher* [EIP-CE] | `content-enricher.cnam-identity` | Identifiant plateforme ↔ identifiant unique CNAM |
| *Circuit Breaker* [MS-CB] | `circuit-breaker.cnam-soap` | Délais, réessai des lectures idempotentes, disjoncteur Resilience4j |
| *Normalizer* [EIP-NORM] | `normalizer.to-canonical-fhir` | Tout format source → modèle canonique |
| *Content-Based Router* [EIP-CBR] | `content-based-router.source-content-type` | Aiguillage selon le type de contenu |
| *Dead Letter Channel* [EIP-DLC] | `dead-letter-channel.cnam-replies` | Réponses intraduisibles mises de côté (en mémoire) |

Correspondance des opérations :

| Opération SOAP | RPC gRPC | Point d'accès REST/FHIR |
|---|---|---|
| `verifierDroitsCNAM` | `CheckCoverage` | `POST /fhir/CoverageEligibilityRequest/$check` |
| `emettreFeuilleDeSoins` | `IssueCareSheet` | `POST /fhir/Claim/$submit` |
| `consulterHistorique` | `GetCertifiedHistory` | `GET /fhir/ExplanationOfBenefit?patient=…` |
| `comparerPrisesEnCharge` | `ComparePrestations` | — (gRPC et `/translate`) |
| `consulterDossierPatient` | `GetPatientRecord` | `GET /fhir/Patient/{patientId}` |

### 5.3 Niveau 3 — `care-orchestrator`

![Composants de care-orchestrator (C4 niveau 3)](diagrams/c4-composants-care-orchestrator.svg)

| Composant | Responsabilité |
|---|---|
| `consumer` | Consommateur Kafka idempotent ; règle de démarrage (risque `MEDIUM`/`HIGH`, chute, suspicion cardiaque) ; commandes du médecin → signaux Temporal ; 3 tentatives puis file de lettres mortes |
| `workflow` | `EmergencyCareWorkflow` : identifiant = `alertId`, requête `currentStep`, signaux `acknowledge` et `falseAlarm`, minuterie d'escalade, compensations |
| `domain` | Règles d'orientation ; les étapes **sont** les identifiants des éléments BPMN |
| `activities` | Appels sortants, chacun avec sa politique de délai et de réessai |
| `clients` | Ports sortants : `coverage` (gRPC), `portal` (REST), `ai` (REST), `dashboard` (GraphQL), `auth` (jeton de service) |
| `events` | Boîte d'envoi ordonnée interne au workflow, CloudEvents binaire |
| `platform` | Configuration, sondes, journaux JSON, OpenTelemetry, jeu de données |

## 6. Vue d'exécution

### 6.1 Urgence de bout en bout

![Séquence : urgence de bout en bout](diagrams/seq-urgence.svg)

Le processus est modélisé en BPMN 2.0 et exécuté par Temporal ; le client Web surligne l'étape active.

![Processus BPMN « prise en charge d'urgence »](diagrams/emergency-care.svg)

| Étape (identifiant BPMN) | Action | Si l'étape échoue |
|---|---|---|
| `PATIENT_CONTEXT` | Dossier certifié (gRPC → SOAP) | Poursuite sans contexte clinique |
| `COVERAGE_CHECK` | Droits CNAM | 4 tentatives, puis couverture `UNKNOWN` ; `CLOSED` ou `UNKNOWN` → facturation `TO_REGULARIZE` |
| Orientation | Risque `HIGH` ou chute avec immobilité → ambulance ; sinon téléconsultation | — |
| `AMBULANCE_DISPATCH` / `EMERGENCY_APPOINTMENT` | REST avec `Idempotency-Key` | Réessais durables pendant 15 min ; ensuite le processus continue avec « action manuelle requise » |
| `AI_BRIEFING` | Fiche IA, délai court | Fiche de repli par règles |
| `SHEET_PUBLISHED` | Mutation GraphQL | 6 tentatives, puis étape dégradée ; le processus continue |
| `AWAITING_ACK` | Attente du médecin | Minuterie (2 min en démonstration) → `ESCALATED`, l'attente continue ; fausse alerte → compensations |
| `CARE_SHEET_ISSUED` | Feuille de soins certifiée | Clôture « à régulariser », rien n'est annulé |

### 6.2 Vérification de couverture : gRPC → SOAP à travers le hub

![Séquence : vérification de couverture](diagrams/seq-couverture-soap.svg)

Un résultat métier (droits fermés, carte expirée, assuré inconnu) est une **valeur de réponse** ; seule une panne
technique est une erreur, et elle est réessayable (ADR-0014).

### 6.3 Réservation REST idempotente

![Séquence : réservation REST idempotente](diagrams/seq-reservation-rest.svg)

La ressource, l'enregistrement d'idempotence, l'événement d'outbox et la réponse mémorisée sont écrits dans **une
seule transaction** (`patient-portal` ADR-003) : il n'existe aucune fenêtre où la ressource existe sans sa clé.

### 6.4 Flux gRPC bidirectionnel et alerte

![Séquence : télémétrie gRPC](diagrams/seq-telemetrie-grpc.svg)

Le flux est réellement bidirectionnel : le serveur accuse réception et **commande** le capteur
(`IncreaseSamplingRate`, `RestoreSamplingRate`). L'alerte est décidée par des règles déterministes : score NEWS2
(échelles SpO2 n°1 et n°2), automate de chute à trois phases, persistance sur plusieurs échantillons et hystérésis
(`telemetry` ADR-001).

### 6.5 Assistant patient : IA, MCP et échange de jeton

![Séquence : assistant patient via MCP](diagrams/seq-assistant-mcp.svg)

Le jeton du patient n'atteint jamais le serveur MCP ni les services aval : deux échanges successifs (RFC 8693)
réduisent à chaque saut l'audience du jeton (ADR-0009, ADR-0011).

## 7. Vue de déploiement

![Vue de déploiement (Docker Compose)](diagrams/deploiement.svg)

Un seul fichier `deploy/compose/compose.yaml`, organisé en profils :

| Profil | Services | Limites mémoire |
|---|---|---|
| `core` (par défaut) | `postgres` 384 Mo, `kafka` 512 Mo, `temporal` 384 Mo, `keycloak` 896 Mo, `api-gateway` 256 Mo, `kafka-init` (ponctuel) | ≈ 2,4 Go |
| `apps` | `cnam-soap`, `integration-hub` 512 Mo ; `ai-copilot` 320 Mo ; `patient-portal`, `clinical-dashboard`, `mcp-server` 256 Mo ; `telemetry`, `care-orchestrator` 128 Mo ; `device-simulator`, `web` 64 Mo ; `cnam-signing-init` (ponctuel) | ≈ 2,5 Go |
| `observability` | `otel-lgtm` (collecteur, Prometheus, Tempo, Loki, Grafana) | 2 Go |
| `tools` | `kafka-ui` | 384 Mo |
| `ai-local` | `ollama` (optionnel) | 4 Go |

| Adresse | Usage |
|---|---|
| `http://localhost:8000` | **Passerelle** : client Web, API, Keycloak (`/auth`), MCP (`/mcp`) — liée à `127.0.0.1` par défaut ; `GATEWAY_BIND=0.0.0.0` dans `.env` l'expose au réseau local (démonstration sur un autre poste) |
| `http://localhost:8233/ops/temporal/` | Interface Temporal (namespace `nabd`) |
| `http://localhost:3000` | Grafana (profil `observability`) |
| `http://localhost:8090/ops/kafka/` | Kafka UI (profil `tools`) |
| `localhost:5432`, `localhost:9094`, `localhost:7233` | PostgreSQL, Kafka, Temporal — liés à `127.0.0.1` |

Images épinglées : `postgres:18.7-alpine3.24`, `apache/kafka-native:4.4.0`, `temporalio/temporal:1.10.1`,
`quay.io/keycloak/keycloak:26.8.2`, `apache/apisix:3.20.0-debian`, `grafana/otel-lgtm:0.41.0`,
`kafbat/kafka-ui:v1.5.0`, `ollama/ollama:0.40.16`.

Chaque service applicatif a un `Dockerfile` multi-étapes (contexte = racine du dépôt, pour lire `contracts/`),
tourne en utilisateur **non root** avec `cap_drop: [ALL]` et `no-new-privileges`, et n'est joignable que par la
passerelle. Les dépendances de démarrage utilisent `depends_on: condition: service_healthy`.

La clé de signature des feuilles de soins (WS-Security) est générée une seule fois par le service ponctuel
`cnam-signing-init` dans le volume `cnam-signing` (magasin PKCS#12 RSA-3072 et son certificat PEM) ; `cnam-soap` et
`integration-hub` le montent en lecture seule et attendent sa fin (`service_completed_successfully`). Les variables
ajoutées à l'intégration (`SEED_DATA_PATH`, `LOG_LEVEL`, `PSEUDONYM_SALT`, `CNAM_SIGNING_*`, `NABD_*` du client Web…)
sont décrites dans `deploy/compose/README.md` ; les secrets (`PSEUDONYM_SALT`, `CNAM_SIGNING_KEYSTORE_PASSWORD`) se
remplacent dans `.env`. Sur une pile déjà lancée avant ces changements, les volumes `cnam-signing` et `kafka-data`
sont à recréer (nouvel identifiant de cluster KRaft).

**Évolution vers Kubernetes (non réalisée).** Les services sont déjà sans état, configurés par l'environnement et
dotés de sondes distinctes de vivacité et de disponibilité : ils se déploient tels quels. Resteraient à faire :
remplacer le serveur de développement Temporal par un cluster avec une base dédiée, Kafka à trois courtiers,
PostgreSQL géré par service, et la passerelle par l'API Gateway de Kubernetes (Envoy Gateway). Aucun manifeste
n'est fourni dans ce dépôt.

## 8. Concepts transverses

### 8.1 Sécurité

| Couche | Mesure |
|---|---|
| Identité | Keycloak 26.8, realm `nabd` ; Authorization Code + PKCE S256 pour le Web ; *client credentials* pour les services ; échange de jeton RFC 8693 |
| Passerelle | JWT (signature, expiration, émetteur, audience), CORS, limitation de débit (600 req/min sur le portail, 60 sur l'IA), corps ≤ 2 Mio, en-têtes de sécurité |
| Services | Chaque service **revalide** le JWT et applique rôle + ressource (`patient_id`) — défense en profondeur [NIST-800-207] |
| SOAP | WS-Security `UsernameToken` + `Timestamp` ; feuilles de soins signées XMLDSig |
| IA et MCP | Audience propre au serveur MCP, jeton jamais relayé, pseudonymisation, journal d'audit |
| Conteneurs | Non root, capacités retirées, secrets dans un `.env` non versionné |
| Chaîne d'approvisionnement | Images et dépendances épinglées, fichiers de verrouillage versionnés |

Rôles : `patient`, `medecin`, `infirmier`, `admin`, `service`. Les contrôles suivent l'OWASP API Top 10
[OWASP-API-2023] (en particulier API1, autorisation au niveau de l'objet) et l'OWASP Top 10 LLM [OWASP-LLM-2025].

### 8.2 Résilience

| Mécanisme | Où | Référence |
|---|---|---|
| Délais explicites sur tout appel sortant | Tous les services | [RELEASE-IT] |
| Réessais avec attente exponentielle, sur opérations idempotentes seulement | Orchestrateur, hub | [AZ-RETRY] |
| Disjoncteur | Hub → CNAM (Resilience4j) ; ai-copilot → modèle (3 échecs → 30 s) | [MS-CB], [FOWLER-CB] |
| Saga durable et compensations | care-orchestrator (Temporal) | [MS-SAGA] |
| Boîte d'envoi transactionnelle | patient-portal, telemetry | [MS-OUTBOX] |
| Consommateur idempotent (`ce_id`) | Tous les consommateurs Kafka | [MS-IDEMP] |
| File de lettres mortes `<topic>.dlq.<consommateur>` | Tous les consommateurs | [EIP-DLC] |
| Dégradation gracieuse | IA → règles ; couverture → `UNKNOWN` ; publication → étape dégradée | ADR-0010, ADR-0013 |
| Reconnexion du capteur avec attente exponentielle (0,5 s → 30 s) et renvoi des mesures non acquittées | device-simulator | `telemetry` ADR-002 |

### 8.3 Observabilité

- **OpenTelemetry** dans chaque service (variables `OTEL_*` standard) vers `otel-lgtm` ; un collecteur absent ne
  bloque jamais un service [OTEL-SPEC].
- Propagation **W3C Trace Context** [W3C-TRACE] par HTTP, gRPC, SOAP (en-têtes HTTP), Kafka (en-tête
  `traceparent`) : une alerte se suit de la passerelle jusqu'à la CNAM.
- Journaux JSON homogènes : `timestamp, level, service, trace_id, span_id, correlation_id, message` ; ni jeton, ni
  mot de passe, ni nom complet.
- Sondes `GET /health/live` et `GET /health/ready`, plus `grpc.health.v1` pour les services gRPC [MS-HEALTH].
- Tableaux de bord Grafana : signaux d'or par service [SRE-MON] et indicateurs métier (`nabd.alerts.raised`,
  `nabd.intervention.duration`, `nabd.alert_to_sheet.duration`, `nabd.news2.score`, `nabd.care_sheets.issued`,
  `nabd.ai.briefings`).
- Objectif de niveau de service de démonstration [SRE-SLO] : alerte critique → fiche affichée en **moins de 5 s**
  (p95).

### 8.4 Traduction de protocoles

La traduction a lieu à **trois endroits**, chacun pour une raison différente :

| Lieu | Traduction | Pourquoi là |
|---|---|---|
| `integration-hub` | SOAP ↔ FHIR ↔ gRPC / JSON | Traduction **sémantique** (vocabulaire, identifiants, règles d'urgence) : c'est du métier, donc un service |
| `api-gateway` | gRPC-Web → gRPC ; JSON → SOAP (démonstration) | Traduction de **transport**, sans règle métier |
| Adaptateurs de chaque service | Protocole ↔ modèle du domaine | Architecture hexagonale |

Le laboratoire `POST /translate` rend la médiation visible : un message soumis en SOAP, XML, JSON, FHIR JSON ou
Protobuf est normalisé vers le pivot FHIR puis rendu dans toutes les représentations.

### 8.5 Conventions d'erreurs par protocole

| Protocole | Convention |
|---|---|
| SOAP | Faute SOAP avec `detail/codeErreur` (`ASSURE_INCONNU`, `DROITS_FERMES`, `CARTE_EXPIREE`, `PLAFOND_ATTEINT`, …) |
| REST | RFC 9457 `application/problem+json` [RFC9457] ; 409 et 422 pour l'idempotence ; `ETag` / `If-Match` |
| GraphQL | `errors[].extensions.code` ; champs sensibles masqués selon le rôle |
| gRPC | `google.rpc.Status` avec `ErrorInfo` et `BadRequest` [GRPC-ERR], [AIP-193] |
| Kafka | Message non traitable → file de lettres mortes avec en-têtes `dlq_*` (motif, tentatives, horodatage) |
| MCP | `401` + `WWW-Authenticate` (métadonnées RFC 9728), `403 insufficient_scope` |

Règle commune : **un résultat métier n'est pas une erreur** (ADR-0014).

### 8.6 Idempotence

| Point | Clé | Effet |
|---|---|---|
| Démarrage de la saga | Identifiant du workflow = `alertId` | Une alerte rejouée ne démarre jamais un second processus |
| POST REST de création | `Idempotency-Key` [IDEMP-KEY] | Réponse d'origine rejouée ; corps différent → 422 |
| Réservations de l'orchestrateur | `{interventionId}:ambulance-dispatch`, `{interventionId}:emergency-appointment` | Un réessai d'activité ne crée pas une seconde ambulance |
| Réservation par l'assistant | `uuid5(sujet, patient, créneau)` | Une relance de l'agent ne crée pas deux rendez-vous |
| Feuille de soins | `referenceEmetteur` côté CNAM | Pas de double facturation |
| Consommateurs Kafka | `ce_id` | Livraison « au moins une fois » sans double effet |

### 8.7 Données

Identifiants UUIDv7 [RFC9562] ; dates ISO 8601 UTC ; montants en **millimes entiers** partout, sauf `Money` FHIR en
TND décimal (ADR-0007). Un seul jeu de données fictif (`contracts/seed/seed-data.yaml`, six patients) chargé de
façon idempotente par tous les services.

## 9. Décisions d'architecture

Les quatorze décisions de plateforme et les décisions propres à chaque service sont indexées dans
[`docs/adr/README.md`](../adr/README.md), avec la table de correspondance des arbitrages R1 à R21.

| N° | Décision |
|---|---|
| 0001 | Microservices orientés événements avec médiation aux frontières |
| 0002 | Répartition polyglotte |
| 0003 | Contrats d'abord |
| 0004 | Temporal pour l'orchestration, BPMN pour le modèle |
| 0005 | Kafka comme bus d'événements |
| 0006 | APISIX comme API Gateway |
| 0007 | FHIR R5 comme modèle canonique |
| 0008 | CloudEvents en mode binaire |
| 0009 | Keycloak, échange de jeton, audience par ressource |
| 0010 | Place de l'IA et garde-fous |
| 0011 | Serveur MCP sans état |
| 0012 | Une base par service sur une instance PostgreSQL |
| 0013 | Règles de saga orientées sécurité du patient |
| 0014 | Une urgence n'est jamais refusée |

## 10. Exigences de qualité

Scénarios selon les caractéristiques ISO/IEC 25010. La colonne « Vérification » dit honnêtement ce qui est déjà
prouvé par des tests locaux et ce qui reste à mesurer en phase conteneurs.

| Caractéristique | Stimulus | Réponse mesurable | Vérification |
|---|---|---|---|
| Performance | Une alerte critique est levée | Fiche affichée chez le médecin en < 5 s (p95) ; métrique `nabd.alert_to_sheet.duration` | À mesurer en phase conteneurs (scénario Playwright `cardiac-event` et charge k6 prêts) |
| Fiabilité — tolérance aux pannes | Le modèle de langage ne répond pas | Fiche de repli par règles, sans nouvelle tentative ; l'urgence n'attend pas | Tests de `ai-copilot` et du workflow |
| Fiabilité — tolérance aux pannes | La CNAM est injoignable pendant la vérification | 4 tentatives, puis couverture `UNKNOWN` ; les secours sont engagés | Tests du workflow et du hub |
| Fiabilité — tolérance aux pannes | Le portail refuse ou ne répond pas à l'envoi d'ambulance | Réessais pendant 15 min (30 s au plus entre deux) ; ensuite fiche avec « action manuelle requise » et escalade | Tests du workflow |
| Fiabilité — récupérabilité | L'orchestrateur redémarre en cours de processus | Reprise à l'étape en cours, sans doublon (état Temporal, clés d'idempotence) | Environnement de test Temporal ; à confirmer en conteneurs |
| Fiabilité — récupérabilité | Temporal est indisponible à l'arrivée d'une alerte | 3 tentatives, puis file de lettres mortes ; rejeu par un opérateur sans double démarrage | Tests du consommateur |
| Fiabilité | La même alerte est livrée deux fois | Un seul workflow, une seule ambulance | Tests du workflow et du portail |
| Sécurité — confidentialité | Un patient demande le dossier d'un autre patient | Refus ; contrôle sur `patient_id` dans le service, pas seulement à la passerelle | Tests de chaque service d'API |
| Sécurité — authenticité | Un jeton d'audience `nabd-api` est présenté au serveur MCP | `401` ou `403` ; aucun appel aval | Tests de `mcp-server` |
| Sécurité | Le médecin ne répond pas | Second médecin notifié après 2 min (démonstration) ; l'attente continue | Tests du workflow |
| Interopérabilité | Un message SOAP est soumis au laboratoire | Rendu en XML, JSON, FHIR JSON et Protobuf | Tests du hub |
| Compatibilité | Un champ est retiré d'un `.proto` | `buf breaking` échoue | Contrôle de contrat |
| Maintenabilité — testabilité | Un développeur modifie une règle métier | Tests du service exécutables sans conteneur ni réseau | 1 294 tests locaux au 2026-11-22 (répartition dans le README racine) ; un workflow d'intégration continue par composant |
| Efficacité des ressources | Démarrage des profils `core` et `apps` | Somme des limites ≈ 4,9 Go ; `core` mesuré à ≈ 1,1 Go au repos | Limites dans `compose.yaml` ; mesure complète à faire |
| Utilisabilité — explicabilité | Le jury demande où en est une intervention | Étape BPMN active surlignée dans le client Web | Tests du client Web |

## 11. Risques et dette technique

Liste tirée du registre de réalisation (points mineurs reportés par les revues). Elle est volontairement complète.

### 11.1 Risque principal : la phase conteneurs n'a pas eu lieu pendant la réalisation

Aucune image n'a été construite et la pile complète n'a pas été lancée de bout en bout (R13). Les tests
d'intégration (PostgreSQL, Kafka, Keycloak réels) sont écrits et étiquetés, non exécutés. Points à vérifier en
premier : l'échange de jeton réel de Keycloak (audience et portée émises), le client Kafka du tableau de bord
(testé jusqu'à Kafka 4.2 ; l'image utilise Node 24.22, au-delà du minimum 22.22), la route JSON→SOAP de la
passerelle, la découverte MCP par Claude Desktop, l'objectif de 5 s.

Les tests de bout en bout (Playwright, 3 scénarios dans `tests/e2e/`), de charge (k6, `tests/load/`) et
l'intégration continue (`.github/workflows/`, un workflow par composant et un workflow `e2e` déclenché à la main)
sont écrits mais n'ont pas encore tourné : seules leurs vérifications statiques ont été faites (liste des
scénarios, compilation TypeScript, syntaxe des scripts k6, YAML et épinglage des actions par SHA). Restent à
confirmer au premier lancement : les sélecteurs Playwright face au vrai client Web, la génération du descripteur
protobuf (`buf export`), le client `nabd-e2e` (mot de passe direct) pour k6, et les contrôles de formatage de la CI,
qui peuvent échouer au premier passage. La liste de contrôle du premier lancement conteneurs (points que la revue
finale n'a pas pu prouver sur les fichiers seuls) est dans `tests/README.md`.

### 11.2 Dette par composant

| Composant | Dette connue |
|---|---|
| Passerelle | Métriques Prometheus de la passerelle non collectées ; compteurs de limitation de débit en mémoire locale (`policy: local`), valables pour une seule instance, et tenus par jeton (un jeton renouvelé ouvre un nouveau compteur ; un quota par sujet `sub` demanderait de décoder le jeton à la périphérie) |
| Plateforme | `kafka-init` atteint 768 Mio en pointe : limite commentée dans `compose.yaml`, absente du tableau de budget mémoire du README de déploiement |
| Dépôt | Règles `.gitignore` larges (`build/`, `bin/`, `dist/`, `target/`, `obj/`) qui pourraient masquer un futur dossier source ; quelques commits intermédiaires non verts isolément ou regroupant deux sujets (historique non réécrit) |
| Contrats | Pas de WS-SecurityPolicy dans le WSDL (prose seulement) ; validateurs sans tests négatifs |
| `cnam-soap` | Le chargement du jeu de données ne supprime jamais les lignes de référence retirées |
| `patient-portal` | Pas de clés étrangères ; créneau d'urgence toujours pris chez le premier praticien, même presque écoulé ; un message d'outbox mis de côté (« poison », après 10 échecs) retient les événements suivants du même patient jusqu'à l'intervention d'un opérateur ; pas de test de concurrence sur un vrai PostgreSQL ni de test de bout en bout du relais Kafka (phase conteneurs) |
| `telemetry` | La clôture d'un épisode exige toutes les constantes normales (une SpO2 chronique à 94–95 la bloque) ; confirmation de chute fondée sur les échantillons et non sur l'horloge ; le rôle `service` lit toute la télémétrie ; l'alerte `NEWS2_THRESHOLD` couvre aussi un seul paramètre « rouge » (choix documenté dans l'ADR de la télémétrie) |
| `integration-hub` | Une réponse HTTP 200 invalide n'est pas comptée par le disjoncteur ; délai dépassé de `/translate` en 504 ; « panne technique » détectée en partie par heuristique de texte ; `GET /fhir/Patient` sans identifiant plateforme ; lettres mortes en mémoire seulement ; pas de test dédié du validateur WSS4J ; l'échéance de l'appelant gRPC (`GrpcCallDeadline`) n'est lue que sur le fil qui sert l'appel |
| `care-orchestrator` | Pas de résultat `CANCELLED` dans le contrat (publié `FAILED`) ; boîte d'envoi interne limitée à 256 événements ; clés d'idempotence absentes sur les POST d'annulation, de publication GraphQL et d'IA ; une panne du hub retarde l'envoi d'environ 1,5 min (ordre de la spécification) ; une erreur de la boucle de consommation n'arrête pas le processus ; `Token()` garde son verrou pendant l'appel à Keycloak, et un 401 tardif peut invalider un jeton tout juste renouvelé ; branche `BILLING_STATUS_REJECTED` morte : le hub transforme une feuille rejetée en faute métier, l'intervention se termine « à régulariser » (R14) et `intervention.completed` ne porte jamais `REJECTED` ; le détail de l'étape `COVERAGE_CHECK` attribue tout échec à la CNAM (« CNAM injoignable »), y compris un patient inconnu du hub (statut `UNKNOWN` correct, R11) |
| `clinical-dashboard` | Liste blanche des documents persistés non activée dans Compose ; diffusion des abonnements limitée à une seule instance ; `ConsumerLoop.stop()` attend la fin de la pause de reprise en cours ; reprise après redémarrage d'un vrai courtier non testée (phase conteneurs) |
| `ai-copilot`, `mcp-server` | Drapeau d'essai du disjoncteur libéré sans condition (une sonde de trop, sans gravité) ; l'assistant n'envoie pas d'identifiant de requête (protégé par le 409 du portail) ; le worker d'anomalies appelle `discard_pending` sur le service concret et non par un port ; l'URL de ressource MCP (`http://localhost:8000/mcp`) est acceptée comme audience mais jamais émise par le realm (seul `aud: svc-mcp` l'est), et aucun client MCP tiers n'est enregistré dans Keycloak (seuls `nabd-web`, `nabd-e2e` et `svc-ai` ont la portée `delegate-mcp`) |
| `web` | Fusion des alertes comparant l'horloge du serveur à celle du client ; rendu XML « joli » qui perd commentaires et CDATA ; les pré-alertes IA arrivent avec la vue 360°, sans abonnement `anomalyDetected` en direct ; valeur `UNSPECIFIED` des énumérations d'alerte non traitée explicitement ; échappement `sed` (BusyBox) du script qui écrit `config.js` non revérifié |

### 11.3 Limites de conception assumées

- **Instance PostgreSQL unique**, **Kafka à un nœud**, **serveur Temporal de développement** : aucune haute
  disponibilité en local (ADR-0012, §7).
- La CNAM, le dossier certifié et les capteurs sont **simulés** ; plusieurs formats sont des hypothèses marquées
  comme telles (identifiant unique à 10 caractères, codes PCT fictifs).
- Le certificat de signature des feuilles de soins est une clé de démonstration.
- Aucune évaluation clinique des synthèses de l'IA ; le système n'est pas un dispositif médical.

## 12. Glossaire

| Terme | Définition |
|---|---|
| ACL | *Anti-Corruption Layer* : couche qui isole un modèle moderne du vocabulaire d'un système legacy |
| ADR | *Architecture Decision Record* : trace écrite d'une décision et de ses alternatives |
| APCI | Affection prise en charge intégralement : affection de longue durée couverte à 100 % hors plafond par la CNAM |
| BPMN | *Business Process Model and Notation* 2.0 : notation des processus métier |
| C4 | Modèle de diagrammes à quatre niveaux : contexte, conteneurs, composants, code |
| CloudEvents | Spécification CNCF d'enveloppe d'événement |
| CNAM | Caisse Nationale d'Assurance Maladie (Tunisie) |
| CQRS | Séparation des modèles d'écriture et de lecture |
| DLQ | *Dead Letter Queue* : file recevant les messages non traitables |
| DPI | Dossier Patient Informatisé |
| EIP | *Enterprise Integration Patterns* (Hohpe et Woolf) : catalogue de patrons de messagerie |
| FHIR | *Fast Healthcare Interoperability Resources* (HL7) : standard d'échange de données de santé ; version R5 ici |
| Filière | Mode de prise en charge CNAM : publique, privée (médecin de famille) ou remboursement |
| LOINC | Nomenclature internationale des observations (codes des constantes vitales) |
| MCP | *Model Context Protocol* : protocole d'exposition d'outils et de données aux agents IA |
| Millime | Millième de dinar tunisien ; unité entière de tous les montants |
| NEWS2 | *National Early Warning Score 2* (Royal College of Physicians, 2017) : score d'alerte précoce sur les constantes |
| OIDC, PKCE | OpenID Connect ; *Proof Key for Code Exchange*, protection du flux d'autorisation des clients publics |
| Outbox | Boîte d'envoi : table écrite dans la transaction métier, relayée ensuite vers le bus |
| Saga | Suite de transactions locales coordonnées, avec compensations |
| SSE | *Server-Sent Events* : flux serveur → navigateur sur HTTP |
| Ticket modérateur | Part des frais restant à la charge de l'assuré |
| WS-Security | Standard OASIS de sécurisation des messages SOAP |
