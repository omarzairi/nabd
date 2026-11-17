# Nabd Platform — Implementation Roadmap

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Each task below is one subsystem. Its implementer first writes a detailed TDD plan for that subsystem at
> `docs/plans/2026-11-17-<subsystem>.md` (superpowers:writing-plans), then executes it with frequent commits.

**Goal:** Build the Nabd smart-healthcare platform: four protocol services (SOAP, REST, GraphQL, gRPC), a protocol-mediation hub, a Temporal-orchestrated emergency-care saga, AI copilot + MCP server, IoT simulator, API gateway and a single web client — all runnable with `docker compose up`.

**Architecture:** Event-driven polyglot microservices with mediation at the boundaries (spec §2, approach B). Contract-first: every interface is defined in `contracts/` before any service consumes it. Kafka (CloudEvents) carries domain events; Temporal runs the saga; APISIX is the single entry point; Keycloak issues every token.

**Tech Stack:** Java 25/Spring Boot 4.1/Spring-WS 5 · Kotlin/Apache Camel 4/HAPI FHIR R5 · C#/.NET 10 · TypeScript/Node LTS/GraphQL Yoga/React 19 · Go 1.27/grpc-go/Temporal · Python 3.14/FastAPI/Anthropic SDK/MCP SDK · Rust 2024/tonic · Kafka 4.4 · PostgreSQL 18 · Keycloak 26.8 · APISIX 3.20 · OpenTelemetry/grafana-otel-lgtm.

**Spec:** `docs/architecture/design-spec.md` (read it in full before any task). Research evidence: `docs/research/01..04-*.md`.

## Global Constraints

- Every service lives in `services/<name>/` (web client in `web/`), with a multi-stage `Dockerfile` whose build context is the **repo root** (so it can read `contracts/`), a `README.md`, and tests runnable inside Docker.
- Container images run as a **non-root** user, expose `GET /health/live` and `GET /health/ready` (gRPC services also implement `grpc.health.v1.Health`).
- Ports exactly as spec §4: cnam-soap 8081, integration-hub 8082/9082, patient-portal 8083, telemetry 9090 (gRPC) + 8084 (HTTP), care-orchestrator 8085, ai-copilot 8086, mcp-server 8087, device-simulator 8088, clinical-dashboard 4000, web 8080, gateway 9080 (host 8000).
- Seed data comes only from `contracts/seed/seed-data.yaml`; fixed UUIDs from spec §5.1 (`0190a000-0000-7000-8000-00000000000N`).
- Logs: JSON lines with `timestamp, level, service, trace_id, span_id, correlation_id, message`. Never log tokens, passwords or full patient names at INFO+.
- OpenTelemetry via standard env vars (`OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-lgtm:4317`); a missing collector must never crash a service.
- JWT validation in every service: issuer `http://localhost:8000/auth/realms/nabd`, JWKS fetched from `KEYCLOAK_JWKS_URL` (internal `http://keycloak:8080/auth/realms/nabd/protocol/openid-connect/certs`), audience `nabd-api`. Roles: `patient`, `medecin`, `infirmier`, `admin`, service accounts `svc-*`.
- Kafka: bootstrap `kafka:9092`; CloudEvents binary mode; topic names exactly as spec §6.6; consumers idempotent on `ce_id`; DLQ topic `<topic>.dlq.<consumer>`.
- Money in CNAM domain: integer millimes (TND × 1000).
- Dependency versions: latest stable compatible release at build time, pinned in the lockfile/manifest; Docker base images pinned to an exact tag (no `latest`). Do not adopt anything flagged as compromised in research 02 (e.g. LiteLLM 1.82.7/1.82.8).
- Commits: Conventional Commits `<type>(<scope>): <imperative>`, one concern per commit, scope = subsystem name. **No `Co-Authored-By` trailers, no "Generated with" footers.** Never `git add .` blindly; never `--no-verify`.
- Code identifiers and comments in English; user-facing strings (web UI, SOAP operation names, AI output) in French.
- Memory budget: each JVM service `-XX:MaxRAMPercentage=75` with container limit ≤ 512 MiB; Go/Rust ≤ 128 MiB; Node/Python/.NET ≤ 256 MiB.

## Review Focus

1. **Replayed alert event** (Kafka redelivery or telemetry retry): exactly one `EmergencyCareWorkflow` per `alertId` and exactly one ambulance dispatch per `Idempotency-Key` — owned by Task 7 (orchestrator test: deliver the same `alert.raised` twice → one workflow) and Task 4 (portal test: same `Idempotency-Key` twice → same 201 body, one row).
2. **Patient reading another patient's data (OWASP API1 BOLA):** `GET /api/v1/patients/{otherId}` with a patient token → 403 problem+json; GraphQL `patient(id: other)` with a patient token → `FORBIDDEN` error — Task 4 and Task 8 tests.
3. **AI unavailable** (no API key, timeout, refusal): briefing endpoint still returns a deterministic French fiche flagged `generatedBy: "RULES"` within its deadline and the workflow completes — Task 9 test and Task 7 test (AI activity failure → fallback path).
4. **CNAM rights closed / insured unknown:** hub maps SOAP faults to `CoverageStatus.CLOSED|UNKNOWN` (never a 500); the workflow continues and marks billing `A_REGULARISER` — Task 5 (fault mapping test) and Task 7 (Salma Jaziri scenario test).
5. **Spurious sensor spike / stream reconnect:** a single out-of-range sample raises no alert (debounce N=3 consecutive); a device that disconnects and reconnects resumes without duplicate alerts or server panic — Task 6 tests.

---

### Task 1: Contracts (M1)

**Files:**
- Create: `contracts/wsdl/cnam.xsd`, `contracts/wsdl/cnam.wsdl`
- Create: `contracts/openapi/patient-portal.v1.yaml`, `contracts/openapi/.spectral.yaml`
- Create: `contracts/graphql/clinical-dashboard.graphql`
- Create: `contracts/proto/buf.yaml`, `contracts/proto/buf.gen.yaml` (reference only), `contracts/proto/nabd/telemetry/v1/telemetry.proto`, `contracts/proto/nabd/coverage/v1/coverage.proto`, `contracts/proto/nabd/events/v1/vitals_event.proto`
- Create: `contracts/asyncapi/nabd-events.v1.yaml`, `contracts/jsonschema/*.schema.json` (one per JSON event type in spec §6.6)
- Create: `contracts/fhir/mapping-cnam.md`, `contracts/fhir/mapping-portal.md`, `contracts/fhir/mapping-telemetry.md`
- Create: `contracts/seed/seed-data.yaml`, `contracts/README.md`

**Interfaces:**
- Produces: every name later tasks use — SOAP operations of spec §6.1, REST paths of §6.2, GraphQL types of §6.3, gRPC services `nabd.telemetry.v1.{DeviceGateway,MonitoringService,AlertService}` and `nabd.coverage.v1.CoverageService`, CloudEvent types `tn.nabd.<domain>.<event>.v1`, seed identifiers.

- [ ] **Step 1:** Write the detailed contracts plan `docs/plans/2026-11-17-contracts.md`.
- [ ] **Step 2:** Author XSD + WSDL (document/literal wrapped, namespace `http://nabd.tn/cnam/v1`, faults with `codeErreur` enum of spec §6.1). Verify: `xmllint --noout --schema` validates three sample request/response instances stored in `contracts/wsdl/examples/`.
- [ ] **Step 3:** Author OpenAPI 3.1. Verify: `npx @stoplight/spectral-cli lint contracts/openapi/patient-portal.v1.yaml` → 0 errors; every POST that creates has `Idempotency-Key` header param; every error response is `application/problem+json`.
- [ ] **Step 4:** Author protos with protovalidate rules. Verify: `buf lint` and `buf build` pass (run via `docker run bufbuild/buf:<pinned>`).
- [ ] **Step 5:** Author GraphQL SDL. Verify: `npx graphql-inspector validate`-style check or a node script using `graphql`'s `buildSchema` → no errors; Relay connection shapes for `patients`.
- [ ] **Step 6:** Author AsyncAPI 3 + JSON Schemas. Verify: `npx @asyncapi/cli validate contracts/asyncapi/nabd-events.v1.yaml` → valid; each example event validates against its JSON Schema (ajv script).
- [ ] **Step 7:** Author `seed-data.yaml` (6 patients, 5 practitioners/staff, devices, slots, prescriptions, CNAM insured + APCI decisions, tariffs, medicines with fictitious CODE_PCT) and FHIR mapping docs.
- [ ] **Step 8:** Commit per artefact family (`feat(contracts): add CNAM WSDL and XSD`, `… OpenAPI`, `… protobuf`, `… GraphQL SDL`, `… AsyncAPI and event schemas`, `feat(contracts): add shared seed dataset`, `docs(contracts): add FHIR mappings`).

### Task 2: Platform & local deployment (M2)

**Files:**
- Create: `deploy/compose/compose.yaml`, `deploy/compose/.env.example`, `deploy/compose/README.md`
- Create: `platform/postgres/init/*.sql` (one DB + role per service: cnam, portal, telemetry, dashboard, keycloak)
- Create: `platform/kafka/create-topics.sh`
- Create: `platform/keycloak/nabd-realm.json` (realm `nabd`, clients `nabd-web` (public, PKCE), `nabd-api` (audience), service accounts `svc-*`, token-exchange enabled for `svc-mcp`/`svc-ai`, users + roles of spec §5.2 with `patient_id` attribute mapper)
- Create: `platform/gateway/config.yaml`, `platform/gateway/apisix.yaml` (routes of spec §3 + §9; `grpc-web` for `/api/telemetry/*`; `body-transformer` JSON→SOAP demo route `/api/cnam-json/droits`)
- Create: `platform/observability/grafana/dashboards/*.json`
- Create: `scripts/dev.ps1`, `scripts/dev.sh` (up/down/logs/seed helpers), `.wslconfig.example`

**Interfaces:**
- Consumes: Task 1 topic names, seed users.
- Produces: service names/hostnames and env vars every service relies on (`DATABASE_URL`-style per language, `KAFKA_BOOTSTRAP`, `KEYCLOAK_JWKS_URL`, `TEMPORAL_ADDRESS=temporal:7233`, `OTEL_*`). Service blocks for S1–S9/W are declared with `build:` pointing at their Dockerfiles and the profile `apps`, so later tasks only add code.
- Produces (gateway routes, host `localhost:8000`):

  | Path prefix | Upstream | Plugins |
  |---|---|---|
  | `/auth/*` | `keycloak:8080` | — |
  | `/api/portal/*` → strip to `/api/*` | `patient-portal:8083` | openid-connect (bearer), limit-count, cors |
  | `/api/graphql` | `clinical-dashboard:4000/graphql` | openid-connect, cors (SSE allowed) |
  | `/api/telemetry/*` | `telemetry:9090` (gRPC) | grpc-web, openid-connect, cors |
  | `/api/hub/*` → strip | `integration-hub:8082` | openid-connect, cors |
  | `/api/ai/*` → strip | `ai-copilot:8086` | openid-connect, limit-count |
  | `/api/simulator/*` → strip | `device-simulator:8088` | openid-connect (role `admin`) |
  | `/api/cnam-json/droits` | `cnam-soap:8081/ws/cnam` | body-transformer JSON→SOAP→JSON (edge translation demo) |
  | `/soap/cnam` | `cnam-soap:8081/ws/cnam` | openid-connect (role `admin`) — raw SOAP explorer |
  | `/mcp`, `/.well-known/oauth-protected-resource*` | `mcp-server:8087` | cors |
  | `/` | `web:8080` | — |

- [ ] **Step 1:** Write `docs/plans/2026-11-17-platform.md`.
- [ ] **Step 2:** Infra services (postgres:18 exact tag, apache/kafka-native 4.4.0, temporal dev server + UI, keycloak 26.8.x `start-dev --import-realm`, apisix 3.20 standalone, grafana/otel-lgtm 0.41.0 under profile `observability`, kafbat-ui under `tools`, ollama under `ai-local`), all with healthchecks and memory limits.
- [ ] **Step 3:** Verify: `docker compose -f deploy/compose/compose.yaml up -d` (infra only) → all healthy; `curl -s localhost:8000/auth/realms/nabd/.well-known/openid-configuration` returns issuer `http://localhost:8000/auth/realms/nabd`; password grant for `dr.belhadj` (dev-only direct grant on a test client) returns a JWT with role `medecin`; topics listed by `kafka-topics.sh --list` match spec §6.6.
- [ ] **Step 4:** Commit per concern (`feat(platform): add postgres init`, `… kafka topics`, `… keycloak realm`, `… apisix gateway`, `feat(deploy): add compose stack with profiles`, `feat(platform): add grafana dashboards`).

### Task 3: `cnam-soap` (S1, Java)

**Files:** `services/cnam-soap/**` (Maven wrapper, `pom.xml`, JAXB generated from `contracts/wsdl/cnam.xsd`, Flyway migrations seeded from `seed-data.yaml`).

**Interfaces:**
- Consumes: `contracts/wsdl/*`, `contracts/seed/seed-data.yaml`.
- Produces: SOAP endpoint `http://cnam-soap:8081/ws/cnam`, WSDL at `/ws/cnam.wsdl`; WS-Security UsernameToken user `svc-hub` (password from env `CNAM_WS_PASSWORD`).

- [ ] **Step 1:** Write `docs/plans/2026-11-17-cnam-soap.md`.
- [ ] **Step 2 (TDD, MockWebServiceClient):** tests for each operation using seed patients: `verifierDroitsCNAM` for Ahmed → droits ouverts, filière `PUBLIQUE`, APCI active; for Salma → SOAP Fault `DROITS_FERMES`; unknown id → `ASSURE_INCONNU`; missing UsernameToken → security fault.
- [ ] **Step 3 (TDD, pure unit):** reimbursement calculator — consultation C (30 TND) at 70 % → part CNAM 21 000 millimes; APCI line → 100 % and `horsPlafond=true`; CNAM share capped at remaining ceiling; REMBOURSEMENT filed after 60 days → `DELAI_DEPOT_DEPASSE`.
- [ ] **Step 4:** `emettreFeuilleDeSoins` returns an enveloped XMLDSig signature that a test verifies with the public key; `comparerPrisesEnCharge` returns both prestations side by side.
- [ ] **Step 5:** Dockerfile (eclipse-temurin 25 JRE, non-root), health endpoints, OTel java agent or Micrometer tracing. Verify: `docker build -f services/cnam-soap/Dockerfile .` runs the test suite and succeeds.
- [ ] **Step 6:** Commit per feature (`feat(cnam-soap): …`, `test(cnam-soap): …`).

### Task 4: `patient-portal` (S2, C#)

**Files:** `services/patient-portal/**` (`src/PatientPortal.Api`, `src/PatientPortal.Domain`, `src/PatientPortal.Infrastructure`, `tests/PatientPortal.Tests`).

**Interfaces:**
- Consumes: `contracts/openapi/patient-portal.v1.yaml`, seed data, Kafka topics `nabd.portal.appointments.v1`, `nabd.portal.dispatches.v1`.
- Produces: REST API at `http://patient-portal:8083/api/v1/...` exactly matching the OpenAPI contract; outbox-published CloudEvents.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-patient-portal.md`.
- [ ] **Step 2 (TDD):** appointment booking — free slot → 201 + `Location`; same slot booked concurrently twice → exactly one 201, one 409 problem+json; same `Idempotency-Key` replayed → identical 201 body, single row; missing `Idempotency-Key` on POST → 400.
- [ ] **Step 3 (TDD):** BOLA — patient token for patient 1 on `/patients/{patient2}` → 403; `medecin` token → 200. PATCH with stale `If-Match` → 412.
- [ ] **Step 4 (TDD):** emergency endpoints (`/emergency/appointments`, `/emergency/ambulance-dispatches`, cancel) restricted to `svc-orchestrator`; outbox row written in the same transaction and published to Kafka (Testcontainers).
- [ ] **Step 5:** Contract conformance: Schemathesis run against the container using the OpenAPI file → no failures on documented status codes.
- [ ] **Step 6:** Dockerfile (.NET 10 runtime, chiseled/non-root), health, OTel. Commit per feature.

### Task 5: `integration-hub` (S5, Kotlin + Camel)

**Files:** `services/integration-hub/**` (Gradle Kotlin DSL; Camel routes per pattern in `routes/`; `fhir/` mappers; `translate/` lab).

**Interfaces:**
- Consumes: CNAM WSDL (Task 1/3), `nabd.coverage.v1` proto, FHIR mapping docs.
- Produces: gRPC `CoverageService` on `integration-hub:9082`; REST/FHIR + `POST /translate` on `integration-hub:8082`.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-integration-hub.md` (decide Spring Boot 4.1 vs Quarkus per Camel compatibility; record ADR).
- [ ] **Step 2 (TDD, WireMock/MockWebServer for SOAP):** `CheckCoverage(Ahmed)` → `COVERED` with rate and remaining ceiling; SOAP fault `DROITS_FERMES` → `CoverageStatus.CLOSED` (not an error); `ASSURE_INCONNU` → `UNKNOWN`; SOAP timeout → circuit opens after configured failures and returns `UNAVAILABLE` gRPC status.
- [ ] **Step 3 (TDD):** CNAM `Assure` XML → FHIR R5 `Patient` + `Coverage`; `DroitsAssurance` → `CoverageEligibilityResponse`; validated with HAPI FHIR validator.
- [ ] **Step 4 (TDD):** `/translate` round-trips one sample message SOAP XML ↔ JSON ↔ FHIR JSON ↔ Protobuf with no field loss for the mapped fields.
- [ ] **Step 5:** Dockerfile, health, OTel; commit per pattern/feature.

### Task 6: `telemetry` (S4, Go) and `device-simulator` (S9, Rust)

**Files:** `services/telemetry/**` (`cmd/telemetry`, `internal/news2`, `internal/fall`, `internal/rules`, `internal/stream`, `internal/store`, `internal/kafka`), `services/device-simulator/**` (`src/scenario/*.rs`, `src/device.rs`, `src/control.rs`, `scenarios/*.yaml`).

**Interfaces:**
- Consumes: `nabd.telemetry.v1` protos, seed devices.
- Produces: gRPC on `telemetry:9090`; topics `nabd.telemetry.vitals.v1`, `nabd.telemetry.alerts.v1`; simulator control API `POST http://device-simulator:8088/scenarios/{patientId}` with body `{"scenario":"CARDIAC_EVENT"|"RESPIRATORY_DISTRESS"|"TACHYCARDIA"|"FALL"|"NORMAL"}`.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-telemetry-simulator.md`.
- [ ] **Step 2 (TDD, table-driven):** NEWS2 scorer reproduces every row of the RCP table (research 03 §B.4) for SpO2 scale 1 and 2, aggregate bands, single-parameter-3 rule; incomplete parameter set → `partial=true`, no aggregate band.
- [ ] **Step 3 (TDD):** fall automaton — free fall → impact 3.6 g → 30 s still → FALL; impact then movement within cancel window → no alert.
- [ ] **Step 4 (TDD):** debounce — one SpO2 85 % sample among normal ones → no alert; three consecutive → HYPOXEMIA alert once (hysteresis prevents repeats).
- [ ] **Step 5 (TDD):** bidi stream — client disconnect mid-stream and reconnect → server keeps running, state resumes, no duplicate alert; server sends `IncreaseSamplingRate` command when risk ≥ MEDIUM.
- [ ] **Step 6:** Rust simulator: scenario generators produce physiologically plausible series (unit-tested ranges); reconnect with exponential backoff; control API.
- [ ] **Step 7:** Dockerfiles (distroless/static for Go, scratch/distroless for Rust), health; commit per feature.

### Task 7: `care-orchestrator` (S6, Go + Temporal)

**Files:** `services/care-orchestrator/**` (`internal/workflow/emergency.go`, `internal/activities/*.go`, `internal/consumer`, `internal/clients/{coverage,portal,dashboard,ai}`).

**Interfaces:**
- Consumes: `nabd.telemetry.alerts.v1`, `nabd.care.commands.v1`, CoverageService gRPC, portal REST (emergency endpoints), dashboard GraphQL `publishInterventionSheet`, ai-copilot `POST /v1/briefings`.
- Produces: workflow `EmergencyCareWorkflow` (ID = alertId, task queue `emergency-care`), query `currentStep`, signals `acknowledge`, `falseAlarm`; events on `nabd.care.interventions.v1` with step ids matching the BPMN element ids.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-care-orchestrator.md`; author `docs/architecture/diagrams/emergency-care.bpmn` with element ids reused as step ids.
- [ ] **Step 2 (TDD, Temporal testsuite):** HIGH risk → dispatch ambulance; MEDIUM → emergency appointment; coverage CLOSED → continues, billing `A_REGULARISER`; AI activity fails → fallback briefing used; no acknowledgement within timer → escalation event; falseAlarm signal after dispatch → compensation cancels dispatch.
- [ ] **Step 3 (TDD):** duplicate `alert.raised` → second start rejected as already-started, no second dispatch.
- [ ] **Step 4:** Kafka consumer + worker binary, health, OTel interceptors; Dockerfile; commits per feature.

### Task 8: `clinical-dashboard` (S3, TypeScript)

**Files:** `services/clinical-dashboard/**` (`src/schema` (SDL loaded from contracts), `src/resolvers`, `src/loaders`, `src/datasources/{portal,telemetry,hub}`, `src/readmodel`, `src/subscriptions`, `src/auth`).

**Interfaces:**
- Consumes: SDL, portal REST, telemetry gRPC (Connect/gRPC client), hub REST/FHIR, Kafka topics (alerts, anomalies, appointments, dispatches, interventions).
- Produces: GraphQL at `http://clinical-dashboard:4000/graphql` (+ SSE subscriptions), commands on `nabd.care.commands.v1`.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-clinical-dashboard.md`.
- [ ] **Step 2 (TDD):** `patient(id)` 360° query resolves profile + vitals + alerts + coverage with exactly one call per datasource for a list of 6 patients (DataLoader batching assertion).
- [ ] **Step 3 (TDD):** filters by service/pathology/riskLevel; Relay pagination cursors stable; depth > 8 rejected.
- [ ] **Step 4 (TDD):** patient token querying another patient → `FORBIDDEN`; `publishInterventionSheet` rejected for non-`svc-orchestrator` callers.
- [ ] **Step 5 (TDD):** read-model projection from interventions events is idempotent on `ce_id`; `interventionUpdated` subscription emits on step change.
- [ ] **Step 6:** Dockerfile (node LTS alpine/distroless, non-root), health, OTel; commits per feature.

### Task 9: `ai-copilot` (S7) and `mcp-server` (S8), Python

**Files:** `services/ai-copilot/**` (`app/llm/{port,anthropic_adapter,ollama_adapter,rules_adapter}.py`, `app/briefing`, `app/assistant`, `app/anomaly`, `app/privacy/pseudonymize.py`), `services/mcp-server/**` (`app/tools/*.py`, `app/resources`, `app/prompts`, `app/auth`).

**Interfaces:**
- Consumes: Claude API (`ANTHROPIC_API_KEY`, `LLM_MODEL=claude-opus-5-5`), gateway APIs, Keycloak token exchange, `nabd.telemetry.vitals.v1`.
- Produces: `POST /v1/briefings` → `{sheet, generatedBy: "LLM"|"RULES", sources[]}`; `POST /v1/assistant/messages`; topic `nabd.ai.anomalies.v1`; MCP endpoint `http://mcp-server:8087/mcp` with tools/resources/prompts of spec §8.3 and `/.well-known/oauth-protected-resource`.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-ai-mcp.md` (read the claude-api skill's Python README before writing Anthropic code).
- [ ] **Step 2 (TDD):** pseudonymizer removes names/CNAM ids from LLM payload; LLM adapter stub raising timeout/refusal → RULES fallback within deadline; structured output validated against the briefing schema.
- [ ] **Step 3 (TDD):** anomaly detector flags an injected drift series and stays quiet on the normal series.
- [ ] **Step 4 (TDD):** MCP server lists the 9 tools; unauthenticated call → 401 with `WWW-Authenticate` pointing to resource metadata; `book_appointment` via a patient token books only for that patient; incoming token is never forwarded (token exchange mocked).
- [ ] **Step 5:** Dockerfiles (python 3.14 slim, uv, non-root), health, OTel; commits per feature.

### Task 10: `web` client (W)

**Files:** `web/**` (`src/routes/{patient,clinician,admin}`, `src/api/{rest,graphql,grpc}`, `src/auth`, `src/components/bpmn`, `src/components/vitals`, `src/i18n/fr.json`).

**Interfaces:**
- Consumes: gateway at `http://localhost:8000` — REST `/api/portal/v1`, GraphQL `/api/graphql`, gRPC-Web `/api/telemetry`, hub `/api/hub`, AI `/api/ai`, simulator control `/api/simulator` (admin), Keycloak `/auth`.

- [ ] **Step 1:** Write `docs/plans/2026-11-17-web.md` (load frontend-design skill first).
- [ ] **Step 2:** Auth (OIDC PKCE), role-based routing; patient space (profile, appointments CRUD, prescriptions, coverage, assistant chat).
- [ ] **Step 3:** Clinician space (patient list with filters, 360° view, live vitals via gRPC-Web streaming, alert feed via SSE, intervention sheets with live BPMN highlighting, acknowledge / false alarm).
- [ ] **Step 4:** Admin space (service health, simulator scenario triggers, Protocol Lab using `/translate`, raw SOAP explorer).
- [ ] **Step 5:** Vitest component tests for role guards and BPMN step highlighting; Dockerfile (nginx unprivileged); commits per feature.

### Task 11: End-to-end, load, CI (M7)

**Files:** `tests/e2e/**` (Playwright), `tests/load/**` (k6), `.github/workflows/*.yml`.

- [ ] **Step 1:** Playwright E2E: admin triggers `CARDIAC_EVENT` for Ahmed → within 10 s dr.belhadj sees intervention sheet with BPMN step highlighted → acknowledges → workflow completes → care sheet number visible.
- [ ] **Step 2:** k6: 200 simulated devices streaming for 2 min; p95 ingest-to-alert < 1 s.
- [ ] **Step 3:** GitHub Actions: path-filtered per-service lint/test/build; `buf breaking` against `main`; Spectral; image builds; actions pinned by SHA.
- [ ] **Step 4:** Commit per workflow.

### Task 12: Documentation & architecture PDF (M8)

**Files:** `docs/architecture/arc42.md` (French), `docs/adr/0001..NNNN-*.md` (MADR 4), `docs/architecture/diagrams/*` (C4 context/container/component, sequences, deployment, BPMN), `docs/build/nabd-architecture.pdf` (generated), `README.md`.

- [ ] **Step 1:** ADRs for: approach B, polyglot mapping, contract-first, Temporal vs Camunda, Kafka vs RabbitMQ, APISIX vs Envoy/Kong, FHIR canonical model, CloudEvents, Keycloak + token exchange, AI guardrails/LLM placement, MCP stateless design, database-per-service on one PostgreSQL instance.
- [ ] **Step 2:** arc42 document with C4 diagrams and quality scenarios; render to PDF (headless Chrome) with diagrams.
- [ ] **Step 3:** Optional Kubernetes manifests (kind + Helm 4).
- [ ] **Step 4:** Commit per document family.

## Execution Order

1. Task 1 → review → merge.
2. Task 2 → review → merge.
3. Wave A (parallel worktrees): Tasks 3, 4, 6.
4. Wave B (parallel worktrees): Tasks 5, 8, 9.
5. Task 7 (needs 3/4/5/8/9 running for its integration check).
6. Task 10, then Task 11, then Task 12 (documentation grows throughout; PDF finalised last).
