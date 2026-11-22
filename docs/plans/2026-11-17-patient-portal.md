# Nabd — Detailed Plan for Task 4: `patient-portal` (S2, C# / .NET 10)

> Parent roadmap: `docs/plans/2026-11-17-nabd-roadmap.md` (Task 4). Binding authority: `docs/architecture/design-spec.md`
> §5, §6.2, §6.6, §9, §10, §11. Contracts consumed: `contracts/openapi/patient-portal.v1.yaml` (**source of truth**),
> `contracts/asyncapi/nabd-events.v1.yaml` + `contracts/jsonschema/portal.*.v1.schema.json` (events),
> `contracts/seed/seed-data.yaml` (data), `contracts/fhir/mapping-portal.md` (ETag = FHIR `meta.versionId`).
> Deployment contract: `deploy/compose/compose.yaml` (block `patient-portal`). Rulings: R4 (Testing JWT key),
> R13 (no containers: integration tests written and tagged, not run).

**Goal:** the REST patient portal of Nabd — profile, practitioners and slots, appointment CRUD, prescriptions, and the
emergency resources used by the care orchestrator (emergency appointment, ambulance dispatch + cancel) — exactly
matching the OpenAPI 3.1 contract, with idempotent creation, optimistic concurrency, BOLA protection and a
transactional outbox publishing CloudEvents to Kafka.

## 1. Decisions

| Topic | Decision |
|---|---|
| Toolchain | .NET SDK 10.0.404 (`%LOCALAPPDATA%/Microsoft/dotnet10`), `global.json` pins it (`rollForward: latestPatch`). Central package management (`Directory.Packages.props`) + `packages.lock.json` per project (`RestorePackagesWithLockFile`, locked mode in CI/Docker). Microsoft.* packages 10.0.15 (runtime 10.0.15), Npgsql EF 10.0.4. |
| Layout | `src/PatientPortal.Domain` (pure: aggregates, value objects, domain events, **application core** = use cases + ports), `src/PatientPortal.Infrastructure` (EF Core 10 adapters for SQLite/PostgreSQL, outbox, Kafka publisher, seed loader, idempotency store), `src/PatientPortal.Api` (Minimal APIs, auth, problem details, contract validation, idempotency filter, health, OTel, logging), `tests/PatientPortal.Tests` (xUnit v3, WebApplicationFactory). The application layer lives in the Domain assembly to keep the brief's three-project layout (ADR-001). |
| Hexagonal ports | `IPortalUnitOfWork` (repositories + commit; translates unique/concurrency violations into `ConcurrencyConflictException`), `IPortalQueries` (read side, paginated), `IIdGenerator` (UUIDv7), `TimeProvider`, `IIdempotencyStore`, `IEventPublisher` (Kafka). Domain events are recorded on aggregates and turned into outbox rows by the DbContext inside the same `SaveChanges` transaction (*Transactional Outbox* [MS-OUTBOX]). |
| Persistence | EF Core 10, snake_case names (`EFCore.NamingConventions`). Provider switch `Database:Provider` = `Postgres` (default; migrations applied at startup) or `Sqlite` (tests / Testing environment; `EnsureCreated`). Timestamps are UTC `DateTime` (sortable on SQLite, `timestamptz` on PostgreSQL), truncated to milliseconds. Integer `version` column = concurrency token = ETag (`"N"`). |
| Double booking | Two independent guards: slot row concurrency token (`version`) **and** a partial unique index `appointments(slot_id) WHERE status = 'BOOKED'`. Both surface as `ConcurrencyConflictException` → `409 SLOT_UNAVAILABLE`. |
| Idempotency | Endpoint filter on the four creating POSTs. Key required (`400 IDEMPOTENCY_KEY_MISSING`, length 1..255), scoped by caller (`sub`) — fingerprint = SHA-256 of method, path and canonical JSON body. The filter opens one DB transaction around the handler: the business change, its outbox row and the stored response commit atomically (no window where the change exists without its idempotency record). Replay → stored status, body, `Location`, `ETag`; different body → `422 IDEMPOTENCY_KEY_REUSED`; concurrent original (PostgreSQL `pg_try_advisory_xact_lock`) → `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`. Only 2xx responses are stored (a failed attempt may be retried). Retention 24 h (janitor). |
| Concurrency (HTTP) | `ETag` on single reads, PATCH, PUT and creation; `If-Match` required on PUT/PATCH (`428` missing, `412` stale; strong comparison, `*` and lists supported). |
| Request validation | Request bodies are validated **against the contract's own component schemas** (OpenAPI 3.1 = JSON Schema 2020-12, loaded from the YAML at startup, format assertion on) with JsonSchema.Net → `400 VALIDATION_ERROR` with `errors[{field, message}]` in French. Path/query/header parameters parsed strictly (UUID `D` format, RFC 3339 date-time, enums, `limit` 1..100, cursor ≤ 512). |
| Pagination | Opaque cursor = base64url JSON `{"o":offset}` (shape of the contract example), `limit` default 20, `nextCursor` + `Link: <…>; rel="next"` (RFC 8288). |
| JSON | camelCase, enums as contract strings, nulls omitted (except `nextCursor`), timestamps `yyyy-MM-ddTHH:mm:ss[.fff]Z`. PATCH = RFC 7396 merge patch applied to the contact sub-document, then domain-validated. |
| Auth | JWT bearer; issuer `KEYCLOAK_ISSUER`, audience `KEYCLOAK_AUDIENCE`, keys from `KEYCLOAK_JWKS_URL` through a JWKS-only `ConfigurationManager` (the issuer host is not reachable from the container network) over an `HttpClient` with `Microsoft.Extensions.Http.Resilience`. Roles from `realm_access.roles`; caller = `patient_id` / `azp` (`client_id`) / `preferred_username`. Ruling R4: environment `Testing` may set `Auth:TestSigningKey` (HS256); the service refuses to start if that key is set in any other environment. |
| Authorization | Per-operation role sets = `x-required-roles` of the contract. BOLA: a `patient` caller only reaches resources whose `patientId` equals the `patient_id` claim (`403 FORBIDDEN`). `/emergency/*` for role `service` additionally requires `azp ∈ Portal:Emergency:AllowedClients` (default `svc-orchestrator`). |
| Emergency appointment | Practitioner = `practitionerId` › `specialty` › patient's attending practitioner. First FREE slot (emergency-reserved included) of the requested mode (default `TELECONSULTATION`) starting within `Portal:Emergency:SearchWindowMinutes` (60); none → a 15-minute emergency slot is created on the fly (an emergency is never refused for lack of a slot). Conflicts retry on the next candidate. |
| Ambulance dispatch | Fleet from seed (`AMB-01..03`, row-versioned). Prefer the ambulance based in the pickup governorate/city, else the lowest default ETA; none available → `409 NO_AMBULANCE_AVAILABLE`. Pickup = request address or patient address; destination = seed `defaultDestination`. Cancel is a natural idempotent state transition (`200` with the same state); `COMPLETED` → `409`. A mission simulator moves `DISPATCHED → ARRIVED → COMPLETED` on ETA so the fleet is released during demos. |
| Events | Outbox rows → `OutboxPublisher` (BackgroundService, poll + batch, ordered, retry with back-off) → Confluent.Kafka (idempotent producer, `acks=all`). CloudEvents 1.0 **binary mode**: `ce_specversion, ce_id, ce_source=/nabd/patient-portal, ce_type, ce_time, ce_subject=patientId, content-type, traceparent, correlationid`; key = `patientId`. `correlationid` = `alertId` for emergency chains, `ce_id` for a routine booking, copied from the booking for its cancellation. |
| Observability | JSON console formatter with exactly `timestamp, level, service, trace_id, span_id, correlation_id, message` (+ `category`, `exception`); OpenTelemetry traces/metrics/logs (ASP.NET Core, HttpClient, Npgsql, runtime, outbox `ActivitySource`) via OTLP from standard `OTEL_*` env vars; `OTEL_SDK_DISABLED` honoured; a missing collector never crashes the service. |
| Health | `GET /health/live` (process), `GET /health/ready` (database). Outside `/api/v1`, anonymous. |
| Contract serving | `GET /openapi/patient-portal.v1.yaml` serves the contract file itself; Scalar UI at `/docs`. |
| Container | Multi-stage Dockerfile (build context = repo root): `sdk:10.0.404-noble` → `aspnet:10.0.15-noble` + `curl` (the compose healthcheck calls `curl`; chiseled images have none — ADR-002), user `app` (non-root), workstation GC + invariant globalization for the 256 MiB limit. Written, not built (R13). |

## 2. Files

- `services/patient-portal/{PatientPortal.slnx, global.json, nuget.config, Directory.Build.props, Directory.Packages.props, Dockerfile, Dockerfile.dockerignore, README.md, .config/dotnet-tools.json}`
- `services/patient-portal/docs/adr-001-structure-hexagonale.md`, `adr-002-image-conteneur.md`, `adr-003-idempotence-transactionnelle.md`
- `src/PatientPortal.Domain/**` — `Patients/`, `Practitioners/`, `Scheduling/` (Slot, Appointment), `Prescriptions/`, `Emergency/` (Ambulance, AmbulanceDispatch, fleet policy), `Events/`, `Application/` (use cases, ports, errors)
- `src/PatientPortal.Infrastructure/**` — `Persistence/` (DbContext, configurations, migrations, unit of work, queries), `Outbox/`, `Messaging/` (Kafka), `Seed/`, `Idempotency/`
- `src/PatientPortal.Api/**` — `Program.cs`, `Endpoints/`, `Http/` (problems, ETag, cursor, parsing, merge patch, idempotency filter), `Security/`, `Contract/` (schema validation), `Observability/`
- `tests/PatientPortal.Tests/**` — `Domain/`, `Api/`, `Infrastructure/`, `Contract/`, `Integration/` (tagged)

## 3. Steps (TDD: failing test → implementation → passing test → commit)

- [x] **1. Plan** — this file. Commit `docs(patient-portal): add implementation plan`.
- [x] **2. Scaffold** — solution, CPM, lock files, empty projects, test project that runs. Commit `chore(patient-portal): scaffold solution`.
- [x] **3. Domain model** (RED/GREEN) — slot booking/release rules, appointment lifecycle (book, reschedule, cancel idempotent, completed → conflict), dispatch lifecycle, fleet selection, contact validation. Commit `feat(patient-portal): add domain model`.
- [x] **4. Persistence + seed** (RED/GREEN on SQLite) — DbContext, mappings, partial unique index, version tokens, domain events → outbox rows in the same transaction, seed loader (insert-if-absent, `dayOffset` relative to load date, medicines joined into prescription lines), PostgreSQL migration. Commit `feat(patient-portal): add persistence and seed loading`.
- [x] **5. HTTP foundations** — problem+json factory and handlers (400/401/403/404/405/500), strict parameter parsing, cursor, ETag/If-Match, merge patch, contract schema validator. Commit per concern.
- [x] **6. Auth** (RED/GREEN) — JWT (JWKS/Testing key), role policies from `x-required-roles`, BOLA guard. Commit `feat(patient-portal): add JWT authentication and authorization`.
- [x] **7. Read endpoints** — patient, practitioners, slots, appointments (list/get), prescriptions, with `Link` pagination. Commit.
- [x] **8. Booking + idempotency** (RED/GREEN, Review Focus) — free slot → 201 + `Location` + `ETag`; concurrent booking of one slot → exactly one 201 and one 409; replayed key → identical 201, one row; different body → 422; missing key → 400. Commit(s).
- [x] **9. BOLA + PATCH** (RED/GREEN, Review Focus) — patient 1 on patient 2 → 403; medecin → 200; PATCH stale `If-Match` → 412, missing → 428, merge-patch semantics. Commit.
- [x] **10. PUT / DELETE appointments** — reschedule frees the old slot in the same transaction; cancel idempotent (204), completed → 409, `appointment.cancelled`. Commit.
- [x] **11. Emergency endpoints** (RED/GREEN) — restricted to `svc-orchestrator`; emergency appointment (reserved slot / on-the-fly slot); ambulance dispatch, get, cancel (idempotent, 409 when completed / no ambulance). Commit per resource.
- [x] **12. Outbox publisher** (RED/GREEN with a fake publisher) — ordering, headers, back-off, mark published; Kafka adapter; Testcontainers Kafka test tagged `Category=Integration`. Commit.
- [x] **13. Contract conformance** — test loads the YAML and asserts every path + method is mapped with its documented success status, and no undocumented `/api/v1` route exists; responses validated against contract schemas in API tests; Schemathesis run (`uvx schemathesis`) against the app in `Testing` (SQLite, test key, no Kafka) when practical. Commit.
- [x] **14. Operability** — health checks, JSON logs, OpenTelemetry, graceful shutdown, OpenAPI file + Scalar UI, mission simulator and idempotency janitor. Commit per concern. (Emergency-slot replenisher dropped: the on-the-fly emergency slot already guarantees that an emergency is never refused.)
- [x] **15. Container + docs** — Dockerfile, `.dockerignore`, README (French), ADRs (French, MADR 4), PostgreSQL integration tests (tagged). Commit per concern.

## 4. Verification

- `dotnet test services/patient-portal/PatientPortal.slnx --filter "Category!=Integration"` → all green (integration tests are
  also self-skipping unless `NABD_RUN_INTEGRATION=1`).
- Review Focus tests: `BookingConcurrencyTests`, `IdempotencyTests`, `PatientAccessTests`.
- Schemathesis against `ASPNETCORE_ENVIRONMENT=Testing` instance → no failure on documented status codes (result in the report).
- Deferred to the container phase: PostgreSQL concurrency/idempotency tests, Kafka publishing test, image build, compose healthcheck.
