# `ai-copilot` (S7) — copilote IA de Nabd

Service **Python 3.14 / FastAPI** de l'IA responsable de la plateforme (spécification de conception §7 étape 5,
§8.1–§8.2). Contrat : `contracts/openapi/ai-copilot.v1.yaml` (source de vérité). Port interne **8086**, exposé par
la passerelle sous `http://localhost:8000/api/ai/…`.

| Fonction | Interface | Rôle requis |
|---|---|---|
| Fiche d'intervention d'urgence | `POST /v1/briefings` (REST) | `service` (care-orchestrator) |
| Assistant patient (client MCP) | `POST /v1/assistant/messages` (REST) | `patient` |
| Détection d'anomalies en flux | consomme `nabd.telemetry.vitals.v1` (Protobuf), publie `nabd.ai.anomalies.v1` (CloudEvents JSON) | — |
| Sondes | `GET /health/live`, `GET /health/ready` | public |

## Principes (OWASP Top 10 LLM 2025, NIST AI RMF)

- **Le modèle n'est jamais dans le chemin de décision** : NEWS2, orientation et alertes sont déterministes ; la
  fiche est une aide validée par le médecin ; les pré-alertes IA portent `decisional: false`.
- **Repli déterministe** : clé absente, délai dépassé (`LLM_TIMEOUT_SECONDS`, 8 s), refus (`stop_reason =
  refusal`), erreur d'API, sortie non conforme au schéma ou non traçable, disjoncteur ouvert → la fiche est
  produite par les règles (`generatedBy = RULES`), toujours en `200`. Une panne d'IA ne fait jamais échouer une
  urgence.
- **Pseudonymisation** avant tout appel (`app/privacy/pseudonymize.py`) : projection par liste blanche du
  contexte (ni `patientRef` ni `interventionId`), suppression des champs d'identité des résultats d'outils (noms,
  identifiant CNAM, date de naissance → âge, coordonnées, adresse), nettoyage du texte libre (identifiants CNAM,
  dates, téléphones, courriels, UUID, noms du jeu de référence). Un journal d'audit (`nabd.audit`) trace chaque
  appel (empreinte SHA-256 du contenu envoyé, jamais le contenu).
- **Compromis assumé (assistant)** : dans le message *saisi par le patient*, les noms et identifiants CNAM sont
  retirés mais **les dates sont conservées** (elles servent à demander un créneau) ; une date tapée par le patient
  (y compris, s'il l'écrit, sa date de naissance) peut donc atteindre le modèle. Les identifiants de ressources
  (créneau, praticien, rendez-vous) sont remplacés par des alias réversibles propres à la conversation
  (`creneau-1`…), retraduits par le service avant l'appel MCP ; le modèle ne voit jamais d'UUID.
- **Sorties structurées** et **traçabilité** : chaque constat cite un chemin `sourceRef` du contexte (vérifié).
- **Moindre privilège** pour l'assistant : jeton obtenu par **échange de jeton RFC 8693** (client `svc-ai`,
  audience `svc-mcp`, portée `delegate-mcp`) ; le jeton du patient n'est jamais transmis au serveur MCP ; seuls
  les outils patient sont proposés au modèle et `patientId` est imposé (celui du jeton).
- **Garde-fou** : un message évoquant une urgence vitale (douleur thoracique, détresse respiratoire, malaise…)
  reçoit immédiatement une consigne déterministe (« appelez le 190 »), sans modèle ni outil.

## Intégration Claude (SDK officiel `anthropic` 2.12)

- Modèle `LLM_MODEL` (défaut `claude-opus-5-5`), **pensée adaptative** (`thinking={"type": "adaptive"}`) avec un
  **effort explicite** (`LLM_EFFORT`, défaut `low` : tâches de synthèse et de dialogue sous délai de 8 s).
- **Streaming** (`client.beta.messages.stream(...)` + `get_final_message()`), jamais de pré-remplissage
  (*prefill*) de la réponse.
- Fiche : **sorties structurées** `output_config.format` (schéma JSON), puis validation Pydantic et vérification
  des `sourceRef`.
- **Repli côté serveur sur refus activé** : paramètre `fallbacks="default"` avec le bêta
  `server-side-fallback-2026-07-01` — un refus des classifieurs est rejoué par l'API sur le modèle recommandé
  pour la catégorie, dans le même appel. Si toute la chaîne refuse (`stop_reason == "refusal"`, vérifié avant de
  lire le contenu), le service passe aux règles.
- `max_retries=0` (le délai appartient à l'appelant), erreurs typées du SDK capturées de la plus spécifique à la
  plus générale, disjoncteur partagé (3 échecs → 30 s sans appel).
- Assistant : boucle d'outils pilotée par le service (outils = outils MCP), `eager_input_streaming=True`, chaque
  entrée d'outil validée contre son schéma JSON avant exécution, résultats renvoyés en un seul message
  utilisateur, blocs de pensée renvoyés tels quels.
- Profil `ai-local` : adaptateur **Ollama** (`/api/chat` natif, `format` = schéma JSON, outils). Décisions
  détaillées : `docs/adr-002-port-llm-et-repli.md`.

## Détection d'anomalies (non supervisée, en ligne)

River **Half-Space Trees** (score multivarié par patient, caractéristiques normalisées par des bornes
physiologiques) combiné à un **z-score robuste** par constante (médiane/MAD d'une fenêtre de référence qui
n'absorbe pas les valeurs anormales), persistance sur 3 lots, période de silence de 30 lots, sévérité `INFO` /
`WATCH`. Consommateur idempotent (déduplication `ce_id`), 3 tentatives puis DLQ
`nabd.telemetry.vitals.v1.dlq.ai-copilot`. Choix du client Kafka : `docs/adr-001-kafka-client.md` ; détecteur :
`docs/adr-003-detection-anomalies.md`.

## Architecture (hexagonale)

```
app/
  api/            adaptateurs entrants FastAPI (briefings, assistant, santé, problèmes RFC 9457, JWT)
  briefing/       cas d'usage « fiche » : modèles du contrat, contexte + traçabilité, prompt, service
  assistant/      cas d'usage « assistant » : ports, échange de jeton, client MCP, conversations, service
  anomaly/        détecteur (domaine), service applicatif, CloudEvents, adaptateurs Kafka, liaisons Protobuf
  llm/            port LlmProvider + adaptateurs anthropic / ollama / rules (+ assistant par règles), disjoncteur
  privacy/        pseudonymiseur
  security/       validation JWT (JWKS Keycloak)
  observability/  logs JSON, OpenTelemetry
  container.py    racine de composition ; main.py : point d'entrée uvicorn
tools/gen_proto.py  génération Protobuf depuis contracts/proto (buf export + grpcio-tools) → gen/ (non versionné)
```

## Tests locaux

```bash
cd services/ai-copilot
uv venv --python 3.14 && uv sync          # dépendances verrouillées (uv.lock)
uv run pytest                              # génère gen/ depuis contracts/proto si absent (npx + Buf requis)
uv run ruff check . && uv run ruff format --check . && uv run mypy app tests tools
```

Les tests unitaires n'utilisent aucune infrastructure : faux serveur Messages (SDK réel + flux SSE), faux Ollama,
serveur MCP en mémoire (SDK MCP officiel, y compris Streamable HTTP via ASGI), faux Keycloak (HTTP simulé),
doublures Kafka. Les réponses sont validées contre le contrat OpenAPI et les événements contre le JSON Schema.

## Phase conteneurs (non exécutée localement)

`uv run pytest -m integration` avec la pile compose démarrée :
- `tests/integration/test_kafka_roundtrip.py` — courtier réel : lot Protobuf → pré-alerte publiée ;
- `tests/integration/test_live_dependencies.py` — appel Claude réel (si `ANTHROPIC_API_KEY`) et échange de jeton
  Keycloak réel (`SVC_AI_CLIENT_SECRET`).

Image : `docker build -f services/ai-copilot/Dockerfile .` (contexte = racine du dépôt ; étape Buf pour les
contrats, utilisateur non root, `curl` pour la sonde compose).

## Variables d'environnement

| Variable | Défaut local | Rôle |
|---|---|---|
| `PORT` | `8086` | Port HTTP |
| `LLM_PROVIDER` | `anthropic` | `anthropic`, `ollama` ou `rules` |
| `LLM_MODEL` | `claude-opus-5-5` | Modèle Claude |
| `LLM_TIMEOUT_SECONDS` | `8` | Délai d'une génération (fiche, tour d'assistant) avant repli |
| `ANTHROPIC_API_KEY` | — | Absente ou vide → règles uniquement (`checks.llm = DOWN`) |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `http://localhost:11434`, `qwen3.5:4b` | Profil `ai-local` |
| `KAFKA_BOOTSTRAP` | `localhost:9094` | Courtier Kafka |
| `MCP_SERVER_URL` | `http://localhost:8087/mcp` | Point MCP (Streamable HTTP) |
| `GATEWAY_BASE_URL` | `http://localhost:8000` | Déclarée par compose ; non utilisée (accès plateforme via MCP) |
| `KEYCLOAK_ISSUER`, `KEYCLOAK_JWKS_URL`, `KEYCLOAK_AUDIENCE` | realm `nabd`, audience `nabd-api` | Validation JWT |
| `KEYCLOAK_TOKEN_URL`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET` | `svc-ai` | Échange de jeton RFC 8693 |
| `OTEL_*` | — | OpenTelemetry standard (`OTEL_SDK_DISABLED=true` pour le couper) |

Variables ajoutées (absentes de `compose.yaml`, valeurs par défaut adaptées) : `LLM_EFFORT` (`low`),
`ANOMALY_ENABLED` (`true`), `ANOMALY_MAX_PATIENTS` (`100`), `KAFKA_GROUP_ID` (`ai-copilot`), `MCP_TOKEN_AUDIENCE` (`svc-mcp`), `MCP_TOKEN_SCOPE`
(`delegate-mcp`), `ASSISTANT_TIMEOUT_SECONDS` (`25`), `SEED_DATA_PATH` (`/app/seed/seed-data.yaml` dans l'image).

**Prérequis d'intégration** : le jeton du patient reçu par `/v1/assistant/messages` doit contenir `svc-ai` dans
son audience (Keycloak : le client `nabd-web` demande la portée optionnelle `delegate-ai`), condition de l'échange
de jeton standard de Keycloak.
