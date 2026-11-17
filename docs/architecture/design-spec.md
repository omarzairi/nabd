# Nabd — Spécification de conception

> **Nabd** (نبض, « pouls ») — Plateforme intelligente d'hôpital connecté et de suivi de santé à domicile.
> Projet de Service Oriented Computing — ENICAR, 3ᵉ année ING GINF, 2026-2027.
>
> Ce document est la **référence unique** de conception : tous les services, contrats et choix techniques en découlent.
> Les faits cités (versions, réglementation CNAM, normes cliniques) proviennent des dossiers de recherche
> `docs/research/01..04-*.md` (sources vérifiées le 2026-11-17). Les clés entre crochets (ex. `[EIP-CDM]`) renvoient
> à la bibliographie `docs/research/04-architecture-references.md`.

---

## 1. Intention

### 1.1 Pourquoi
Les établissements de santé doivent faire coopérer des systèmes hétérogènes : un système d'assurance maladie
historique en **SOAP**, des portails modernes en **REST**, des tableaux de bord flexibles en **GraphQL** et des flux
temps réel d'objets connectés en **gRPC**. Nabd démontre qu'une architecture orientée services bien conçue fait
communiquer ces mondes **de façon fiable, traçable, sécurisée et explicable** — chaque technologie dans le langage
et le protocole qui lui conviennent, reliés par des **adaptateurs de traduction** explicites et un **bus d'événements**.

### 1.2 Objectifs
1. Couvrir intégralement le cahier des charges : 4 services sur 4 protocoles (SOAP, REST, GraphQL, gRPC), un
   orchestrateur de processus métier, une API Gateway, un client Web unique, un Dockerfile par microservice,
   la documentation technique (WSDL, OpenAPI, SDL, .proto).
2. Démontrer l'**interopérabilité polyglotte** : 7 langages, chacun justifié.
3. Rendre la **traduction de protocoles** visible et pédagogique (service de médiation dédié + traduction en périphérie).
4. Intégrer l'**IA** de façon responsable (jamais dans le chemin critique d'une alerte) et un **serveur MCP**.
5. Appliquer les standards du domaine : **HL7 FHIR R5** (modèle canonique), **LOINC**, **NEWS2**, nomenclatures **CNAM**.
6. Qualité « production » : sécurité (OIDC, WS-Security), résilience (saga, outbox, idempotence, disjoncteurs),
   observabilité (OpenTelemetry), tests à plusieurs niveaux, CI, ADR.

### 1.3 Non-objectifs
- Pas de certification médicale réelle ; aucune donnée réelle de patient (jeu de données **fictif**).
- Pas de haute disponibilité multi-nœuds en local (documentée comme évolution Kubernetes).
- Pas d'interface mobile native (le client Web est responsive).

### 1.4 Anti-objectifs (échec même si « ça marche »)
- Un LLM qui décide seul d'une alerte ou d'une conduite médicale.
- Une démo qui tombe si Internet ou la clé d'API IA est indisponible.
- Un « bus intelligent » central par lequel tout transite (anti-pattern ESB, cf. « smart endpoints, dumb pipes » [FOWLER-MS]).
- Une pile qui ne tient pas sur un portable de 16 Go (≈ 8 Go réellement libres).

### 1.5 Contraintes
| Contrainte | Conséquence |
|---|---|
| Portable 16 Go, ~8 Go libres, 8 cœurs | Budget mémoire « core » ≤ ~4 Go ; profils Compose pour les extras ; IA via API (pas de LLM local par défaut) |
| Windows 11 + Docker Desktop (WSL2) | Tout s'exécute en conteneurs ; `.wslconfig` documenté ; fins de ligne LF |
| Démo hors-ligne possible | Repli déterministe pour toutes les fonctions IA |
| Présentation orale centrée architecture | Diagrammes C4, BPMN, séquences, ADR justifiés et sourcés |

---

## 2. Approches étudiées

| Approche | Principe | Verdict |
|---|---|---|
| **A. Hub-and-spoke (ESB)** | Tout appel inter-services passe par un hub central qui traduit vers le modèle canonique | Rejetée : goulot d'étranglement et point de défaillance unique ; contraire aux recommandations microservices [FOWLER-MS] |
| **B. Microservices orientés événements + médiation aux frontières** | Chaque service garde son protocole natif ; orchestration par saga durable ; Kafka pour les événements ; un service de médiation dédié là où la traduction est nécessaire (couche anti-corruption autour du legacy, traducteur de messages, pont synchrone/asynchrone) ; adaptateurs hexagonaux dans chaque service | **Retenue** |
| **C. Chorégraphie pure** | Aucun orchestrateur, les services réagissent aux événements | Rejetée : le cahier des charges exige un service qui modélise et orchestre le processus métier |

---

## 3. Vue d'ensemble (C4 — niveau conteneurs)

```
                         ┌──────────────────────────── Navigateur ─────────────────────────────┐
                         │  web (React/TS) : espaces Patient · Soignant · Administration        │
                         └───────────────▲─────────────────────────────────────────────────────┘
                                         │ HTTPS (REST · GraphQL/SSE · gRPC-Web · OIDC PKCE)
┌─────────────┐   OIDC     ┌─────────────┴──────────────┐
│  Keycloak   │◄──────────►│  api-gateway (APISIX)      │  JWT · CORS · rate-limit · gRPC-Web↔gRPC
│  (IAM)      │            │  JSON↔SOAP (body-transformer) · OTel · Prometheus
└─────────────┘            └──┬──────┬───────┬──────┬───┴──────┬───────────┬──────────┐
                              │REST  │GraphQL│gRPC  │REST/FHIR │ MCP (HTTP) │ REST     │ SOAP (admin)
                   ┌──────────▼─┐ ┌──▼─────┐ │      │          │            │          │
                   │patient-    │ │clinical│ │  ┌───▼────────┐ │  ┌─────────▼┐ ┌───────▼──┐
                   │portal (C#) │ │dashbrd │ │  │integration-│ │  │mcp-server│ │ai-copilot│
                   │REST        │ │(TS)    │ │  │hub (Kotlin)│ │  │(Python)  │ │(Python)  │
                   └──┬───▲─────┘ │GraphQL │ │  │Camel · FHIR│ │  └────┬─────┘ └──┬───▲───┘
                      │   │       └─▲───▲──┘ │  └──┬───▲─────┘ │       │ outils  │   │
                      │   │         │   │  ┌─▼─────┴┐  │ SOAP+WS-Sec  └─via gateway (token exchange)
                      │   │         │   │  │telemetry│ ┌▼───────────┐
                      │   │         │   │  │(Go) gRPC│ │cnam-soap   │
                      │   │         │   │  └──▲───┬──┘ │(Java) SOAP │
                      │   │         │   │     │   │    └────────────┘
                      │   │   ┌─────┴───┴─┐   │ gRPC bidi
                      │   └───┤care-      │ ┌─┴──────────────┐
                      │       │orchestrator│ │device-simulator│
                      │       │(Go+Temporal)│ │(Rust)          │
                      │       └──┬───▲─────┘ └────────────────┘
                      ▼          ▼   │
              ╔═══════════════════════════════════════════════╗     ┌──────────┐  ┌───────────┐
              ║ Kafka (KRaft) — événements CloudEvents         ║     │PostgreSQL│  │ Temporal  │
              ╚═══════════════════════════════════════════════╝     │ (1 base/ │  │ (dev srv) │
                                                                     │ service) │  └───────────┘
                Observabilité : OpenTelemetry → grafana/otel-lgtm    └──────────┘
```

Les diagrammes C4 complets (contexte, conteneurs, composants clés), BPMN et séquences sont produits sous
`docs/architecture/diagrams/` et intégrés au PDF.

---

## 4. Catalogue des services

Chaque service : un dossier `services/<nom>/`, un `Dockerfile` multi-étapes (contexte de build = racine du dépôt,
pour accéder à `contracts/`), un `README.md`, des tests, des sondes de santé, l'export OpenTelemetry, des logs JSON.

| # | Service | Langage / framework | Protocole exposé | Rôle | Port interne |
|---|---|---|---|---|---|
| S1 | `cnam-soap` | **Java 25**, Spring Boot 4.1, Spring-WS 5, WSS4J | **SOAP 1.1/1.2 + WSDL** | Système legacy CNAM + Dossier Patient Informatisé (DPI) certifié | 8081 |
| S2 | `patient-portal` | **C# / .NET 10** (LTS), ASP.NET Core Minimal APIs, EF Core | **REST + OpenAPI 3.1** | Portail patient : profil, créneaux, rendez-vous, ordonnances, ambulances | 8083 |
| S3 | `clinical-dashboard` | **TypeScript**, Node.js LTS, GraphQL Yoga | **GraphQL (SDL)** + SSE | Tableau de bord médical consolidé (CQRS read-model) | 4000 |
| S4 | `telemetry` | **Go 1.27**, grpc-go, protovalidate | **gRPC (.proto)** | Ingestion IoT temps réel, moteur NEWS2/chute, alertes | 9090 (gRPC), 8084 (HTTP santé) |
| S5 | `integration-hub` | **Kotlin** (JVM 25), Apache Camel 4, HAPI FHIR R5 | gRPC + REST/FHIR | Médiation & traduction de protocoles, couche anti-corruption CNAM | 8082 (HTTP), 9082 (gRPC) |
| S6 | `care-orchestrator` | **Go 1.27**, Temporal Go SDK | (interne) | Orchestration du processus « prise en charge d'urgence » (saga) | 8085 (HTTP santé) |
| S7 | `ai-copilot` | **Python 3.14**, FastAPI, SDK Anthropic | REST | Fiche d'intervention IA, assistant patient, détection d'anomalies | 8086 |
| S8 | `mcp-server` | **Python 3.14**, SDK MCP officiel | **MCP (Streamable HTTP)** | Expose les capacités de la plateforme aux agents IA | 8087 |
| S9 | `device-simulator` | **Rust** (édition 2024), tokio, tonic | client gRPC + petite API REST de contrôle | Capteurs IoT virtuels avec scénarios cliniques | 8088 |
| W | `web` | **TypeScript**, React 19, Vite, TanStack, Tailwind 4, shadcn/ui | — | Client Web unique (servi par nginx) | 8080 |
| G | `api-gateway` | **Apache APISIX 3.20** (mode standalone, sans etcd) | HTTP | Point d'entrée unique | 9080 → hôte **8000** |

**Justification polyglotte (une phrase par service, à défendre à l'oral) :**
- S1 Java : l'écosystème le plus mature pour SOAP/WS-Security (Spring-WS, WSS4J) ; Go et Rust n'ont pas de pile SOAP mûre (recherche 01) — c'est aussi le profil réaliste d'un système « legacy » institutionnel.
- S2 C#/.NET : génération OpenAPI 3.1 native, EF Core, référence en SI d'entreprise.
- S3 TypeScript : écosystème GraphQL le plus riche (Yoga, DataLoader, codegen), même langage que le client Web.
- S4 Go : concurrence légère (goroutines) et empreinte mémoire minime pour des milliers de flux ; gRPC est né dans cet écosystème.
- S5 Kotlin + Camel : Apache Camel est l'implémentation de référence des *Enterprise Integration Patterns* [EIP] ; HAPI FHIR est la bibliothèque FHIR de référence (JVM).
- S6 Go + Temporal : Temporal est écrit en Go, son SDK Go est le plus abouti ; exécution durable des sagas.
- S7/S8 Python : écosystème IA/ML et SDK MCP/Anthropic de référence.
- S9 Rust : langage des systèmes embarqués/IoT (sûreté mémoire, binaire minuscule) — réaliste pour un firmware de capteur.

---

## 5. Données de référence partagées (jeu fictif)

Tous les services alimentent leurs bases avec **le même jeu de données** (identifiants fixes) pour que les
parcours de bout en bout fonctionnent. Le fichier de vérité est `contracts/seed/seed-data.yaml` (produit en M1) ;
chaque service en dérive ses migrations de données.

### 5.1 Patients (fictifs)
| patientId | identifiantUnique CNAM (hypothèse 10 car.) | Nom | Âge/Sexe | Service | Pathologie / APCI | Filière | Particularité démo |
|---|---|---|---|---|---|---|---|
| `0190a000-0000-7000-8000-000000000001` | `1987654301` | Ahmed Ben Salah | 67 M | Cardiologie | Insuffisance cardiaque (APCI) + HTA | PUBLIQUE | Scénario **infarctus** |
| `…0002` | `1987654302` | Fatma Trabelsi | 72 F | Pneumologie | BPCO (APCI) — **échelle SpO2 n°2 NEWS2** | PRIVEE (médecin de famille Dr Dridi) | Scénario **détresse respiratoire** |
| `…0003` | `1987654303` | Mohamed Gharbi | 58 M | Endocrinologie | Diabète type 2 (APCI) + coronaropathie | PRIVEE | Suivi stable |
| `…0004` | `1987654304` | Leila Mansouri | 45 F | Cardiologie | Fibrillation auriculaire | REMBOURSEMENT | Scénario **tachycardie** |
| `…0005` | `1987654305` | Youssef Hammami | 80 M | Gériatrie | Risque de chute | PUBLIQUE | Scénario **chute** |
| `…0006` | `1987654306` | Salma Jaziri | 34 F | Urgences | Suivi post-opératoire | PUBLIQUE, **droits fermés** | Urgence prise en charge **malgré** droits fermés → facturation « à régulariser » |

### 5.2 Soignants et comptes (Keycloak, mots de passe de démonstration uniquement)
| Compte | Rôle(s) | Personne |
|---|---|---|
| `dr.belhadj` | `medecin` | Dr Karim Belhadj — cardiologue |
| `dr.chaabane` | `medecin` | Dr Ines Chaabane — pneumologue |
| `dr.dridi` | `medecin` | Dr Sami Dridi — médecin de famille |
| `inf.ayari` | `infirmier` | Nour Ayari — infirmière |
| `admin.nabd` | `admin` | Administrateur plateforme |
| `ahmed.bensalah` … `salma.jaziri` | `patient` (+ attribut `patient_id`) | Patients 1 à 6 |

Comptes de service (client credentials) : `svc-orchestrator`, `svc-hub`, `svc-dashboard`, `svc-ai`, `svc-mcp`, `svc-simulator`.

### 5.3 Règles CNAM (sources : recherche 03, Décret 2007-1367, conventions)
- Filières : `PUBLIQUE` (carte bleue), `PRIVEE` (carte jaune, médecin de famille obligatoire), `REMBOURSEMENT` (carte verte).
- Taux : consultation 70 %, acte médical 80 %, paramédical 70 %, radiologie/biologie 75 %, dentaire 50 %,
  médicaments V/E/I 100/85/40 % du tarif de référence, **APCI 100 % hors plafond**.
- Plafond annuel 2024 : 450 TND (assuré seul) → 1 350 TND (≥ 4 ayants droit) ; table complète en recherche 03 §A.5.
- Lettres-clés et valeurs 2021 (recherche 03 §A.8) : C 30, Cs 45, KE 3,000, KC 6, Z 1,500, B 0,280, etc.
- Délais : dépôt de bulletin 60 jours ; note d'honoraires tiers-payant 90 jours.
- Montants en TND à 3 décimales (millimes) — stockés en entier (millimes).
- Hypothèses explicitement marquées : format exact de l'identifiant unique, contenu de la vignette, CODE_PCT fictifs.

### 5.4 Signes vitaux (LOINC) et NEWS2
- Codes LOINC (recherche 03 §B.3) : FC 8867-4, FR 9279-1, SpO2 59408-5 (et 2708-6), PAS 8480-6, PAD 8462-4,
  température 8310-5, glycémie (selon §B.3).
- Score **NEWS2** (RCP 2017, recherche 03 §B.4) implémenté **exactement** selon la table officielle, avec échelle
  SpO2 n°1 et n°2, bandes de risque 0 / 1–4 / un paramètre à 3 / 5–6 / ≥ 7.
- Détection de chute : automate à 3 phases (chute libre → impact ≥ 3,5 g → immobilité 30 s) avec fenêtre d'annulation.
- Anti-rebond : persistance sur N échantillons consécutifs, hystérésis pour éviter les alertes en rafale.

---

## 6. Contrats (approche *contract-first*)

Tous les contrats vivent dans `contracts/` et sont la source de vérité ; les services génèrent leur code à partir d'eux.

| Dossier | Contenu | Outillage |
|---|---|---|
| `contracts/wsdl/` | `cnam.xsd`, `cnam.wsdl` (document/literal wrapped, WS-I BP) | JAXB (S1, S5) |
| `contracts/openapi/` | `patient-portal.v1.yaml` (OpenAPI 3.1) | Spectral (lint), Schemathesis (tests) |
| `contracts/graphql/` | `clinical-dashboard.graphql` (SDL) | GraphQL Code Generator, graphql-inspector |
| `contracts/proto/` | module Buf : `nabd/telemetry/v1`, `nabd/coverage/v1`, `nabd/events/v1` | `buf lint`, `buf breaking`, protovalidate |
| `contracts/asyncapi/` | `nabd-events.v1.yaml` (AsyncAPI 3) | — |
| `contracts/jsonschema/` | schémas JSON des événements de domaine | validation dans les tests |
| `contracts/fhir/` | profils/mappings canoniques (CNAM ↔ FHIR, portail ↔ FHIR, télémétrie ↔ FHIR) | HAPI FHIR (S5) |
| `contracts/seed/` | `seed-data.yaml` | utilisé par toutes les migrations de seed |

### 6.1 SOAP — `cnam-soap` (S1)
Espace de noms `http://nabd.tn/cnam/v1`. Opérations (noms français, conformément au cahier des charges) :
1. `verifierDroitsCNAM(identifiantUnique, qualite, rang, dateSoins, codeConventionnel, typePrestation)` → `DroitsAssurance`
   (droits ouverts, filière, plafond, consommé, reliquat, APCI actives, taux applicable).
2. `emettreFeuilleDeSoins(FeuilleDeSoins)` → feuille de soins **certifiée** : numéro BS, montant total, part CNAM,
   ticket modérateur, reliquat après, statut, **signature XML (XMLDSig enveloppée)** du document émis.
3. `consulterHistorique(identifiantUnique, dateDebut, dateFin)` → historique médical certifié (actes, diagnostics CIM-10,
   bulletins et décisions APCI) + consommation du plafond.
4. `comparerPrisesEnCharge(identifiantUnique, prestationA, prestationB)` → comparaison des garanties de deux prises
   en charge (taux, base, part CNAM, reste à charge, hors-plafond) — exigence explicite du sujet.
5. `consulterDossierPatient(identifiantUnique)` → résumé DPI (antécédents, allergies, traitements en cours, APCI).
Règles de calcul et codes d'erreur : recherche 03 §D.2. Fautes SOAP avec `detail/codeErreur`
(`ASSURE_INCONNU`, `DROITS_FERMES`, `CARTE_EXPIREE`, `PLAFOND_ATTEINT`, `DELAI_DEPOT_DEPASSE`,
`MEDECIN_FAMILLE_REQUIS`, `ACCORD_PREALABLE_REQUIS`, `PRESTATAIRE_NON_CONVENTIONNE`, `MEDICAMENT_NON_REMBOURSABLE`).
**Sécurité** : WS-Security `UsernameToken` (mot de passe *digest*) + `Timestamp` obligatoires ; réponse
`emettreFeuilleDeSoins` signée (certificat de démonstration généré au build, jamais commité).

### 6.2 REST — `patient-portal` (S2)
Base `/api/v1`. Ressources :
- `GET/PATCH /patients/{patientId}` — profil et coordonnées (PATCH = JSON Merge Patch, RFC 7396).
- `GET /practitioners`, `GET /practitioners/{id}/slots?from&to` — créneaux disponibles.
- `GET/POST /patients/{patientId}/appointments`, `GET/PUT/DELETE /appointments/{id}` — CRUD rendez-vous.
- `GET /patients/{patientId}/prescriptions` — historique des ordonnances (lignes avec CODE_PCT, DCI, catégorie V/E/I).
- `POST /emergency/appointments` — réservation d'un créneau d'urgence (usage orchestrateur).
- `POST /emergency/ambulance-dispatches`, `GET /emergency/ambulance-dispatches/{id}`, `POST …/{id}/cancel`.
Conventions : erreurs **RFC 9457** (`application/problem+json`) ; **`Idempotency-Key`** obligatoire sur les POST
non idempotents (draft IETF) ; **ETag / If-Match** (concurrence optimiste) sur PUT/PATCH ; pagination par curseur avec
en-tête `Link` (RFC 8288) ; identifiants UUIDv7 (RFC 9562) ; dates ISO 8601 UTC ; autorisation par rôle + par
ressource (un patient n'accède qu'à ses données, via la claim `patient_id`).
Événements publiés via **outbox transactionnelle** [MS-OUTBOX] : rendez-vous réservé/annulé, ambulance dépêchée/annulée.

### 6.3 GraphQL — `clinical-dashboard` (S3)
- `Query.patient(id)` : vue 360° en **une requête** (profil, dernières constantes, NEWS2, alertes récentes, traitement
  en cours, couverture CNAM, interventions).
- `Query.patients(filter: {service, pathology, riskLevel, search}, first, after)` : filtrage dynamique, pagination
  *Relay Cursor Connections*.
- `Query.careHistory(patientId, groupBy: DAY|WEEK|MONTH, from, to)` : agrégation à la demande.
- `Query.interventions(status)`, `Query.intervention(id)` : fiches d'intervention d'urgence + étape courante du processus.
- `Mutation.publishInterventionSheet(input)` (compte de service orchestrateur uniquement),
  `Mutation.acknowledgeIntervention(id, note)`, `Mutation.markFalseAlarm(id, reason)` (médecin).
- `Subscription.alertRaised(patientId?)`, `Subscription.interventionUpdated(id?)`, `Subscription.vitalsUpdated(patientId)`
  — transport **SSE** (GraphQL over SSE).
Qualité : DataLoader (anti N+1), limites de profondeur/coût, **documents persistés** en production, codes d'erreur
dans `extensions.code`, autorisation au niveau champ (données sensibles masquées selon le rôle).

### 6.4 gRPC — `telemetry` (S4)
Paquet `nabd.telemetry.v1` :
- `DeviceGateway.Connect(stream DeviceMessage) returns (stream ServerMessage)` — **bidirectionnel** : le capteur envoie
  constantes (`VitalSample`), accéléromètre (`MotionSample`), battement de cœur ; le serveur renvoie accusés et
  **commandes** (ex. augmenter la fréquence d'échantillonnage quand le patient se dégrade).
- `MonitoringService.WatchVitals(WatchVitalsRequest) returns (stream VitalSample)` — flux serveur (consommé par le
  navigateur via **gRPC-Web** à travers la gateway).
- `MonitoringService.GetVitalsWindow(...)` — fenêtre agrégée (min/max/moy, dernière valeur, NEWS2 courant).
- `AlertService.SubscribeAlerts(AlertFilter) returns (stream Alert)`, `AlertService.AcknowledgeAlert(...)`, `ListAlerts(...)`.
- Service standard `grpc.health.v1.Health` + réflexion serveur.
Erreurs : `google.rpc.Status` avec détails (`ErrorInfo`, `BadRequest`). Validation : **protovalidate**.

### 6.5 Service de médiation — `integration-hub` (S5)
Paquet gRPC `nabd.coverage.v1` (API moderne de la couverture, consommée par l'orchestrateur) :
`CheckCoverage`, `IssueCareSheet`, `GetCertifiedHistory`, `ComparePrestations`, `GetPatientRecord`.
API REST/FHIR (consommée par le portail, le dashboard, le MCP) :
- `GET /fhir/Patient/{patientId}`, `POST /fhir/CoverageEligibilityRequest/$check` → `CoverageEligibilityResponse`,
  `GET /fhir/ExplanationOfBenefit?patient=…`, `POST /fhir/Claim/$submit` → `ClaimResponse`.
- **Laboratoire de traduction** `POST /translate` : convertit un même message entre `application/soap+xml`,
  `application/xml`, `application/json`, `application/fhir+json`, `application/x-protobuf` (+ rendu JSON du protobuf)
  et renvoie toutes les représentations (utilisé par la page « Laboratoire de protocoles » du client Web et par le MCP).
Patterns implémentés et nommés dans le code : *Canonical Data Model* (FHIR R5), *Message Translator*, *Normalizer*,
*Content-Based Router*, *Content Enricher*, *Anti-Corruption Layer*, *Circuit Breaker*, *Dead Letter Channel* [EIP], [DDD-ACL].

### 6.6 Événements (Kafka) — AsyncAPI 3
Format **CloudEvents 1.0**, mode *binaire* (attributs dans les en-têtes `ce_*`), `ce_source` = `/nabd/<service>`,
`ce_type` = `tn.nabd.<domaine>.<evenement>.v1`, clé de partition = `patientId`, en-têtes `traceparent` et `correlationid`.
Charges utiles JSON (JSON Schema) sauf le flux haute fréquence des constantes (Protobuf).

| Topic | Producteur | Consommateurs | Contenu |
|---|---|---|---|
| `nabd.telemetry.vitals.v1` | telemetry | ai-copilot | Lots de constantes (Protobuf) |
| `nabd.telemetry.alerts.v1` | telemetry | care-orchestrator, clinical-dashboard | `alert.raised`, `alert.acknowledged` |
| `nabd.ai.anomalies.v1` | ai-copilot | clinical-dashboard | Pré-alertes ML (signal faible, non décisionnel) |
| `nabd.portal.appointments.v1` | patient-portal (outbox) | clinical-dashboard | `appointment.booked/cancelled` |
| `nabd.portal.dispatches.v1` | patient-portal (outbox) | clinical-dashboard | `ambulance.dispatched/cancelled` |
| `nabd.care.interventions.v1` | care-orchestrator | clinical-dashboard | `intervention.step.changed`, `intervention.completed` |
| `nabd.care.commands.v1` | clinical-dashboard | care-orchestrator | `intervention.acknowledge`, `intervention.false-alarm` |
| `<topic>.dlq.<consommateur>` | tous | ops | *Dead Letter Channel* après N tentatives |

Consommateurs **idempotents** [MS-IDEMPOTENT-CONSUMER] (déduplication par `ce_id`).

---

## 7. Processus métier : prise en charge automatisée d'une urgence à domicile

Modélisé en **BPMN 2.0** (`docs/architecture/diagrams/emergency-care.bpmn`) et exécuté par **Temporal**
(`EmergencyCareWorkflow`, identifiant de workflow = `alertId` → démarrage *exactement une fois*).

1. **Déclenchement** — `telemetry` détecte un dépassement de seuil (NEWS2 ≥ 7, paramètre rouge, chute confirmée,
   suspicion d'événement cardiaque) et publie `alert.raised` ; l'orchestrateur le consomme et démarre le workflow.
2. **Contexte patient** — `integration-hub.GetPatientRecord` → SOAP `consulterDossierPatient` (DPI certifié, allergies, traitements).
3. **Vérification de couverture** — `integration-hub.CheckCoverage` → SOAP `verifierDroitsCNAM`.
   Règle éthique : **une urgence n'est jamais refusée** ; si droits fermés → intervention poursuivie, facturation
   marquée « à régulariser ».
4. **Décision d'orientation** (règles explicites) : risque élevé / chute avec immobilité → `POST /emergency/ambulance-dispatches` ;
   risque moyen → `POST /emergency/appointments` (téléconsultation d'urgence). Appels avec `Idempotency-Key`.
5. **Fiche d'intervention enrichie par IA** — `ai-copilot` (délai max, **repli déterministe** si indisponible).
6. **Publication** — mutation GraphQL `publishInterventionSheet` → affichage immédiat chez le médecin (subscription SSE).
7. **Attente d'acquittement médical** (signal Temporal via `nabd.care.commands.v1`) avec **minuterie d'escalade**
   (ex. 2 min en démo) → notification d'un second médecin.
8. **Clôture** — `IssueCareSheet` → SOAP `emettreFeuilleDeSoins` (feuille de soins certifiée et signée).
**Compensations (saga)** [MS-SAGA] : fausse alerte confirmée par le médecin → annulation de l'ambulance et/ou
libération du créneau ; échec d'une étape après réservation → compensation dans l'ordre inverse.
Chaque changement d'étape publie `intervention.step.changed` → le client Web surligne l'étape active sur le diagramme BPMN.

---

## 8. IA et MCP

### 8.1 Principes (OWASP Top 10 LLM 2025, NIST AI RMF)
- Le LLM n'est **jamais** dans le chemin de décision d'une alerte (règles NEWS2 déterministes).
- Humain dans la boucle : la fiche IA est une **aide**, validée par le médecin.
- Pseudonymisation des données avant envoi au LLM (pas de nom, pas d'identifiant CNAM) ; journal d'audit.
- Sorties **structurées** (schéma JSON validé) ; gestion des refus ; repli déterministe si clé absente/erreur/délai.
- Port `LlmProvider` (architecture hexagonale) : adaptateur **Anthropic** (modèle par défaut `claude-opus-5-5`,
  configurable par variable d'environnement), adaptateur **Ollama** optionnel (profil `ai-local`), adaptateur **règles**.

### 8.2 Fonctions IA (`ai-copilot`)
1. **Fiche d'intervention d'urgence** : synthèse en français à partir du contexte structuré (constantes, tendance,
   décomposition NEWS2, antécédents, couverture) avec traçabilité (chaque affirmation référence une donnée source).
2. **Assistant patient** (portail) : questions sur rendez-vous/ordonnances, prise de rendez-vous en langage naturel.
   L'assistant est un **client MCP** du `mcp-server` (il utilise les mêmes outils que les agents externes), avec un
   jeton du patient obtenu par **échange de jeton** (RFC 8693) → moindre privilège.
3. **Détection d'anomalies en flux** (ML non supervisé, en ligne) sur `nabd.telemetry.vitals.v1` → pré-alertes
   `nabd.ai.anomalies.v1` (signal faible, affiché, jamais décisionnel).

### 8.3 Serveur MCP (`mcp-server`)
Spécification MCP **2026-07-28** (transport Streamable HTTP **sans état**). Serveur protégé = **ressource OAuth 2.1**
(métadonnées RFC 9728, Keycloak comme serveur d'autorisation). Le jeton entrant n'est **jamais** relayé tel quel :
échange de jeton vers l'audience `nabd-api`.
- Outils : `search_patients`, `get_patient_summary`, `get_latest_vitals`, `list_active_alerts`, `check_cnam_coverage`,
  `find_available_slots`, `book_appointment`, `get_intervention_status`, `translate_message`.
- Ressources : `nabd://patients/{id}/fhir`, `nabd://protocols/news2`, `nabd://cnam/tarifs`.
- Prompts : `briefing_urgence`, `resume_patient`.
- Démo : Claude Desktop / Claude Code connectés au serveur MCP interrogent la plateforme en langage naturel.

---

## 9. Sécurité

| Couche | Mesure |
|---|---|
| Identité | Keycloak 26 (realm `nabd`), OIDC Authorization Code + **PKCE** pour le Web, client credentials pour les services, échange de jeton |
| Gateway | Validation JWT, CORS strict, limitation de débit, en-têtes de sécurité, taille max des corps |
| Services | **Défense en profondeur** : chaque service revalide le JWT (émetteur, audience, rôles) — *zero trust* [NIST-ZT] |
| SOAP | WS-Security UsernameToken + Timestamp ; signature XMLDSig des feuilles de soins |
| Données | Principe de moindre privilège par rôle et par ressource ; données sensibles masquées ; audit des accès (Loi organique 2004-63) |
| Secrets | `.env` non versionné + `.env.example` ; certificats générés localement |
| Chaîne d'approvisionnement | Versions épinglées (images par tag précis, Actions GitHub par SHA, dépendances verrouillées), SBOM |
| API | Contrôles OWASP API Top 10 2023 (BOLA, authentification, exposition excessive, ressources) |

---

## 10. Résilience
- **Timeouts** explicites sur tous les appels sortants ; **retries** avec backoff exponentiel + jitter, uniquement sur
  opérations idempotentes ; **disjoncteurs** (Resilience4j côté JVM, Polly côté .NET, équivalents Go/Python).
- **Saga** durable (Temporal) avec compensations ; **outbox transactionnelle** ; **consommateurs idempotents** ; **DLQ**.
- Dégradation gracieuse : IA indisponible → repli ; hub indisponible → l'orchestrateur réessaie (activité Temporal
  persistée) sans perdre l'urgence.
- Sondes `GET /health/live` et `GET /health/ready` (HTTP) et `grpc.health.v1` ; `depends_on: condition: service_healthy`.

## 11. Observabilité
- **OpenTelemetry** partout (traces, métriques, logs) → OTLP `http://otel-lgtm:4317` (profil `observability`).
- Propagation **W3C Trace Context** à travers HTTP, gRPC, SOAP (en-têtes HTTP), Kafka (en-têtes) et Temporal (intercepteurs)
  → une alerte se suit de bout en bout dans Grafana Tempo.
- Logs JSON : `timestamp, level, service, trace_id, span_id, correlation_id, message`.
- Tableaux de bord Grafana : signaux d'or (latence, trafic, erreurs, saturation) [SRE] + métriques métier
  (alertes/min, durée de prise en charge, NEWS2 moyen).
- SLO de démonstration : alerte critique → fiche affichée chez le médecin en **< 5 s** (p95).

## 12. Déploiement
- `deploy/compose/` : `compose.yaml` + profils — `core` (par défaut), `observability`, `tools` (Kafka UI),
  `ai-local` (Ollama). Une seule commande : `docker compose up -d`.
- Infrastructure : PostgreSQL 18 (une base + un rôle par service, isolation logique), Kafka 4.4 natif (KRaft, image
  GraalVM légère), Temporal (serveur de dev + UI), Keycloak 26.8, APISIX 3.20 standalone.
- Limites mémoire par conteneur ; JVM réglées (`-XX:MaxRAMPercentage`) ; budget `core` ≈ 3–4 Go.
- Kubernetes (optionnel, jalon final) : manifestes/Helm 4 pour `kind`, Envoy Gateway / Gateway API.
- CI GitHub Actions : lint + tests + build par service (filtres de chemins), `buf breaking`, construction des images.

## 13. Tests
| Niveau | Outils |
|---|---|
| Unitaires | JUnit 5 (S1, S5), xUnit (S2), Vitest (S3, W), `go test` (S4, S6), pytest (S7, S8), `cargo test` (S9) |
| Contrats | `buf lint/breaking`, Spectral + Schemathesis (OpenAPI), graphql-inspector, validation XSD des messages SOAP |
| Intégration | Testcontainers (PostgreSQL, Kafka) ; environnement de test Temporal |
| Bout en bout | Playwright : scénario infarctus → fiche affichée → acquittement → feuille de soins émise |
| Charge | k6 (gRPC streaming, REST) |

## 14. Arborescence du dépôt
```
contracts/  (wsdl, openapi, graphql, proto, asyncapi, jsonschema, fhir, seed)
services/   (cnam-soap, patient-portal, clinical-dashboard, telemetry, integration-hub,
             care-orchestrator, ai-copilot, mcp-server, device-simulator)
web/
platform/   (gateway, keycloak, postgres, kafka, observability)
deploy/     (compose, k8s)
tests/      (e2e, load)
docs/       (architecture, adr, research, diagrams)
```

## 15. Jalons de livraison
| Jalon | Contenu |
|---|---|
| M0 Fondations | Dépôt, conventions, cette spécification, gabarit ADR |
| M1 Contrats | WSDL/XSD, OpenAPI, SDL, .proto, AsyncAPI, JSON Schema, mappings FHIR, jeu de données |
| M2 Plateforme | Compose (infra), Keycloak, APISIX, PostgreSQL, Kafka, Temporal, observabilité |
| M3 Services cœur | cnam-soap, patient-portal, telemetry, device-simulator |
| M4 Intégration | integration-hub, care-orchestrator, clinical-dashboard |
| M5 IA | ai-copilot, mcp-server |
| M6 Client Web | Espaces patient, soignant, administration ; laboratoire de protocoles ; BPMN en direct |
| M7 Qualité | Tests E2E, charge, CI |
| M8 Documentation | arc42, ADR, diagrammes C4/BPMN/séquences, PDF d'architecture ; Kubernetes optionnel |

## 16. Décisions laissées à l'implémentation
- Versions de correctif exactes (dernière version stable compatible au moment du build, épinglée dans le fichier de verrouillage).
- Si Apache Camel ne supporte pas encore Spring Boot 4.1 : basculer `integration-hub` sur Quarkus + Camel Quarkus (ADR à rédiger).
- Client Kafka par langage : bibliothèque maintenue (ex. franz-go en Go, Confluent.Kafka en .NET, client Confluent en JS/Python).
- Bibliothèque de graphiques temps réel du client Web (performances en flux continu prioritaires).
