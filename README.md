# Nabd (نبض) — hôpital connecté et suivi de santé à domicile

**Présentation du projet :** [nabd-deck.vercel.app](https://nabd-deck.vercel.app)

Un capteur à domicile détecte une détresse. En quelques secondes, Nabd lit le dossier certifié du patient en
**SOAP**, vérifie sa couverture, dépêche une ambulance en **REST**, rédige une fiche d'intervention et l'affiche
chez le médecin en **GraphQL** — le tout déclenché par un flux **gRPC** et piloté par une saga durable. Quatre
protocoles, sept langages, un seul client Web, et une règle : **une urgence n'est jamais refusée**.

> Toutes les données de patients sont **fictives**. Ce projet n'est pas un dispositif médical.

**Document à lire en premier :** [`docs/architecture/nabd-architecture.pdf`](docs/architecture/nabd-architecture.pdf)
(dossier d'architecture, 38 pages).

## Aperçu

<table>
  <tr>
    <td rowspan="2" width="160" align="center" valign="top">
      <img src="docs/images/readme/apercu-patient-mobile.png" width="150" alt="Espace patient sur téléphone : pouls en direct, oxygène, tension, température, respiration et prochain rendez-vous">
      <br><sub>Patient : application mobile (PWA), constantes en direct</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/apercu-soignant-constantes.png" width="280" alt="Espace soignant : dossier d'Ahmed Ben Salah avec les courbes des constantes en direct, le score NEWS2 et les alertes récentes">
      <br><sub>Soignant : constantes en direct (gRPC-Web) et score NEWS2</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/apercu-soignant-intervention.png" width="280" alt="Espace soignant : fiche d'intervention avec le processus BPMN de prise en charge et l'étape en cours surlignée">
      <br><sub>Soignant : intervention et processus BPMN suivi en direct</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/readme/apercu-admin-laboratoire.png" width="280" alt="Administration : laboratoire de protocoles, un message de vérification des droits et les patrons d'intégration appliqués">
      <br><sub>Administrateur : laboratoire de protocoles</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/apercu-admin-etat.png" width="280" alt="Administration : état de la plateforme, chaque service interrogé à travers la passerelle avec son protocole et son temps de réponse">
      <br><sub>Administrateur : état de la plateforme, service par service</sub>
    </td>
  </tr>
</table>

## Architecture

![Architecture de Nabd : clients, passerelle APISIX et ses routes, services regroupés par zone avec leur protocole, topics Kafka et bases PostgreSQL](docs/images/readme/architecture.png)

Les applications patient, soignant et administrateur, comme les agents IA, entrent toutes par la passerelle APISIX,
qui route chaque préfixe vers un service. Chaque flèche porte son protocole ; en bas figurent les topics Kafka et la
base PostgreSQL propre à chaque service, jusqu'aux tables.

Chaque service garde son protocole natif. La traduction n'a lieu qu'aux frontières : `integration-hub` isole le
système legacy derrière un modèle canonique FHIR R5, et la passerelle convertit gRPC-Web en gRPC. Les faits métier
circulent sur Kafka ; le processus d'urgence est une saga orchestrée par Temporal et modélisée en BPMN.

Les diagrammes C4 détaillés (contexte, conteneurs, composants) sont listés dans la section
[Documentation](#documentation).

### Sécurité et résilience

Cinq points de contrôle séparent un clic de l'assureur : PKCE dans le navigateur, validation du jeton à la passerelle
puis dans chaque service, identifiants clients entre services, WS-Security vers la CNAM.

![Sécurité en profondeur : navigateur, passerelle, chaque service, appels entre services et CNAM, avec le contrôle appliqué à chaque étape](docs/images/readme/securite.png)

Six pannes sont prévues, chacune avec sa réponse : outbox transactionnelle, déduplication des événements, file de
rejet (DLQ), reprise de la saga par Temporal, couverture marquée dégradée. Seule une fausse alerte déclarée par un
médecin annule une prise en charge.

![Résilience : six pannes possibles (Kafka indisponible, événement en double, message en échec, orchestrateur arrêté, assureur muet, fausse alerte) et la réponse de Nabd à chacune](docs/images/readme/resilience.png)

## Services

| Service | Langage / socle | Protocole exposé | Port | Rôle |
|---|---|---|---|---|
| [`cnam-soap`](services/cnam-soap/README.md) | Java 25, Spring Boot 4.1, Spring-WS | **SOAP** 1.1/1.2 + WS-Security | 8081 | Assurance maladie et dossier patient certifié (legacy simulé) |
| [`patient-portal`](services/patient-portal/README.md) | C# / .NET 10, Minimal APIs | **REST** + OpenAPI 3.1 | 8083 | Profil, créneaux, rendez-vous, ordonnances, ambulances |
| [`clinical-dashboard`](services/clinical-dashboard/README.md) | TypeScript, GraphQL Yoga | **GraphQL** + SSE | 4000 | Vue médicale consolidée |
| [`telemetry`](services/telemetry/README.md) | Go 1.27, grpc-go | **gRPC** | 9090 (santé 8084) | Flux des capteurs, score NEWS2, alertes |
| [`integration-hub`](services/integration-hub/README.md) | Kotlin, Apache Camel 4.22, HAPI FHIR R5 | gRPC + REST/FHIR | 9082, 8082 | Médiation et traduction de protocoles |
| [`care-orchestrator`](services/care-orchestrator/README.md) | Go 1.27, Temporal | — | 8085 (santé) | Saga « prise en charge d'urgence » |
| [`ai-copilot`](services/ai-copilot/README.md) | Python 3.14, FastAPI | REST | 8086 | Fiche d'intervention, assistant patient, anomalies |
| [`mcp-server`](services/mcp-server/README.md) | Python 3.14, SDK MCP | **MCP** (Streamable HTTP) | 8087 | Outils de la plateforme pour agents IA |
| [`device-simulator`](services/device-simulator/README.md) | Rust, tokio, tonic | client gRPC + REST de contrôle | 8088 | Capteurs virtuels, scénarios cliniques |
| [`web`](web/README.md) | TypeScript, React 19, Vite | — | 8080 | Client Web unique |
| `api-gateway` | Apache APISIX 3.20 | HTTP | **8000** (hôte) | Point d'entrée unique |

Infrastructure : PostgreSQL 18 (une base par service), Kafka 4.4, Temporal, Keycloak 26.8, OpenTelemetry vers
`grafana/otel-lgtm`.

Chaque protocole est choisi pour l'échange qu'il porte : SOAP pour l'assureur legacy, REST pour le portail patient,
GraphQL pour le tableau de bord clinique, gRPC pour la télémétrie, Kafka pour les faits entre services, MCP pour les
agents IA.

![Pourquoi ce protocole ici : SOAP, REST, GraphQL, gRPC, événements Kafka et MCP, chacun avec un extrait de contrat réel et l'alternative écartée](docs/images/readme/protocoles.png)

## Démarrage rapide

Prérequis : Docker Desktop (WSL2), 16 Go de mémoire. Sous Windows, copier d'abord
[`.wslconfig.example`](.wslconfig.example) vers `%UserProfile%\.wslconfig` (VM WSL2 de 10 Go), puis redémarrer WSL.

```bash
scripts/dev.sh init                      # crée deploy/compose/.env avec des secrets aléatoires (une seule fois)
scripts/dev.sh up apps                   # infrastructure « core » + services applicatifs
scripts/dev.sh up apps observability     # la même chose avec Grafana, Tempo, Loki
scripts/dev.sh verify                    # contrôles : émetteur, jetons, rôles, échange de jeton, topics, passerelle
scripts/dev.sh down                      # arrêt (reset --yes supprime aussi les volumes)
```

PowerShell : `scripts\dev.ps1` avec les mêmes commandes.

| Profil Compose | Contenu | Limites mémoire |
|---|---|---|
| `core` (par défaut) | PostgreSQL, Kafka, Temporal, Keycloak, passerelle | ≈ 2,4 Go |
| `apps` | Les neuf services et le client Web | ≈ 2,5 Go |
| `observability` | `otel-lgtm` (Grafana sur le port 3000) | 2 Go |
| `tools` | Kafka UI (port 8090) | 384 Mo |
| `ai-local` | Ollama, adaptateur de modèle local optionnel | 4 Go |

Tout passe par **`http://localhost:8000`** (client Web, API, Keycloak sous `/auth`, MCP sous `/mcp`). Interface
Temporal : `http://localhost:8233/ops/temporal/`. Détails, ports et dépannage : [`deploy/compose/README.md`](deploy/compose/README.md).

**Comptes de démonstration.** Le realm Keycloak contient des comptes fictifs — médecins (`dr.belhadj`,
`dr.chaabane`, `dr.dridi`), infirmière (`inf.ayari`), administrateur (`admin.nabd`) et six patients
(`ahmed.bensalah` … `salma.jaziri`). La liste figure dans
[`deploy/compose/README.md`](deploy/compose/README.md#4-comptes-de-démonstration-développement-uniquement) ; leurs
mots de passe sont définis dans [`platform/keycloak/nabd-realm.json`](platform/keycloak/nabd-realm.json) et ne
servent que sur un poste de développement.

**IA.** Sans `ANTHROPIC_API_KEY`, toutes les fonctions d'IA basculent sur un repli par règles : la démonstration
fonctionne hors ligne.

> **État au 2026-11-22.** Chaque service est vérifié par ses tests locaux, mais la pile complète n'a pas encore été
> lancée en conteneurs pendant la réalisation. Le premier `up apps` est donc aussi la première construction des
> images. Les scénarios de bout en bout (Playwright), les tests de charge (k6) et l'intégration continue (GitHub
> Actions) sont écrits et vérifiés statiquement, pas encore exécutés : voir « Risques et dette technique » dans
> [`docs/architecture/arc42.md`](docs/architecture/arc42.md#11-risques-et-dette-technique).

## Déploiement cloud (OpenShift) et livraison continue

La même plateforme tourne sur **Kubernetes** : manifests Kustomize dans [`deploy/k8s/`](deploy/k8s/README.md).
Elle est livrée en continu sur le **Red Hat Developer Sandbox for OpenShift** par GitHub Actions :

| Workflow | Rôle |
|---|---|
| [`delivery.yml`](.github/workflows/delivery.yml) | Tests des 11 composants → 10 images GHCR (SBOM, provenance, Trivy) → cluster kind jetable (smoke test, Playwright, OWASP ZAP) → OpenShift (smoke test, ZAP sur l'URL publique) |
| [`security.yml`](.github/workflows/security.yml) | SAST CodeQL et Semgrep, secrets (Gitleaks), mauvaises configurations et dépendances (Trivy) |
| `<service>.yml` | Lint et tests de chaque service sur les pull requests (réutilisés par `delivery.yml`) |

Une exécution réelle de `delivery.yml` sur `main` : 33 jobs, dix images avec SBOM, déploiement sur OpenShift puis
scan OWASP ZAP, en 11 min 15 s et sans étape manuelle.

![Pipeline de livraison : miroir des images tierces, contrats, lint et tests en parallèle, images GHCR, puis déploiement OpenShift et contrôles de sécurité](docs/images/readme/pipeline.png)

```bash
bash deploy/k8s/scripts/deploy.sh openshift-sandbox     # oc connecté au namespace du sandbox
bash deploy/k8s/scripts/smoke-test.sh https://<route>    # contrôles de bout en bout par l'URL publique
```

Mise en place pas à pas (sandbox, identité de déploiement, secrets GitHub) : [`deploy/k8s/README.md`](deploy/k8s/README.md).

## Exemples d'API

Toutes les requêtes passent par la passerelle (`$NABD`, `http://localhost:8000` en local ou l'URL de la Route
OpenShift) avec un jeton Keycloak. Le client de test `nabd-e2e` accepte le mot de passe des comptes de
démonstration, à lire dans `platform/keycloak/nabd-realm.json` :

```bash
NABD=http://localhost:8000
token() { curl -s "$NABD/auth/realms/nabd/protocol/openid-connect/token" -d grant_type=password \
  -d client_id=nabd-e2e -d username="$1" -d password="$2" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p'; }
DOCTOR=$(token dr.belhadj "$NABD_DEMO_PASSWORD")

# REST (portail patient, OpenAPI 3.1)
curl -s -H "Authorization: Bearer $DOCTOR" "$NABD/api/portal/v1/practitioners"

# GraphQL (tableau de bord clinique)
curl -s -H "Authorization: Bearer $DOCTOR" -H 'Content-Type: application/json' "$NABD/api/graphql" \
  -d '{"query":"{ patients(first: 3) { edges { node { id } } } }"}'

# JSON → SOAP traduit par la passerelle (droits CNAM d'Ahmed Ben Salah)
curl -s -H "Authorization: Bearer $DOCTOR" -H 'Content-Type: application/json' "$NABD/api/cnam-json/droits" \
  -d '{"identifiantUnique":"1987654301"}'

# Sans jeton : 401 à la passerelle
curl -s -o /dev/null -w '%{http_code}\n' "$NABD/api/portal/v1/practitioners"
```

Contrats complets : [`contracts/`](contracts/README.md) (OpenAPI, SDL GraphQL, WSDL, `.proto`, AsyncAPI).

## Parcours clés

Ouvrir trois fenêtres sur `http://localhost:8000` : administrateur, médecin, patient.

### 1. Infarctus d'Ahmed : de l'alerte à la feuille de soins

L'alerte traverse sept services en onze étapes, chacune dans le protocole du service appelé :

![Une urgence de bout en bout : flux des constantes en gRPC, alerte sur Kafka, saga Temporal, dossier et droits CNAM en SOAP, ambulance en REST, fiche IA, affichage GraphQL, acquittement, feuille de soins et clôture](docs/images/readme/flux-urgence.png)

1. Médecin (`dr.belhadj`) : espace **Soignant**, ouvrir Ahmed Ben Salah. Les constantes défilent en direct
   (gRPC-Web) avec le score NEWS2.
2. Administrateur (`admin.nabd`) : **Administration → Simulateur**, lancer le scénario `CARDIAC_EVENT` pour Ahmed.
3. Médecin : l'alerte apparaît (abonnement GraphQL sur SSE), puis la **fiche d'intervention**. Sur le diagramme
   **BPMN**, l'étape active se déplace : dossier certifié, droits CNAM, ambulance, fiche IA, publication, attente.
4. Médecin : **acquitter**. Le processus émet la feuille de soins certifiée et se termine.
5. Suivi : l'exécution dans l'interface Temporal (port 8233) et, avec le profil `observability`, la trace de
   bout en bout dans Grafana.

### 2. Salma : droits fermés, urgence prise en charge quand même

1. Administrateur : lancer un scénario pour Salma Jaziri (droits CNAM fermés dans le jeu de données).
2. Médecin : la prise en charge se déroule normalement ; la fiche indique une facturation **« à régulariser »**.
   Des droits fermés sont une information, jamais un refus.
3. Variante : déclarer une **fausse alerte**. C'est la seule situation qui annule l'ambulance (compensation).

### 3. Le patient prend rendez-vous avec l'assistant

1. Patient (`ahmed.bensalah`) : espace **Patient → Assistant**, demander un rendez-vous en langage naturel.
2. L'assistant propose un créneau, demande confirmation, puis réserve. Il agit comme client MCP, avec un jeton
   limité au patient ; le rendez-vous apparaît dans « Mes rendez-vous ».

### 4. Laboratoire de protocoles

Administrateur : **Administration → Laboratoire de protocoles**. Soumettre un message SOAP : il est rendu en XML,
JSON, FHIR JSON et Protobuf. La page présente aussi la **traduction en bordure** (un JSON transformé en appel SOAP par la
passerelle) et l'explorateur SOAP brut.

### 5. MCP avec Claude Desktop

Déclarer le serveur `http://localhost:8000/mcp` dans Claude Desktop ou Claude Code. L'agent découvre Keycloak par
les métadonnées du serveur, demande la portée `delegate-mcp`, puis répond à « Quelles alertes sont actives ? » ou
« Résume le dossier d'Ahmed Ben Salah » en appelant les outils de la plateforme sous l'identité de l'utilisateur
connecté.

## Organisation du dépôt

```
contracts/   Contrats, source de vérité : wsdl, openapi, graphql, proto, asyncapi, jsonschema, fhir, seed
services/    Les neuf services (un Dockerfile, un README et des ADR chacun)
web/         Client Web React
platform/    Configuration : gateway (APISIX), keycloak, postgres, kafka, observability
deploy/      compose/ — fichier Compose unique et ses profils ; k8s/ — Kustomize, overlays OpenShift et kind
scripts/     dev.sh, dev.ps1
.github/     workflows CI/CD et sécurité, Dependabot, modèles d'issue et de pull request
docs/        architecture (arc42, diagrammes, PDF), adr, images, plans, research
```

## Documentation

| Document | Contenu |
|---|---|
| [`docs/architecture/nabd-architecture.pdf`](docs/architecture/nabd-architecture.pdf) | Dossier d'architecture |
| [`docs/architecture/arc42.md`](docs/architecture/arc42.md) | Documentation arc42 complète (12 sections) |
| [`docs/adr/README.md`](docs/adr/README.md) | 14 décisions de plateforme, index des 28 décisions de service |
| [`docs/architecture/diagrams/`](docs/architecture/diagrams/) | C4, séquences, déploiement, BPMN (sources et rendus) |
| Diagrammes C4 détaillés | [Contexte](docs/architecture/diagrams/c4-contexte.svg), [conteneurs](docs/architecture/diagrams/c4-conteneurs.svg), composants de [`care-orchestrator`](docs/architecture/diagrams/c4-composants-care-orchestrator.svg) et d'[`integration-hub`](docs/architecture/diagrams/c4-composants-integration-hub.svg) |
| [`docs/images/readme/`](docs/images/readme/) | Visuels de ce README |
| [`docs/architecture/design-spec.md`](docs/architecture/design-spec.md) | Spécification de conception d'origine |
| [`contracts/README.md`](contracts/README.md) | WSDL, OpenAPI, SDL GraphQL, `.proto`, AsyncAPI |
| [`deploy/k8s/README.md`](deploy/k8s/README.md) | Déploiement Kubernetes / OpenShift, adaptations, budget de ressources |
| [`docs/sre/README.md`](docs/sre/README.md) | SLO, budget d'erreur, alertes, runbooks et postmortems |
| [`docs/research/`](docs/research/) | Dossiers de recherche et bibliographie |

Régénérer les diagrammes et le PDF (Node.js et Chrome installés, sans conteneur) :

```bash
cd docs/architecture/pdf && npm install && npm run build
```

## Tests

Chaque service se teste **sans conteneur ni réseau**, grâce à des adaptateurs en mémoire derrière ses ports.
Depuis le dossier du service :

| Composant | Commande | Tests (2026-11-22) |
|---|---|---|
| `contracts` | `npm run validate` | 8 contrôles |
| `cnam-soap` | `./mvnw verify` | 165 |
| `patient-portal` | `dotnet test` | 199 |
| `telemetry` | `go test ./...` | 90 |
| `device-simulator` | `cargo test` | 35 |
| `integration-hub` | `./gradlew test` | 205 |
| `care-orchestrator` | `go test ./...` | 136 |
| `clinical-dashboard` | `npm test` | 153 |
| `ai-copilot` | `uv run pytest` | 132 |
| `mcp-server` | `uv run pytest` | 38 |
| `web` | `npm test` | 141 |
| **Total** | | **1 294** |

Les tests d'intégration sur PostgreSQL, Kafka et Keycloak réels sont écrits et étiquetés (`integration`) ; ils
s'exécutent en phase conteneurs. Les versions d'outils requises et les commandes exactes sont dans le README de
chaque service.

**Bout en bout, charge et intégration continue** — écrits, à exécuter sur la pile démarrée :

| Dossier | Contenu | Vérifié sans conteneur |
|---|---|---|
| [`tests/e2e/`](tests/e2e) | Playwright : événement cardiaque d'Ahmed de bout en bout (fiche, étape BPMN, acquittement, feuille de soins), droits fermés de Salma (« À régulariser »), réservation depuis le portail patient | `npx playwright test --list` (3 scénarios), `npm run typecheck` |
| [`tests/load/`](tests/load) | k6 : 200 capteurs en flux gRPC bidirectionnel pendant 2 min, prise de rendez-vous REST | syntaxe des scripts |
| [`.github/workflows/`](.github/workflows) | Un workflow par composant (lint, tests, construction de l'image), déclenché par chemin sur `push` et `pull_request` ; `e2e.yml` démarre la pile Compose et lance Playwright à la demande (`workflow_dispatch`) ; actions épinglées par SHA | YAML et épinglage contrôlés |

Le mode d'emploi détaillé est dans [`tests/README.md`](tests/README.md).

## Galerie

<details>
<summary><b>Plus de captures</b> : Grafana, Kafka, Temporal, assistant IA, Keycloak</summary>
<br>

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/images/readme/galerie/grafana-tableau-de-bord.png" width="270" alt="Grafana : alertes levées, urgences terminées, capteurs connectés, latence p95 et carte des services dérivée des traces">
      <br><sub>Grafana : indicateurs métier et carte des services dérivée des traces</sub>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/readme/galerie/grafana-trace.png" width="270" alt="Grafana Tempo : trace d'une urgence, de la consommation de l'alerte par care-orchestrator jusqu'aux appels SOAP, sur six services">
      <br><sub>Grafana Tempo : une urgence tracée de bout en bout sur six services</sub>
    </td>
    <td width="33%" valign="top">
      <img src="docs/images/readme/galerie/temporal-executions.png" width="270" alt="Interface Temporal : exécutions du workflow EmergencyCareWorkflow, une en cours et cinq terminées">
      <br><sub>Temporal : exécutions de la saga EmergencyCareWorkflow</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/readme/galerie/kafka-topics.png" width="270" alt="Kafka UI : topics nabd versionnés et leurs files de rejet par consommateur">
      <br><sub>Kafka UI : topics métier et files de rejet (DLQ) par consommateur</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/galerie/kafka-evenement.png" width="270" alt="Kafka UI : message du topic nabd.care.interventions.v1, intervention terminée avec ambulance, droits couverts et acquittement du médecin">
      <br><sub>Kafka : événement « intervention terminée » sur <code>nabd.care.interventions.v1</code></sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/galerie/kafka-entetes.png" width="270" alt="Kafka UI : en-têtes CloudEvents du message (type, source, sujet) et en-tête traceparent W3C">
      <br><sub>Kafka : en-têtes CloudEvents et <code>traceparent</code> W3C</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/images/readme/galerie/assistant-creneaux.png" width="270" alt="Espace patient : l'assistant propose des créneaux de cardiologie trouvés par l'outil de recherche de créneaux">
      <br><sub>Assistant patient : créneaux trouvés par les outils MCP</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/galerie/assistant-reservation.png" width="270" alt="Espace patient : après confirmation, l'assistant réserve le rendez-vous et en récapitule la date, l'heure et le praticien">
      <br><sub>Assistant patient : rendez-vous réservé après confirmation</sub>
    </td>
    <td valign="top">
      <img src="docs/images/readme/galerie/keycloak-connexion.png" width="270" alt="Page de connexion Keycloak aux couleurs de Nabd">
      <br><sub>Keycloak : page de connexion au thème Nabd</sub>
    </td>
  </tr>
</table>
</details>
