# Nabd (نبض) — hôpital connecté et suivi de santé à domicile

Projet de *Service Oriented Computing* — ENICAR, 3ᵉ année ING GINF, 2026-2027.

Un capteur à domicile détecte une détresse. En quelques secondes, Nabd lit le dossier certifié du patient en
**SOAP**, vérifie sa couverture, dépêche une ambulance en **REST**, rédige une fiche d'intervention et l'affiche
chez le médecin en **GraphQL** — le tout déclenché par un flux **gRPC** et piloté par une saga durable. Quatre
protocoles, sept langages, un seul client Web, et une règle : **une urgence n'est jamais refusée**.

> Toutes les données de patients sont **fictives**. Ce projet n'est pas un dispositif médical.

**Document à lire en premier :** [`docs/architecture/nabd-architecture.pdf`](docs/architecture/nabd-architecture.pdf)
(dossier d'architecture, 38 pages).

## Architecture

![Diagramme de conteneurs (C4 niveau 2)](docs/architecture/diagrams/c4-conteneurs.svg)

Chaque service garde son protocole natif. La traduction n'a lieu qu'aux frontières : `integration-hub` isole le
système legacy derrière un modèle canonique FHIR R5, et la passerelle convertit gRPC-Web en gRPC. Les faits métier
circulent sur Kafka ; le processus d'urgence est une saga orchestrée par Temporal et modélisée en BPMN.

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
(`ahmed.bensalah` … `salma.jaziri`). Leurs mots de passe sont listés dans
[`deploy/compose/README.md`](deploy/compose/README.md#4-comptes-de-démonstration-développement-uniquement) ; ils
n'existent que pour un poste de développement.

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

```bash
bash deploy/k8s/scripts/deploy.sh openshift-sandbox     # oc connecté au namespace du sandbox
bash deploy/k8s/scripts/smoke-test.sh https://<route>    # contrôles de bout en bout par l'URL publique
```

Mise en place pas à pas (sandbox, identité de déploiement, secrets GitHub) : [`deploy/k8s/README.md`](deploy/k8s/README.md).
Grille du projet DevOps et preuves : [`docs/devops/README.md`](docs/devops/README.md).

## Exemples d'API

Toutes les requêtes passent par la passerelle (`$NABD`, `http://localhost:8000` en local ou l'URL de la Route
OpenShift) avec un jeton Keycloak. Le client de test `nabd-e2e` accepte le mot de passe des comptes de
démonstration :

```bash
NABD=http://localhost:8000
token() { curl -s "$NABD/auth/realms/nabd/protocol/openid-connect/token" -d grant_type=password \
  -d client_id=nabd-e2e -d username="$1" -d password="$2" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p'; }
DOCTOR=$(token dr.belhadj nabd-demo-2026)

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

## Scénario de démonstration pour le jury

Ouvrir trois fenêtres sur `http://localhost:8000` : administrateur, médecin, patient. Le déroulé oral minuté est
dans [`docs/demo/scenario-soutenance.md`](docs/demo/scenario-soutenance.md).

### 1. Infarctus d'Ahmed : de l'alerte à la feuille de soins

1. Médecin (`dr.belhadj`) : espace **Soignant**, ouvrir Ahmed Ben Salah. Les constantes défilent en direct
   (gRPC-Web) avec le score NEWS2.
2. Administrateur (`admin.nabd`) : **Administration → Simulateur**, lancer le scénario `CARDIAC_EVENT` pour Ahmed.
3. Médecin : l'alerte apparaît (abonnement GraphQL sur SSE), puis la **fiche d'intervention**. Sur le diagramme
   **BPMN**, l'étape active se déplace : dossier certifié, droits CNAM, ambulance, fiche IA, publication, attente.
4. Médecin : **acquitter**. Le processus émet la feuille de soins certifiée et se termine.
5. À montrer : l'exécution dans l'interface Temporal (port 8233) et, avec le profil `observability`, la trace de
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
JSON, FHIR JSON et Protobuf. Montrer aussi la **traduction en bordure** (un JSON transformé en appel SOAP par la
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
scripts/     dev.sh, dev.ps1 ; github/ — création du backlog DevOps
.github/     workflows CI/CD et sécurité, Dependabot, modèles d'issue et de pull request
docs/        architecture (arc42, diagrammes, PDF), adr, demo, plans, research
```

## Documentation

| Document | Contenu |
|---|---|
| [`docs/architecture/nabd-architecture.pdf`](docs/architecture/nabd-architecture.pdf) | Dossier d'architecture pour le jury |
| [`docs/architecture/arc42.md`](docs/architecture/arc42.md) | Documentation arc42 complète (12 sections) |
| [`docs/adr/README.md`](docs/adr/README.md) | 14 décisions de plateforme, index des 28 décisions de service |
| [`docs/architecture/diagrams/`](docs/architecture/diagrams/) | C4, séquences, déploiement, BPMN (sources et rendus) |
| [`docs/demo/scenario-soutenance.md`](docs/demo/scenario-soutenance.md) | Déroulé de soutenance en 10 minutes |
| [`docs/architecture/design-spec.md`](docs/architecture/design-spec.md) | Spécification de conception d'origine |
| [`contracts/README.md`](contracts/README.md) | WSDL, OpenAPI, SDL GraphQL, `.proto`, AsyncAPI |
| [`deploy/k8s/README.md`](deploy/k8s/README.md) | Déploiement Kubernetes / OpenShift, adaptations, budget de ressources |
| [`docs/devops/README.md`](docs/devops/README.md) | Projet DevOps : grille, preuves, mise en place GitHub ; [rapport](docs/devops/rapport.md) |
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
