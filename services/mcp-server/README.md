# `mcp-server` (S8) — serveur MCP de Nabd

Serveur **Model Context Protocol** (spécification **2026-07-28**) en **Python 3.14**, SDK officiel `mcp` 2.3.0
(`MCPServer`), qui expose les capacités de la plateforme aux agents IA (Claude Desktop, Claude Code, l'assistant
patient d'`ai-copilot`). Spécification de conception §8.3 et §9. Port interne **8087** ; publié par la
passerelle sur `http://localhost:8000/mcp`.

## Protocole

- Transport **Streamable HTTP sans état** sur `/mcp` : chaque message est un `POST`, réponse JSON ; pas de
  session (`Mcp-Session-Id`), la version de protocole voyage dans `_meta` (les clients 2025 restent servis).
- **Ressource protégée OAuth 2.1** : métadonnées RFC 9728 sur `/.well-known/oauth-protected-resource` (et la
  forme suffixée `/.well-known/oauth-protected-resource/mcp`), serveur d'autorisation = Keycloak
  (`MCP_AUTHORIZATION_SERVER`). Sans jeton valide : `401` + `WWW-Authenticate: Bearer …, resource_metadata="…"` ;
  sans la portée `delegate-mcp` : `403 insufficient_scope`.
- Le jeton entrant est validé localement (JWKS, émetteur, expiration) et doit être **émis pour ce serveur** :
  audience `svc-mcp` (ajoutée par la portée `delegate-mcp`) ou l'URL de la ressource. Un jeton destiné aux seules
  API de la plateforme (`nabd-api`) est refusé (protection contre le *token passthrough*).
- **Le jeton entrant n'est jamais relayé** : chaque appel aval passe par la passerelle (`GATEWAY_BASE_URL`) avec un
  jeton obtenu par **échange de jeton RFC 8693** (client `svc-mcp`, audience `nabd-api`) au nom du même
  utilisateur. Le type `DelegatedToken` rend la règle vérifiable par mypy : le client passerelle n'accepte rien
  d'autre.

## Outils (sorties en français + contenu structuré)

| Outil | Rôles | Appel aval (via la passerelle) |
|---|---|---|
| `search_patients` | medecin, infirmier, admin | GraphQL `patients(filter)` |
| `get_patient_summary` | patient (son dossier), soignants | patient : REST portail (profil, rendez-vous, ordonnances) ; soignants : GraphQL `patient(id)` |
| `get_latest_vitals` | soignants | GraphQL `patient.latestVitals`, `news2` |
| `list_active_alerts` | soignants | GraphQL `alerts(status: ACTIVE)` |
| `check_cnam_coverage` | soignants, service | `POST /fhir/CoverageEligibilityRequest/$check` (hub) |
| `find_available_slots` | patient, soignants | `GET /practitioners`, `GET /practitioners/{id}/slots` (créneaux d'urgence exclus) |
| `book_appointment` | patient (pour lui-même), soignants | `POST /patients/{id}/appointments` + `Idempotency-Key` déterministe |
| `get_intervention_status` | soignants | GraphQL `intervention(id)` |
| `translate_message` | soignants, service | `POST /translate` (hub) |

Un patient est **confiné à son propre dossier** (OWASP API1 — BOLA) : `patientId` est facultatif pour lui et tout
autre identifiant est refusé avant le moindre appel ; les rôles sont vérifiés localement puis revérifiés par les
services aval (défense en profondeur).

**Ressources** : `nabd://patients/{id}/fhir` (FHIR R5 `Patient`, même confinement), `nabd://protocols/news2`
(barème NEWS2 en Markdown, depuis `contracts/seed/seed-data.yaml`), `nabd://cnam/tarifs` (taux, plafonds,
lettres-clés, actes, en millimes). **Prompts** : `briefing_urgence(interventionId)`, `resume_patient(patientId)`.

## Tests locaux

```bash
cd services/mcp-server
uv venv --python 3.14 && uv sync
uv run pytest
uv run ruff check . && uv run ruff format --check . && uv run mypy app tests
```

Les tests démarrent l'application réelle en mémoire (ASGI) et lui parlent avec le **client MCP officiel** sur
Streamable HTTP ; Keycloak (JWKS, échange de jeton) et la passerelle sont simulés au niveau HTTP. Ils vérifient
notamment : `401` + `WWW-Authenticate`, refus des jetons non destinés au serveur, les 9 outils, le confinement du
patient (`book_appointment`, `get_patient_summary`, ressource FHIR), l'absence de relais du jeton entrant.

## Phase conteneurs (non exécutée localement)

`uv run pytest -m integration` avec la pile compose : `tests/integration/test_keycloak.py` (JWKS et échange réels
avec `SVC_MCP_CLIENT_SECRET`, puis appel de `/mcp` à travers APISIX). Image :
`docker build -f services/mcp-server/Dockerfile .` (utilisateur non root, `curl` pour la sonde compose).

Démonstration avec un agent : déclarer le serveur `http://localhost:8000/mcp` dans Claude Desktop / Claude Code ;
l'agent découvre Keycloak grâce aux métadonnées RFC 9728 et doit demander la portée `delegate-mcp`.

## Variables d'environnement

| Variable | Défaut local | Rôle |
|---|---|---|
| `PORT` | `8087` | Port HTTP |
| `MCP_RESOURCE_URL` | `http://localhost:8000/mcp` | Identifiant de la ressource (RFC 9728 / RFC 8707) |
| `MCP_AUTHORIZATION_SERVER` | `http://localhost:8000/auth/realms/nabd` | Serveur d'autorisation annoncé |
| `GATEWAY_BASE_URL` | `http://localhost:8000` | Passerelle APISIX (appels aval) |
| `TOKEN_EXCHANGE_AUDIENCE` | `nabd-api` | Audience demandée lors de l'échange |
| `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL` | realm `nabd` | Validation du jeton entrant |
| `KEYCLOAK_TOKEN_URL`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET` | `svc-mcp` | Échange de jeton RFC 8693 |
| `KEYCLOAK_AUDIENCE` | `nabd-api` | Déclarée par compose ; audience des API aval (le serveur exige la sienne, voir ADR-001) |
| `OTEL_*` | — | OpenTelemetry standard |

Variables ajoutées (absentes de `compose.yaml`) : `MCP_ACCEPTED_AUDIENCES` (défaut
`svc-mcp,<MCP_RESOURCE_URL>`), `MCP_REQUIRED_SCOPE` (`delegate-mcp`), `MCP_ALLOWED_HOSTS` (protection DNS
rebinding, défaut `localhost:*,127.0.0.1:*,mcp-server:*,api-gateway:*`), `DOWNSTREAM_TIMEOUT_SECONDS` (`5`),
`SEED_DATA_PATH` (`/app/seed/seed-data.yaml` dans l'image).
