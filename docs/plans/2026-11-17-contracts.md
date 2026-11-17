# Nabd — Detailed Plan for Task 1: Contracts (M1)

> Parent roadmap: `docs/plans/2026-11-17-nabd-roadmap.md` (Task 1). Binding authority: `docs/architecture/design-spec.md` §4–7.
> Domain facts: `docs/research/03-healthcare-domain.md`. Standards: `docs/research/04-architecture-references.md`.

**Goal:** produce every contract under `contracts/` so that all later services are generated from them
(contract-first). The contracts are first-class deliverables (WSDL, OpenAPI, GraphQL SDL, `.proto`), so each one is
documented in French, carries examples and is machine-validated.

## 1. Cross-cutting conventions (decided once, applied everywhere)

| Topic | Decision |
|---|---|
| Languages | Identifiers in English, **except the CNAM/SOAP domain** (French element and operation names). All human-readable documentation inside contracts is French. |
| Money (CNAM) | Integer **millimes** (TND × 1000) in every contract: XSD `Millimes` (`xs:long`), proto `int64 *_millimes`, JSON/GraphQL `*Millimes` integers. |
| Identifiers | UUIDv7-shaped fixed seeds. Patients `0190a000-0000-7000-8000-00000000000N`; practitioners/staff `…-8001-…`; slots `…-8002-…`; appointments `…-8003-…`; prescriptions `…-8004-…`. Devices `NBD-DEV-000N`, ambulances `AMB-0N`, CNAM `identifiantUnique` `198765430N` (10 chars, *hypothèse*), APCI decisions `APCI-AAAA-000N`, example alerts/interventions `…-8005-…`, care sheets `BS-YYYY-NNNNNN` (*hypothèse*), provider codes `CNV-…` (*hypothèse*), medicines `PCTF0000NN` (**fictitious** CODE_PCT). |
| Enumerations shared across protocols | One vocabulary: `AlertType`, `RiskLevel` (NEWS2 bands), `VitalType`, `CoverageStatus` (`COVERED/CLOSED/UNKNOWN`), `BillingStatus` (`ACCEPTED/REJECTED/TO_REGULARIZE` = « à régulariser »), `InterventionStep`. Protobuf values carry the Buf-mandated enum prefix (`ALERT_TYPE_FALL`); JSON and GraphQL use the bare value (`FALL`). A script checks parity. |
| Orchestrator step ids | Canonical list defined **once** in `contracts/jsonschema/common.schema.json#/definitions/InterventionStep`: `TRIGGERED, PATIENT_CONTEXT, COVERAGE_CHECK, ROUTING_DECISION, AMBULANCE_DISPATCH, EMERGENCY_APPOINTMENT, AI_BRIEFING, SHEET_PUBLISHED, AWAITING_ACK, ESCALATED, CARE_SHEET_ISSUED, COMPENSATING, COMPLETED, FALSE_ALARM`. The GraphQL enum mirrors it (checked by script); they are also the future BPMN element ids. |
| Intervention identity | `interventionId` equals `alertId` in v1 (Temporal workflow id = `alertId`, spec §7); both fields stay in the contracts. |
| Closed CNAM rights | `verifierDroitsCNAM` answers `droitsOuverts=false` (a normal response, not a fault). `emettreFeuilleDeSoins` raises `DROITS_FERMES` unless `urgence=true`, in which case the sheet is accepted with status `A_REGULARISER` (spec §7 ethical rule). Unknown insured → fault `ASSURE_INCONNU` → hub maps to `COVERAGE_STATUS_UNKNOWN`. |
| Unverified CNAM facts | Marked « hypothèse » in the contract documentation (identifier format, care-sheet number, provider code format, vignette, CODE_PCT). |

## 2. Tooling (this Windows machine has no Docker daemon, `buf`, `xmllint` or `protoc`)

All validators are reproducible from `contracts/package.json` (dev dependencies, lock file committed, `node_modules`
ignored) plus one single-file Java program. `contracts/scripts/README.md` documents each command for CI.

| Brief verification | Replacement used here |
|---|---|
| `xmllint --noout --schema` | `java contracts/scripts/ValidateXsd.java` (`javax.xml.validation`; also checks WSDL well-formedness and that every WSDL message part resolves to an XSD element) |
| `docker run bufbuild/buf` | `npx buf lint` / `npx buf build` (npm-distributed `@bufbuild/buf`, pinned) |
| Spectral | `npx spectral lint … --ruleset contracts/openapi/.spectral.yaml` + `scripts/check-openapi-conventions.mjs` |
| graphql-inspector-style check | `scripts/validate-graphql.mjs` (`graphql` `buildSchema` + Relay connection shape assertions) |
| AsyncAPI | `npx asyncapi validate` |
| ajv | `scripts/validate-events.mjs` (fixtures and AsyncAPI inline examples against the JSON Schemas) |
| — (added) | `scripts/validate-seed.mjs` (seed integrity), `scripts/check-consistency.mjs` (enum parity, seed ids used in examples) |

## 3. Steps

### Step 1 — Plan and tooling
- [ ] This document. Commit `docs(plans): add detailed contracts plan`.
- [ ] `contracts/package.json`, `package-lock.json`, `scripts/README.md`. Commit `chore(contracts): add validation tooling`.

### Step 2 — SOAP: `contracts/wsdl/cnam.xsd`, `cnam.wsdl`, `examples/`
- [ ] XSD, target namespace `http://nabd.tn/cnam/v1`, `elementFormDefault="qualified"`, French names, `xs:documentation` on every type.
  - Simple types: `IdentifiantUnique`, `CodeConventionnel`, `Millimes`, `TauxPourcent`, `Qualite`, `Rang`, `Filiere`, `CaisseAffiliation`, `CouleurCarte`, `TypePrestation`, `LettreCle`, `CategorieMedicament`, `CodeAPCI` (1..24), `CodeCIM10`, `CodePCT`, `NumeroBS`, `StatutDecisionAPCI`, `ModePaiement`, `StatutFeuilleDeSoins`, `MotifFermeture`, `CodeErreur` (9 values of spec §6.1).
  - Complex types: `CarteSoins`, `PlafondAnnuel`, `DecisionAPCI`, `DroitsAssurance`, `Beneficiaire`, `ActeMedical`, `LigneMedicament`, `FeuilleDeSoins`, `Decompte`, `FeuilleDeSoinsCertifiee` (attribute `Id` + lax `ds:Signature` slot for the enveloped XMLDSig), `HistoriqueMedical`, `Prestation`, `Garantie`, `ComparaisonPrisesEnCharge`, `DossierPatient`, `Certification`, `CnamFault`.
  - Wrapper elements (document/literal **wrapped**): `verifierDroitsCNAM` / `…Response`, `emettreFeuilleDeSoins`, `consulterHistorique`, `comparerPrisesEnCharge`, `consulterDossierPatient`, plus `cnamFault`.
- [ ] WSDL 1.1: one `portType` `CnamPortType` (5 operations, each with fault `CnamFault`), SOAP 1.1 and SOAP 1.2 bindings (`style="document"`, `use="literal"`), service `CnamService`, endpoint `http://cnam-soap:8081/ws`. WS-Security requirements documented in `wsdl:documentation`.
- [ ] Examples: request/response payloads for the operations, a fault, and one full SOAP envelope with a WS-Security header.
- [ ] Verify: `java contracts/scripts/ValidateXsd.java contracts/wsdl/cnam.xsd contracts/wsdl/cnam.wsdl contracts/wsdl/examples` → all valid.
- [ ] Commit `feat(contracts): add CNAM WSDL and XSD`.

### Step 3 — REST: `contracts/openapi/patient-portal.v1.yaml`, `.spectral.yaml`
- [ ] OpenAPI 3.1, base `/api/v1`, all paths of spec §6.2. Conventions: RFC 9457 problems, `Idempotency-Key` on creating POSTs, `ETag`/`If-Match` on PUT/PATCH (428/412), cursor pagination + `Link`, bearer JWT, `x-required-roles`, examples built from the seed.
- [ ] Spectral ruleset = `spectral:oas` + custom rules (idempotency header, problem+json only, operation descriptions, examples).
- [ ] Verify: Spectral → 0 errors, 0 warnings; `check-openapi-conventions.mjs` passes.
- [ ] Commit `feat(contracts): add patient portal OpenAPI`.

### Step 4 — Protobuf: `contracts/proto/`
- [ ] `buf.yaml` (v2, lint `STANDARD`, breaking `FILE`, dep `buf.build/bufbuild/protovalidate`), `buf.lock`, `buf.gen.yaml` (reference only).
- [ ] `nabd/telemetry/v1/telemetry.proto`: `DeviceGateway.Connect` (bidi), `MonitoringService.{WatchVitals,GetVitalsWindow}`, `AlertService.{SubscribeAlerts,AcknowledgeAlert,ListAlerts}`; server→device `DeviceCommand` with `IncreaseSamplingRate`. Spec-dictated names that break Buf naming rules get targeted `buf:lint:ignore` comments.
- [ ] `nabd/coverage/v1/coverage.proto`: `CoverageService` (5 RPCs), enums `CoverageStatus`, `BillingStatus`, SOAP-fault → gRPC status mapping documented.
- [ ] `nabd/events/v1/vitals_event.proto`: `VitalsBatchEvent` (payload of `nabd.telemetry.vitals.v1`).
- [ ] Verify: `npx buf lint` and `npx buf build` pass. Commit `feat(contracts): add protobuf contracts`.

### Step 5 — GraphQL: `contracts/graphql/clinical-dashboard.graphql`
- [ ] SDL for spec §6.3 (queries, mutations, subscriptions), Relay connection for `patients`, `@auth` directive, error-code enum, French descriptions.
- [ ] Verify: `node contracts/scripts/validate-graphql.mjs`. Commit `feat(contracts): add clinical dashboard GraphQL SDL`.

### Step 6 — Events: `contracts/asyncapi/nabd-events.v1.yaml`, `contracts/jsonschema/`
- [ ] `common.schema.json` + one schema per JSON event type (11), JSON Schema draft-07 (widest validator support in the 7 languages and in the AsyncAPI parser); fixtures in `jsonschema/examples/`.
- [ ] AsyncAPI 3.0: 7 topics + DLQ pattern, CloudEvents binary headers (`ce_*`, `traceparent`, `correlationid`), Kafka key = `patientId`, producers and consumers as operations, inline examples.
- [ ] Verify: `npx asyncapi validate`, `node contracts/scripts/validate-events.mjs`. Commit `feat(contracts): add AsyncAPI and event schemas`.

### Step 7 — Seed and FHIR mappings
- [ ] `contracts/seed/seed-data.yaml`: 6 patients, 5 practitioners/staff, Keycloak usernames/roles (no passwords), service accounts, devices, slots, appointments, prescriptions, ambulances, CNAM insured + APCI decisions + history, reference tables (rates, ceilings, key letters, 24 APCI, medicines), NEWS2 table, demo scenarios. Verify with `validate-seed.mjs`. Commit `feat(contracts): add shared seed dataset`.
- [ ] `contracts/fhir/mapping-{cnam,portal,telemetry}.md`. Commit `docs(contracts): add FHIR mappings`.
- [ ] `contracts/README.md` (index, conventions, how to validate). Commit `docs(contracts): add contracts index`.

### Step 8 — Self-review
- [ ] Run `npm run validate` (everything), check completeness against spec §4–7, naming parity and seed ids, then write the task report.
