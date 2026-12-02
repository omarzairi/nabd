# Nabd — déploiement local (Docker Compose)

Pile complète de la plateforme sur un poste de développement (spécification §12, jalon M2) : infrastructure
(PostgreSQL, Kafka, Temporal, Keycloak, passerelle APISIX), observabilité et services applicatifs, dans **un seul**
fichier `compose.yaml` organisé en profils. Moteur visé : Docker Desktop (WSL2), Engine ≥ 20.10, Compose ≥ 2.23.

## 1. Démarrage rapide

```bash
scripts/dev.sh init      # crée deploy/compose/.env avec des secrets aléatoires (une seule fois, fichier ignoré par git)
scripts/dev.sh up        # infrastructure « core » ; ajouter des profils : scripts/dev.sh up observability tools apps
scripts/dev.sh verify    # contrôles de bout en bout (émetteur, jetons, rôles, échange de jeton, topics, passerelle)
scripts/dev.sh down      # arrête tout, conserve les volumes   (reset --yes : supprime aussi les volumes)
```

Windows PowerShell : `scripts\dev.ps1 init|up|verify|down|…` (mêmes commandes). Sous Windows, copier d'abord
[`.wslconfig.example`](../../.wslconfig.example) vers `%UserProfile%\.wslconfig` (10 Go pour la VM WSL2).

Sans les scripts : `cp deploy/compose/.env.example deploy/compose/.env` (puis remplacer les `change-me-…`) et
`docker compose -f deploy/compose/compose.yaml up -d`. Un secret manquant arrête Compose avec un message explicite.

## 2. Profils et budget mémoire

| Profil | Services | Limites mémoire |
|---|---|---|
| *(aucun)* — `core` | `postgres` 384 Mo · `kafka` 512 Mo · `kafka-init` (ponctuel) · `temporal` 384 Mo · `keycloak` 896 Mo · `api-gateway` 256 Mo | **≈ 2,4 Go** (mesuré au repos : ≈ 1,1 Go) |
| `observability` | `otel-lgtm` (collecteur OTel, Prometheus, Tempo, Loki, Pyroscope, Grafana) | 2 Go |
| `tools` | `kafka-ui` (Kafbat) | 384 Mo |
| `ai-local` | `ollama` (adaptateur LLM local, optionnel) | 4 Go |
| `apps` | `cnam-soap`, `integration-hub` 512 Mo · `ai-copilot` 320 Mo · `patient-portal`, `clinical-dashboard`, `mcp-server` 256 Mo · `telemetry`, `care-orchestrator` 128 Mo · `device-simulator`, `web` 64 Mo | ≈ 2,5 Go |

## 3. Points d'accès

| URL / adresse | Usage |
|---|---|
| `http://localhost:8000` | **Passerelle** : client Web, API, Keycloak (`/auth`), MCP — liée à `127.0.0.1` comme les autres ports (`GATEWAY_BIND=0.0.0.0` dans `.env` pour l'exposer sur le réseau local) |
| `http://localhost:8000/auth/admin/` | Console d'administration Keycloak (compte `admin`, mot de passe `KEYCLOAK_ADMIN_PASSWORD` du `.env`) |
| `http://localhost:8233/ops/temporal/` | Interface Web Temporal (namespace `nabd`) |
| `localhost:7233` | Temporal gRPC (workers lancés sur l'hôte) |
| `localhost:5432` | PostgreSQL (rôles par service, voir §7) |
| `localhost:9094` | Kafka depuis l'hôte (`bootstrap.servers=localhost:9094`) ; dans le réseau Docker : `kafka:9092` |
| `http://localhost:3000` | Grafana (profil `observability`, lecture anonyme, admin = `GRAFANA_ADMIN_PASSWORD`) |
| `localhost:4317` / `4318` | OTLP gRPC / HTTP (profil `observability`) |
| `http://localhost:8090/ops/kafka/` | Kafbat UI (profil `tools`) |
| `http://localhost:8000/ops/kafka/`, `http://localhost:8000/ops/temporal/` | Les deux consoles par la passerelle, comme sur Kubernetes : authentification basique, utilisateur `ops`, mot de passe `OPS_UI_PASSWORD` du `.env` (`nabd-ops-local` par défaut ; en définir un avant `GATEWAY_BIND=0.0.0.0`) |
| `localhost:11434` | Ollama (profil `ai-local`) |

Les ports de développement sont liés à `127.0.0.1` ; les services applicatifs ne sont joignables que par la passerelle.
Réseau Docker : `nabd` (noms d'hôte = noms des services).

## 4. Comptes de démonstration (**développement uniquement**)

Les mots de passe ci-dessous sont dans `platform/keycloak/nabd-realm.json` : ils n'existent que pour la démonstration
et ne doivent jamais servir hors d'un poste de développement.

| Compte | Rôle (realm `nabd`) | Mot de passe | Revendication |
|---|---|---|---|
| `dr.belhadj`, `dr.chaabane`, `dr.dridi` | `medecin` | `nabd-demo-2026` | `staff_id` |
| `inf.ayari` | `infirmier` | `nabd-demo-2026` | `staff_id` |
| `admin.nabd` | `admin` | `nabd-admin-2026` | `staff_id` |
| `ahmed.bensalah`, `fatma.trabelsi`, `mohamed.gharbi`, `leila.mansouri`, `youssef.hammami`, `salma.jaziri` | `patient` | `nabd-patient-2026` | `patient_id` (UUID du jeu de données) |

`patient_id` et `staff_id` sont déclarés dans le profil utilisateur en **lecture seule pour l'utilisateur** (seul un
administrateur peut les modifier) : un patient ne peut pas changer l'identifiant qui sert au contrôle d'accès par
ressource (OWASP API1, BOLA).

Clients OIDC du realm :

| Client | Type | Usage |
|---|---|---|
| `nabd-web` | public, Authorization Code + **PKCE S256** | client Web (`http://localhost:8000/*`, `http://localhost:5173/*`) |
| `nabd-api` | *bearer-only* | **audience** des API : tout jeton accepté porte `aud ∋ nabd-api` |
| `svc-orchestrator`, `svc-hub`, `svc-dashboard`, `svc-ai`, `svc-mcp`, `svc-simulator` | confidentiels, client credentials | comptes de service, rôle realm `service`, secrets `SVC_*_CLIENT_SECRET` du `.env` |
| `nabd-e2e` | public, *direct access grants* — **DEV ONLY** | tests automatisés et `scripts/dev.sh verify` |

Utilisateurs WS-Security du service SOAP legacy `cnam-soap` (hors Keycloak, mots de passe dans le `.env`) :
`svc-hub` (`CNAM_WS_PASSWORD_HUB`, utilisé par `integration-hub`) et `svc-gateway` (`CNAM_WS_PASSWORD_GATEWAY`,
injecté par la passerelle dans la démo JSON→SOAP).

## 5. Keycloak et jetons

- Émetteur unique : **`http://localhost:8000/auth/realms/nabd`** (navigateur comme conteneurs). Keycloak tourne sous
  `/auth` derrière la passerelle (`KC_HTTP_RELATIVE_PATH=/auth`, `KC_HOSTNAME=http://localhost:8000/auth`) avec
  `KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true` : depuis le réseau Docker, `http://keycloak:8080/auth/realms/nabd/...`
  publie des points d'accès internes (JWKS, token) tout en gardant le même `iss`.
- Validation par chaque service (défense en profondeur) : variables `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL`,
  `KEYCLOAK_AUDIENCE=nabd-api`, `KEYCLOAK_TOKEN_URL` (déjà injectées dans les services du profil `apps`).
- Rôles : `realm_access.roles` (`patient`, `medecin`, `infirmier`, `admin`, `service`).
- Portées optionnelles `delegate-ai` / `delegate-mcp` : ajoutent `svc-ai` / `svc-mcp` à l'audience du jeton
  utilisateur ; c'est la condition de Keycloak pour que ces clients puissent **échanger** le jeton (RFC 8693, échange
  standard activé sur `svc-ai` et `svc-mcp`). Le client Web les demande pour l'assistant patient.

```bash
TOKEN_URL=http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token
# Jeton d'un médecin (client de test, mot de passe)
curl -s -d grant_type=password -d client_id=nabd-e2e -d username=dr.belhadj -d password=nabd-demo-2026 $TOKEN_URL
# Jeton de service
curl -s -u svc-orchestrator:$SVC_ORCHESTRATOR_CLIENT_SECRET -d grant_type=client_credentials $TOKEN_URL
# Échange de jeton par mcp-server : jeton utilisateur (scope delegate-mcp) → audience nabd-api
curl -s -u svc-mcp:$SVC_MCP_CLIENT_SECRET \
  -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
  -d subject_token_type=urn:ietf:params:oauth:token-type:access_token \
  -d subject_token=$USER_TOKEN -d audience=nabd-api $TOKEN_URL
```

Le realm est importé **au premier démarrage** sur une base vide (les secrets `SVC_*` sont lus à ce moment-là).
Après modification de `nabd-realm.json` : `scripts/dev.sh reset --yes` puis `up`.

## 6. Passerelle APISIX (`http://localhost:8000`)

Configuration : `platform/gateway/config.yaml` (statique) et `platform/gateway/apisix.yaml` (routes, relu à chaud).

| Préfixe | Amont | Contrôles à la périphérie |
|---|---|---|
| `/auth/*` | `keycloak:8080` | — |
| `/api/portal/*` → `/api/*` | `patient-portal:8083` | JWT, CORS, 600 req/min par appelant |
| `/api/graphql` → `/graphql` | `clinical-dashboard:4000` | JWT, CORS, SSE non tamponné |
| `/api/telemetry/*` | `telemetry:9090` (gRPC) | gRPC-Web → gRPC, JWT, CORS |
| `/api/hub/*` → `/*` | `integration-hub:8082` | JWT, CORS |
| `/api/ai/*` → `/*` | `ai-copilot:8086` | JWT, CORS, 60 req/min par appelant |
| `/api/simulator/*` → `/*` | `device-simulator:8088` | JWT + rôle `admin` |
| `/api/cnam-json/droits` (POST) | `cnam-soap:8081/ws/cnam` | JWT + rôle soignant, 120 req/min par appelant, validation JSON, JSON→SOAP→JSON |
| `/soap/cnam` (SOAP 1.1), `/soap/cnam/soap12` (SOAP 1.2), `/soap/cnam.wsdl` | `cnam-soap:8081/ws/cnam`, `/ws/cnam/soap12`, `/ws/cnam.wsdl` | JWT + rôle `admin` (explorateur SOAP brut) |
| `/mcp`, `/.well-known/oauth-protected-resource*` | `mcp-server:8087` | CORS (le serveur MCP authentifie lui-même) |
| `/` | `web:8080` | — |

- **JWT** : signature (JWKS), expiration, émetteur et audience `nabd-api` vérifiés localement ; jeton absent ou
  invalide → `401`, audience différente → `403`. Le jeton d'origine est transmis tel quel : chaque service le revalide
  et applique ses propres règles de rôle et de ressource.
- **Rôles à la périphérie** uniquement là où l'amont ne peut pas le faire (`cnam-soap` n'accepte que WS-Security) :
  `claim_schema` sur `realm_access.roles` (refus → `401`).
- **Limitation de débit** (`limit-count`, `429` + en-têtes `X-RateLimit-*`) : un compteur **par appelant**, la clé
  combinant l'adresse source et le jeton porteur déjà validé (`$remote_addr $http_authorization`). Les appelants
  internes qui partagent une adresse (mcp-server, ai-copilot, un conteneur k6) ne partagent donc plus le même quota.
  La clé contient le jeton : le niveau de journal de la passerelle reste au-dessus de `info`. Limite connue : le
  compteur suit le **jeton**, pas le sujet ; un client qui renouvelle son jeton ouvre un nouveau compteur. Un quota par
  sujet (`sub`) demanderait de décoder le jeton à la périphérie (évolution notée dans arc42 §11).
- Global : `X-Request-Id` (aussi dans le journal d'accès JSON), corps limité à 2 Mio, en-têtes de sécurité et
  `Cache-Control: no-store` sur les API, spans OpenTelemetry + propagation `traceparent`.
- Démo de traduction de protocole à la périphérie :

```bash
curl -s -H "Authorization: Bearer $MEDECIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"identifiantUnique":"1987654302","typePrestation":"CONSULTATION"}' \
  http://localhost:8000/api/cnam-json/droits
```

La passerelle valide le JSON (mêmes facettes que `cnam.xsd`), construit l'enveloppe SOAP 1.1 `verifierDroitsCNAM`
avec un en-tête WS-Security (`UsernameToken` `svc-gateway` en `PasswordText` + `Nonce` + `Timestamp` de 5 min),
retire l'en-tête `Authorization` (le legacy ne voit jamais le JWT), puis convertit la réponse ou la faute SOAP
(`codeErreur`) en JSON (montants en `…Millimes`).

## 7. PostgreSQL 18

Une base et un rôle par service (`platform/postgres/init/`, exécuté à la création du volume), `CONNECT` retiré à
`PUBLIC` : un service ne peut pas se connecter à la base d'un autre.

| Base / rôle | Service | Variable de connexion (déjà dans `compose.yaml`) |
|---|---|---|
| `keycloak` | Keycloak | `KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak` |
| `cnam` | cnam-soap (Java) | `SPRING_DATASOURCE_URL=jdbc:postgresql://postgres:5432/cnam` + `_USERNAME` / `_PASSWORD` |
| `portal` | patient-portal (.NET) | `ConnectionStrings__Portal=Host=postgres;Port=5432;Database=portal;Username=portal;Password=…` |
| `telemetry` | telemetry (Go) | `DATABASE_URL=postgres://telemetry:…@postgres:5432/telemetry?sslmode=disable` |
| `dashboard` | clinical-dashboard (Node) | `DATABASE_URL=postgres://dashboard:…@postgres:5432/dashboard` |

## 8. Kafka 4.4 (KRaft, un nœud)

- `auto.create.topics.enable=false` : les topics viennent du contrat `contracts/asyncapi/nabd-events.v1.yaml`,
  créés par `kafka-init` (`platform/kafka/create-topics.sh`, idempotent, relancé par `scripts/dev.sh seed`).
- 7 topics (3 partitions, rétention 1 jour pour les constantes, 7 jours sinon) + 8 DLQ `<topic>.dlq.<consommateur>`
  (une par opération `receive` de l'AsyncAPI, 1 partition, 14 jours).
- Réseau Docker : `KAFKA_BOOTSTRAP=kafka:9092` ; hôte : `localhost:9094`.

## 9. Temporal

Serveur de développement (`temporal server start-dev`, SQLite persisté dans le volume `temporal-data`), namespace
**`nabd`**, `TEMPORAL_ADDRESS=temporal:7233`, file de tâches `emergency-care` (care-orchestrator), UI sur le port 8233
sous `/ops/temporal/` (`--ui-public-path`, le même préfixe que sur Kubernetes).

## 10. Observabilité (profil `observability`)

- Variables standard injectées dans chaque service : `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-lgtm:4317`,
  `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`, `OTEL_SERVICE_NAME=<service>`,
  `OTEL_RESOURCE_ATTRIBUTES=service.namespace=nabd,deployment.environment.name=dev`, `OTEL_PROPAGATORS=tracecontext,baggage`.
  Un collecteur absent ne doit jamais bloquer un service (`OTEL_SDK_DISABLED=true` dans le `.env` pour le faire taire).
- Grafana, dossier **Nabd** (`platform/observability/grafana/dashboards/`) :
  - *Signaux d'or par service* : latence, trafic, erreurs, saturation à partir des métriques OpenTelemetry standard
    (`http.server.request.duration`, `rpc.server.call.duration`/`rpc.server.duration`, `http.server.active_requests`,
    mémoire du runtime, `messaging.client.*`), filtrées par `service_name`.
  - *Indicateurs métier* : contrat de métriques `nabd.*` que les services doivent publier :

| Instrument OTel | Type | Unité | Attributs | Émetteur |
|---|---|---|---|---|
| `nabd.alerts.raised` | Counter | `{alert}` | `nabd.alert.type`, `nabd.risk.level` | telemetry |
| `nabd.interventions.active` | UpDownCounter | `{intervention}` | — | care-orchestrator |
| `nabd.interventions.completed` | Counter | `{intervention}` | `nabd.intervention.outcome` | care-orchestrator |
| `nabd.intervention.duration` | Histogram | `s` | `nabd.intervention.outcome` | care-orchestrator |
| `nabd.alert_to_sheet.duration` | Histogram | `s` | — | clinical-dashboard (SLO < 5 s p95) |
| `nabd.news2.score` | Gauge | `{score}` | `nabd.patient.id` | telemetry |
| `nabd.care_sheets.issued` | Counter | `{sheet}` | `nabd.billing.status` | integration-hub |
| `nabd.ai.briefings` | Counter | `{briefing}` | `nabd.ai.generated_by` | ai-copilot |

- La passerelle exporte ses spans (OTLP/HTTP) : une requête se suit depuis l'entrée jusqu'aux services dans Tempo.

## 11. Contrat des images applicatives (profil `apps`)

Chaque service est déjà déclaré ; la tâche qui l'implémente n'ajoute que son code et son `Dockerfile` :

- contexte de construction = **racine du dépôt** (`build.context: ../..`), fichier `services/<nom>/Dockerfile`
  (`web/Dockerfile` pour le client) ; image locale `nabd/<nom>:dev` ;
- utilisateur **non root** ; le conteneur tourne avec `cap_drop: [ALL]` et `no-new-privileges` ;
- sonde `GET /health/ready` sur le port HTTP du service, appelée par la commande de `healthcheck` du service :
  `curl` pour les images JVM / .NET / Node / Python, `wget` pour `web` (nginx), et pour les images *distroless* Go
  et Rust le binaire lui-même : `/app/<nom> healthcheck <url>` (à adapter dans `compose.yaml` si l'image diffère) ;
- configuration exclusivement par variables d'environnement (voir le bloc du service dans `compose.yaml`) ;
- ports internes de la spécification §4 : cnam-soap 8081 · integration-hub 8082/9082 · patient-portal 8083 ·
  telemetry 9090 (+8084 santé) · care-orchestrator 8085 · ai-copilot 8086 · mcp-server 8087 ·
  device-simulator 8088 · clinical-dashboard 4000 · web 8080.

### Variables ajoutées à l'intégration (Tâche 11)

Variables demandées par les services (README de chaque service) et câblées dans `compose.yaml`. Celles qui portent
une valeur par défaut `${VAR:-…}` peuvent être surchargées dans `deploy/compose/.env` sans être obligatoires (les
`.env` existants restent valides) :

| Variable | Services | Valeur compose | Rôle |
|---|---|---|---|
| `SEED_DATA_PATH` | tous sauf `web` | chemin du jeu de données copié dans l'image | jeu de données de référence (`contracts/seed/seed-data.yaml`) |
| `LOG_LEVEL` | clinical-dashboard, telemetry, care-orchestrator, device-simulator | `${LOG_LEVEL:-info}` | niveau des journaux JSON |
| `AI_BRIEFING_TIMEOUT` | care-orchestrator | `10s` | délai maximal de la fiche IA avant repli |
| `ALERT_MAX_AGE` | care-orchestrator | `24h` | âge maximal d'une alerte pour démarrer un processus |
| `PSEUDONYM_SALT` | care-orchestrator | `${PSEUDONYM_SALT:-nabd-dev-pseudonym-salt}` | sel du pseudonyme patient envoyé à l'IA — **à définir dans `.env` hors démonstration** |
| `FHIR_VALIDATION_ENABLED` | integration-hub | `${FHIR_VALIDATION_ENABLED:-false}` | validation HAPI des ressources FHIR produites (journalise les écarts) |
| `GATEWAY_BASE_URL` | mcp-server | `http://api-gateway:9080` | passerelle interne (nom retenu, pas `GATEWAY_URL`) |
| `NABD_GATEWAY_URL`, `NABD_OIDC_AUTHORITY`, `NABD_OIDC_CLIENT_ID`, `NABD_GRAFANA_URL`, `NABD_TEMPORAL_UI_URL`, `NABD_KAFKA_UI_URL` | web | URL publiques `localhost` | écrites dans `/config.js` au démarrage du conteneur |
| `NABD_DEMO_MODE` | web | `${NABD_DEMO_MODE:-true}` | l'écran de connexion liste les comptes fictifs de démonstration ; `false` hors démonstration |

**Clé de signature CNAM partagée.** Le service ponctuel `cnam-signing-init` (profil `apps`, image JRE Temurin) génère
une seule fois, dans le volume `cnam-signing`, un keystore PKCS#12 RSA 3072 (`cnam-signing.p12`, alias
`cnam-nabd-demo`, propriétaire uid 10001, mode 0400) et son certificat PEM (`cnam-signing.crt`, 0444). `cnam-soap`
signe les feuilles de soins avec ce keystore (`CNAM_SIGNING_KEYSTORE`, `CNAM_SIGNING_KEYSTORE_PASSWORD`,
`CNAM_SIGNING_KEY_ALIAS`) ; `integration-hub` vérifie la signature avec ce certificat (`CNAM_SIGNING_CERT_PATH`), donc
l'identité du signataire et pas seulement l'intégrité. Les deux montent le volume en lecture seule sous
`/run/nabd/signing`. `CNAM_SIGNING_KEYSTORE_PASSWORD` vaut `nabd-demo-signing` par défaut (clé de démonstration) ; le
changer dans `.env` impose de supprimer le volume (`docker volume rm nabd_cnam-signing` ou `scripts/dev.sh reset --yes`)
pour régénérer la clé.

Autres réglages : limite mémoire d'`ai-copilot` portée à **320M** (budget du profil `apps` : +64 Mo) ; l'image de
`clinical-dashboard` est construite avec `NODE_IMAGE=node:24.22.3-alpine3.24` (argument de build), car le client
Kafka `@platformatic/kafka` exige Node ≥ 22.22.

## 12. Images épinglées (vérifiées sur les registres le 2026-11-17)

| Image | Tag |
|---|---|
| `postgres` | `18.7-alpine3.24` |
| `apache/kafka-native` / `apache/kafka` (init) | `4.4.0` |
| `temporalio/temporal` (CLI, serveur de dev + UI) | `1.10.1` |
| `quay.io/keycloak/keycloak` | `26.8.2` |
| `apache/apisix` | `3.20.0-debian` |
| `grafana/otel-lgtm` | `0.41.0` |
| `kafbat/kafka-ui` (Docker Hub ; même version que `ghcr.io/kafbat/kafka-ui`) | `v1.5.0` |
| `ollama/ollama` | `0.40.16` |

## 13. Dépannage

- **Keycloak lent au premier démarrage** (≈ 1 à 2 min : construction Quarkus + import du realm) : la passerelle
  répond déjà, les routes protégées renvoient `401` tant que les clés ne sont pas disponibles.
- **Secret modifié dans `.env` sans effet** : PostgreSQL et Keycloak gardent les valeurs du premier démarrage →
  `scripts/dev.sh reset --yes`.
- **Git Bash** : `scripts/dev.sh` désactive la conversion de chemins MSYS (`MSYS_NO_PATHCONV=1`) ; pour des commandes
  `docker` manuelles contenant des chemins de conteneur, faire de même.
- Journaux : `scripts/dev.sh logs <service>` ; état : `scripts/dev.sh ps`.
