<!--
  Source du PDF d'architecture. Assemblé par build-pdf.mjs :
    <!-- include arc42 N -->        section « ## N. » de ../arc42.md (titres remontés d'un niveau)
    <!-- include arc42 N.M -->      sous-section « ### N.M » de ../arc42.md (sans son titre)
    <!-- excerpt chemin a-b lang --> lignes a à b d'un fichier du dépôt
    <!-- adr-table -->              table des décisions de ../../adr/README.md
    <!-- bibliography -->           clés citées, résolues dans docs/research/04-architecture-references.md
  Un titre de niveau 1 ouvre un chapitre sur une nouvelle page.
-->

# 1. Synthèse

**Nabd** (نبض, « pouls ») est une plateforme d'hôpital connecté et de suivi de santé à domicile. Elle répond au
sujet du module *Service Oriented Computing* : faire coopérer des systèmes de santé hétérogènes, chacun dans son
protocole, derrière un client Web unique.

**Ce qui est livré.** Neuf services en sept langages, un client Web, une passerelle et leur infrastructure :

| Exigence du sujet | Réponse |
|---|---|
| Service SOAP | `cnam-soap` (Java) : assurance maladie et dossier certifié, WS-Security, feuilles de soins signées |
| Service REST | `patient-portal` (C#) : rendez-vous, ordonnances, profil, ambulances |
| Service GraphQL | `clinical-dashboard` (TypeScript) : vue 360° du patient, filtres, agrégats, abonnements |
| Service gRPC | `telemetry` (Go) : flux bidirectionnel de capteurs, score NEWS2, alertes |
| Orchestration | `care-orchestrator` (Go + Temporal) : saga « prise en charge d'urgence », modélisée en BPMN |
| API Gateway, client unique | Apache APISIX ; client React |
| Ajouts | `integration-hub` (médiation, FHIR R5), `ai-copilot`, `mcp-server`, `device-simulator` (Rust), Kafka, Keycloak, OpenTelemetry |

**L'idée directrice.** Pas de bus central « intelligent » : chaque service garde son protocole natif ; la traduction
n'a lieu qu'aux frontières, dans un service de médiation dédié qui isole le système legacy ; les faits métier
circulent sur Kafka ; le processus d'urgence est une saga durable.

**Trois engagements qui distinguent la conception.**

1. **Une urgence n'est jamais refusée ni défaite.** Des droits d'assurance fermés sont une information, pas une
   erreur ; une panne de l'IA ou de la facturation n'annule jamais une ambulance. Seul un médecin peut déclencher
   une compensation.
2. **L'IA aide, elle ne décide pas.** La détection repose sur des règles cliniques déterministes. Le modèle de
   langage rédige une fiche après que les secours sont engagés, et un repli par règles garantit la démonstration
   hors ligne.
3. **Les contrats sont le seul couplage.** WSDL, OpenAPI, SDL GraphQL, `.proto`, AsyncAPI et correspondances FHIR
   ont été écrits et relus avant le premier service.

**État au 2026-11-22.** Les dix composants applicatifs sont réalisés et fusionnés, avec 1 294 tests locaux et un
Dockerfile chacun. **Limite à connaître :** pendant la réalisation, aucun conteneur n'a été lancé ; la pile complète
n'a donc pas encore été exécutée de bout en bout. Les tests d'intégration sur infrastructure réelle, les scénarios
de bout en bout, les tests de charge et l'intégration continue sont écrits mais non exécutés (chapitre 12).

Chaque choix est consigné dans une décision d'architecture sourcée (chapitre 11) ; les références entre crochets
sont résolues dans la bibliographie (chapitre 14).

# 2. Contexte et besoins

## 2.1 Le problème

Un établissement de santé fait cohabiter un système d'assurance maladie institutionnel en SOAP, un portail patient
en REST, un tableau de bord médical en GraphQL et des objets connectés qui exigent un transport à faible latence,
gRPC. Le sujet demande une plateforme de services interopérables pour un hôpital connecté et un réseau de suivi à
domicile, exposée par un client Web unique aux praticiens, aux patients et aux administrateurs.

## 2.2 Contexte du système

<!-- include arc42 3 -->

## 2.3 Couverture du cahier des charges

Chaque exigence du sujet et l'endroit où elle est satisfaite.

| Exigence du sujet | Où elle est satisfaite |
|---|---|
| **Au moins 4 services, chacun sur un protocole différent** | `cnam-soap` (SOAP), `patient-portal` (REST), `clinical-dashboard` (GraphQL), `telemetry` (gRPC) |
| SOAP — vérification des droits et de la couverture pour une prestation | Opération `verifierDroitsCNAM` |
| SOAP — enregistrement des actes, feuilles de soins certifiées | `emettreFeuilleDeSoins` : numéro, part CNAM, ticket modérateur, signature XMLDSig |
| SOAP — historique médical certifié | `consulterHistorique`, `consulterDossierPatient` |
| SOAP — comparaison des garanties entre deux prises en charge | `comparerPrisesEnCharge` |
| SOAP — nomenclatures officielles (identifiant unique, lettres-clés, taux) | `contracts/wsdl/cnam.xsd` ; filières, lettres-clés, taux et plafonds tirés de `docs/research/03` ; hypothèses marquées |
| SOAP — système legacy « sécurisé » | WS-Security `UsernameToken` + `Timestamp` |
| REST — créneaux, prise et modification de rendez-vous (CRUD) | `/practitioners/{id}/slots`, `/patients/{id}/appointments`, `/appointments/{id}` (GET, PUT, DELETE) |
| REST — historique des prescriptions et ordonnances | `GET /patients/{id}/prescriptions` |
| REST — mise à jour du profil et des coordonnées | `PATCH /patients/{id}` (JSON Merge Patch, `ETag` / `If-Match`) |
| GraphQL — profil, constantes, alertes et traitement en une requête | `Query.patient(id)` |
| GraphQL — filtrage par service, pathologie, niveau de risque | `Query.patients(filter, first, after)` |
| GraphQL — agrégation à la demande de l'historique de soins | `Query.careHistory(patientId, groupBy, from, to)` |
| gRPC — streaming continu des capteurs | `DeviceGateway.Connect` (flux bidirectionnel) ; capteur virtuel `device-simulator` |
| gRPC — détection immédiate et alertes prioritaires (crise cardiaque, détresse respiratoire, chute) | Moteur NEWS2 et automate de chute de `telemetry` ; `AlertService.SubscribeAlerts` ; scénarios infarctus, détresse respiratoire, tachycardie, chute |
| **Partie A** — un service qui modélise et orchestre un processus métier | `care-orchestrator` : `EmergencyCareWorkflow`, modèle BPMN |
| Étape 1 — recevoir une alerte temps réel via gRPC | Capteur → `telemetry` (gRPC) → `alert.raised` → orchestrateur |
| Étape 2 — dossier patient et couverture via SOAP | `GetPatientRecord`, `CheckCoverage` → hub → SOAP |
| Étape 3 — réserver un créneau d'urgence ou envoyer une ambulance via REST | `POST /emergency/appointments`, `POST /emergency/ambulance-dispatches` |
| Étape 4 — afficher la fiche d'intervention enrichie via GraphQL | Mutation `publishInterventionSheet`, abonnement `interventionUpdated` |
| **Partie B** — une API Gateway centralisant les accès | Apache APISIX, seul port publié (8000) |
| Un client Web consommant les services via la Gateway | `web` : espaces patient, soignant, administration |
| Un Dockerfile par microservice | `services/<nom>/Dockerfile` (neuf) et `web/Dockerfile` |
| Documentation : OpenAPI, WSDL, SDL, `.proto` | Dossier `contracts/` (chapitre 4) |
| « Ajouter des services, complexifier l'orchestration, enrichir le client » | Médiation FHIR, IA, serveur MCP, Kafka, compensations et escalade, BPMN en direct, laboratoire de protocoles |

## 2.4 Contraintes et organisation

<!-- include arc42 2 -->

# 3. Architecture

## 3.1 Objectifs de qualité

<!-- include arc42 1.2 -->

## 3.2 Stratégie de solution

<!-- include arc42 4 -->

<!-- include arc42 5 -->

# 4. Les quatre protocoles et la médiation

Chaque protocole est décrit par un contrat versionné dans `contracts/`. Les extraits ci-dessous sont copiés des
fichiers du dépôt.

## 4.1 SOAP — `cnam-soap`

Espace de noms `http://nabd.tn/cnam/v1`, style *document/literal wrapped*, liaisons SOAP 1.1 et 1.2. Cinq
opérations aux noms français, comme le demande le sujet. Le code Java est généré par JAXB à partir du XSD, et le
WSDL publié est le fichier du contrat, à l'identique.

<!-- excerpt contracts/wsdl/cnam.wsdl 87-97 xml -->

## 4.2 REST — `patient-portal`

OpenAPI 3.1, base `/api/v1`. Erreurs au format RFC 9457, `Idempotency-Key` obligatoire sur les créations,
concurrence optimiste par `ETag`, pagination par curseur (en-tête `Link`), identifiants UUIDv7. Les corps de
requête sont validés par les schémas du contrat lui-même.

<!-- excerpt contracts/openapi/patient-portal.v1.yaml 671-683 yaml -->

## 4.3 GraphQL — `clinical-dashboard`

Le schéma (SDL) est le contrat. Le service ne possède pas les données d'origine : il maintient un **modèle de
lecture** alimenté par Kafka [MS-CQRS], ce qui lui permet de répondre en une requête sans appeler quatre services.
Abonnements sur SSE, pagination *Relay Cursor Connections* [GQL-CONN], DataLoader, limites de profondeur et de
coût.

<!-- excerpt contracts/graphql/clinical-dashboard.graphql 723-736 graphql -->

## 4.4 gRPC — `telemetry`

Paquet `nabd.telemetry.v1`, module Buf, validation par protovalidate, service de santé standard et réflexion.

<!-- excerpt contracts/proto/nabd/telemetry/v1/telemetry.proto 558-589 proto -->

<!-- include arc42 6.4 -->

## 4.5 La médiation — `integration-hub`

L'orchestrateur ne parle pas SOAP : il consomme une API gRPC moderne que le hub traduit.

<!-- excerpt contracts/proto/nabd/coverage/v1/coverage.proto 674-690 proto -->

<!-- include arc42 6.2 -->

## 4.6 Où a lieu la traduction

<!-- include arc42 8.4 -->

## 4.7 Conventions d'erreurs

<!-- include arc42 8.5 -->

## 4.8 Événements

Les événements sont décrits en AsyncAPI 3 (`contracts/asyncapi/nabd-events.v1.yaml`) et validés par JSON Schema.
Enveloppe CloudEvents 1.0 en mode binaire : attributs dans les en-têtes Kafka `ce_*`, clé de partition =
`patientId`, en-têtes `traceparent` et `correlationid` (décision 0008).

# 5. Processus métier

## 5.1 La prise en charge d'une urgence à domicile

<!-- include arc42 6.1 -->

## 5.2 Règles éthiques de la saga

Une saga classique annule tout ce qui a été fait dès qu'une étape échoue. Pour une urgence médicale, cette
symétrie serait dangereuse. Les règles retenues (décisions 0013 et 0014) :

| Règle | Conséquence concrète |
|---|---|
| **Une urgence n'est jamais refusée** | Droits fermés, carte expirée ou assuré inconnu sont des valeurs de réponse ; les secours sont engagés et la facturation passe « à régulariser » |
| **Seule une décision clinique compense** | L'ambulance n'est annulée, le créneau n'est libéré, que sur le signal « fausse alerte » d'un médecin |
| **Une panne annexe ne défait pas des soins** | Fiche IA, publication, feuille de soins : réessai, puis étape dégradée et visible ; le processus continue |
| **On n'abandonne pas en silence** | Envoi d'ambulance réessayé pendant 15 min ; à défaut, la fiche porte « action manuelle requise » et l'escalade s'applique |
| **Un médecin est toujours prévenu** | Sans acquittement dans le délai (2 min en démonstration), un second médecin est notifié et l'attente continue |
| **Jamais deux fois** | Identifiant du workflow = identifiant de l'alerte ; clés d'idempotence sur chaque réservation |
| **Le bus ne retarde pas les soins** | Les événements d'étape sont publiés par une boîte d'envoi interne, jamais attendus sur le chemin de soins |

Cas de démonstration : Salma Jaziri (patiente fictive n°6) a des droits fermés. Elle est prise en charge comme
les autres ; sa fiche affiche la facturation « à régulariser ».

## 5.3 Réservation idempotente

<!-- include arc42 6.3 -->

# 6. IA et MCP

## 6.1 Principes

Le modèle de langage n'est **jamais** dans le chemin de décision d'une alerte (décision 0010). Ces principes
suivent l'OWASP Top 10 pour les applications LLM [OWASP-LLM-2025] et le cadre de gestion des risques du NIST
[NIST-AI-RMF].

| Garde-fou | Réalisation |
|---|---|
| Décision déterministe | NEWS2 et automate de chute dans `telemetry` ; orientation par règle explicite dans l'orchestrateur |
| IA après la décision | L'étape de fiche IA suit l'envoi des secours ; délai court, aucune nouvelle tentative |
| Repli garanti | Port `LlmProvider` : adaptateurs Anthropic (`claude-opus-5-5` par défaut), Ollama (optionnel), **règles** (ne peut pas échouer) |
| Disjoncteur | 3 échecs → 30 s sans appel au modèle, puis un essai unique |
| Sortie contrôlée | Schéma validé ; chaque affirmation référence une donnée source du contexte |
| Pseudonymisation | Ni nom ni identifiant CNAM envoyés au modèle ; journal d'audit |
| Humain dans la boucle | Le médecin acquitte ou déclare une fausse alerte |

## 6.2 Les trois fonctions de `ai-copilot`

1. **Fiche d'intervention d'urgence** (`POST /v1/briefings`, appelée par l'orchestrateur) : synthèse en français à
   partir des constantes, de la décomposition NEWS2, des antécédents et de la couverture.
2. **Assistant patient** (`POST /v1/assistant/messages`) : questions sur les rendez-vous et ordonnances, prise de
   rendez-vous en langage naturel. L'assistant est lui-même un **client MCP** : il utilise les mêmes outils que les
   agents externes, sous l'identité du patient.
3. **Détection d'anomalies en flux** sur les constantes (Half-Space Trees et z-score robuste) : des pré-alertes
   affichées comme signal faible, jamais décisionnelles.

## 6.3 Le serveur MCP

Spécification MCP 2026-07-28, transport *Streamable HTTP* **sans état**, serveur protégé OAuth 2.1 (décision 0011).
Le serveur ne détient ni donnée ni règle métier : chaque outil appelle la passerelle avec un jeton échangé.

| Type | Éléments |
|---|---|
| Outils (9) | `search_patients`, `get_patient_summary`, `get_latest_vitals`, `list_active_alerts`, `check_cnam_coverage`, `find_available_slots`, `book_appointment`, `get_intervention_status`, `translate_message` |
| Ressources (3) | `nabd://patients/{id}/fhir`, `nabd://protocols/news2`, `nabd://cnam/tarifs` |
| Prompts (2) | `briefing_urgence`, `resume_patient` |

## 6.4 Assistant patient de bout en bout

<!-- include arc42 6.5 -->

# 7. Sécurité

<!-- include arc42 8.1 -->

## Chaîne de confiance des jetons

| Appelant | Jeton présenté | Audience exigée par la cible |
|---|---|---|
| Navigateur → API | Jeton utilisateur (Authorization Code + PKCE) | `nabd-api` |
| Service → service | Jeton de service (*client credentials*, rôle `service`) | `nabd-api` |
| Hub, passerelle → `cnam-soap` | WS-Security `UsernameToken` + `Timestamp` (pas de JWT) | — |
| Assistant → serveur MCP | Jeton échangé par `svc-ai` | `svc-mcp` + portée `delegate-mcp` |
| Agent externe → serveur MCP | Jeton utilisateur avec portée `delegate-mcp` | `svc-mcp` + portée `delegate-mcp` |
| Serveur MCP → API | Jeton échangé par `svc-mcp` (même sujet, mêmes rôles, même `patient_id`) | `nabd-api` |

Un jeton émis pour les API n'ouvre pas le serveur MCP, et un jeton reçu par le serveur MCP n'est jamais relayé
(décision 0009). Les comptes et mots de passe de démonstration figurent dans `deploy/compose/README.md` ; ils
n'existent que pour un poste de développement.

# 8. Résilience et observabilité

## 8.1 Résilience

<!-- include arc42 8.2 -->

## 8.2 Idempotence

<!-- include arc42 8.6 -->

## 8.3 Observabilité

<!-- include arc42 8.3 -->

# 9. Déploiement

<!-- include arc42 7 -->

# 10. Tests et qualité

## 10.1 Tests par composant

Comptes au 2026-11-22, après les tours de revue et la vague d'intégration. Tous ces tests
s'exécutent **sans conteneur ni réseau**, grâce aux adaptateurs en mémoire placés derrière les ports de chaque
service.

| Composant | Outil | Tests locaux | Remarques |
|---|---|---|---|
| `contracts` | `validate-all.mjs` (XSD, Spectral, GraphQL, Buf, AsyncAPI, exemples, jeu de données) | 8 contrôles | Tous verts |
| Plateforme | Vérification statique de Compose, Keycloak, APISIX | 213 contrôles | Sans démarrage de la pile |
| `cnam-soap` | JUnit 5, `mvn verify` | 165 | Dont validation XSD des messages et signature |
| `patient-portal` | xUnit, Schemathesis | 199 | 3 tests réservés à la phase conteneurs |
| `telemetry` | `go test` | 90 | Essai local avec les binaires réels du simulateur |
| `device-simulator` | `cargo test`, clippy | 35 | — |
| `integration-hub` | JUnit 5 | 205 | — |
| `care-orchestrator` | `go test`, environnement de test Temporal | 136 | Essai de bout en bout sur un serveur Temporal local |
| `clinical-dashboard` | Vitest | 153 | — |
| `ai-copilot` | pytest, ruff, mypy strict | 132 | — |
| `mcp-server` | pytest, client MCP officiel | 38 | — |
| `web` | Vitest | 141 | — |
| **Total des services et du client** | | **1 294** | |

Chaque service a été relu par un relecteur indépendant, avec un à deux tours de corrections ; les points mineurs
reportés sont listés au chapitre 12.

## 10.2 Niveaux de test

| Niveau | État |
|---|---|
| Unitaires et en processus | Exécutés (table ci-dessus) |
| Contrats | Exécutés : validation de tous les contrats, `buf lint`, conventions OpenAPI, Schemathesis sur le portail |
| Intégration (PostgreSQL, Kafka, Keycloak réels) | **Écrits et étiquetés, non exécutés** — phase conteneurs |
| Bout en bout (Playwright, 3 scénarios), charge (k6), intégration continue (GitHub Actions) | **Écrits et vérifiés statiquement, non exécutés** — `tests/e2e/`, `tests/load/`, `.github/workflows/` (chapitre 12) |

La répartition suit la pyramide de tests [FOWLER-TESTPYR] : beaucoup de tests rapides près du domaine, peu de
tests de bout en bout.

## 10.3 Scénarios de qualité

<!-- include arc42 10 -->

# 11. Décisions d'architecture

Les décisions sont consignées au format MADR 4 [MADR4] dans `docs/adr/` : contexte, options envisagées, décision,
conséquences, sources. La colonne « Arbitrages » renvoie aux arbitrages R1 à R21 pris pendant la réalisation.

<!-- adr-table -->

Vingt-huit autres décisions, propres à un service, restent à côté du code qu'elles expliquent
(`services/<nom>/docs/`, `web/docs/`) ; elles sont indexées dans `docs/adr/README.md`.

# 12. Limites et perspectives

<!-- include arc42 11 -->

## Perspectives

- **Phase conteneurs** : construire les images, lancer la pile, exécuter les tests d'intégration et de bout en
  bout, mesurer l'objectif de 5 s.
- **Résorber la dette prioritaire** : outbox du portail (message bloquant), points de la passerelle, clés
  d'idempotence manquantes de l'orchestrateur.
- **Kubernetes** : déploiement sur un cluster avec l'API Gateway standard, Kafka et Temporal en haute
  disponibilité, une base par service.
- **Sécurité** : jetons liés à l'émetteur (DPoP [RFC9449]), WS-SecurityPolicy dans le WSDL.
- **Domaine** : profils FHIR formels, évaluation clinique des synthèses de l'IA.

# 13. Glossaire

<!-- include arc42 12 -->

# 14. Bibliographie

Références citées dans ce document. La bibliographie complète et annotée du projet est dans
`docs/research/04-architecture-references.md` ; les dossiers `docs/research/01` à `03` couvrent les langages,
l'infrastructure et le domaine de la santé (CNAM, LOINC, NEWS2, FHIR).

<!-- bibliography -->
