# Nabd — Detailed Plan for Task 5: `integration-hub` (S5, Kotlin + Apache Camel + HAPI FHIR R5)

> Parent roadmap: `docs/plans/2026-11-17-nabd-roadmap.md` (Task 5). Binding authority: `docs/architecture/design-spec.md`
> §2, §6.1, §6.5, §7 (steps 2–3 and 8), §10. Contracts consumed: `contracts/wsdl/cnam.{xsd,wsdl}` (+ examples),
> `contracts/proto/nabd/coverage/v1/coverage.proto`, `contracts/openapi/integration-hub.v1.yaml`,
> `contracts/fhir/mapping-cnam.md`, `contracts/fhir/mapping-portal.md`, `contracts/seed/seed-data.yaml`.
> Framework decision: `services/integration-hub/docs/adr-001-framework.md`.

**Goal:** the protocol-mediation service of the platform — an anti-corruption layer around the legacy CNAM SOAP
system, with HL7 FHIR R5 as canonical data model, a modern gRPC API for the orchestrator, a REST/FHIR façade for the
portal / dashboard / MCP server, and a translation lab that shows one message in every protocol. The Enterprise
Integration Patterns must be explicit: each one is a named Camel route or a named step.

## 1. Framework (step 1)

Apache Camel supports Spring Boot 4.1 since 4.22 (official upgrade guide) → **Kotlin 2.3.21 / JDK 25 / Spring Boot
4.1.3 / Camel 4.22.2 LTS**; no Quarkus fallback. Sources and pinned versions: ADR-001.

## 2. Architecture

Hexagonal, one Gradle module (`tn.nabd.hub`):

| Layer | Package | Content |
|---|---|---|
| Domain (pure Kotlin) | `domain` | Business messages of the five operations (request + response), English vocabulary carrying the CNAM codes, error taxonomy, `IntegrationPattern`, `CnamOperation`, `MessageType` |
| Application | `application` | `CoverageMediator` (use cases + rule « une urgence n'est jamais refusée », ruling R11), `CnamIdentityEnricher`, ports `CnamGateway`, `PatientDirectory`, `CnamHealth` |
| Canonical model | `fhir` | `CanonicalFhirCodec` (business message ↔ FHIR R5 resource, one mapper per operation), `CanonicalFhirValidator` (HAPI instance validator, offline) |
| Mediation | `routes` | Camel routes, one builder per pattern (ids below) |
| Inbound adapters | `adapters.inbound.grpc`, `adapters.inbound.rest` | `CoverageService` gRPC (:9082), REST/FHIR + `/translate` + health (:8082), JWT validation |
| Outbound adapters | `adapters.outbound.soap`, `adapters.outbound.seed` | SOAP 1.1 client (JAXB from `cnam.xsd`, WS-Security, XMLDSig check, Resilience4j), seed-data patient directory |
| Translation lab | `translate` | Readers/writers of the five representations, `TranslationLab` |

**Translator topology (Canonical Data Model):** every protocol translates only to and from the business message,
whose interchange form between routes is the canonical FHIR R5 resource: Protobuf ↔ message ↔ FHIR ↔ message ↔ JAXB.
Adding a protocol costs one translator pair, not one per existing protocol.

**Patterns and where they live**

| Pattern | Camel route id / step id | Code |
|---|---|---|
| Anti-Corruption Layer | `anti-corruption-layer.cnam-soap` | `AntiCorruptionLayerRoute`, `CnamJaxbTranslator` (only place that knows the French CNAM vocabulary) |
| Message Translator | steps `message-translator.canonical-to-cnam-soap`, `message-translator.cnam-soap-to-canonical`; route `message-translator.canonical-to-all-representations` | `CnamSoapMessageTranslator`, `CoverageProtoTranslator`, `MessageRepresentations` |
| Canonical Data Model | steps `canonical-data-model.validate`, `canonical-data-model.pivot` | `CanonicalFhirCodec`, `fhir/*FhirMapper` |
| Content Enricher | `content-enricher.cnam-identity` (+ `content-enricher.patient-directory-lookup`), Camel `enrich()` | `ContentEnricherRoute`, `CnamIdentityEnricher` |
| Circuit Breaker | `circuit-breaker.cnam-soap` | `CircuitBreakerRoute`, `CnamCircuitBreaker` (Resilience4j: circuit + retry of idempotent reads + explicit timeouts) |
| Normalizer | `normalizer.to-canonical-fhir` (+ one `normalizer.<format>` route per source format) | `NormalizerRoute` |
| Content-Based Router | step `content-based-router.source-content-type` (Camel `choice()`) | `NormalizerRoute` |
| Dead Letter Channel | `dead-letter-channel.cnam-replies` (`seda:`) | `DeadLetterChannelRoute`, `DeadLetterStore` — in-memory: no Kafka path is in scope for the hub (ADR-003) |

## 3. Steps (TDD: failing test first, then the implementation)

- [x] **Step 1** — this plan, ADR-001 (framework), Gradle build with contract-first generation (JAXB via `xjc`,
      Protobuf/gRPC via `protobuf-gradle-plugin`), dependency lock file.
- [x] **Step 2** — coverage through the anti-corruption layer, SOAP stub = OkHttp MockWebServer replaying
      `contracts/wsdl/examples/*`: `CheckCoverage` → `COVERED` with rate and remaining ceiling; fault `DROITS_FERMES`
      → `CLOSED` (not an error); `CARTE_EXPIREE` → `CLOSED` + `CARD_EXPIRED`; `ASSURE_INCONNU` → `UNKNOWN`; SOAP
      timeout → `DEADLINE_EXCEEDED`, the circuit opens after the configured failures and the hub answers
      `UNAVAILABLE` without calling the CNAM. Other RPCs follow the error table of `coverage.proto`.
- [x] **Step 3** — canonical model: `DroitsAssurance` → `CoverageEligibilityResponse` (+ contained `Coverage`),
      `DossierPatient` → `Patient` + clinical resources, `FeuilleDeSoinsCertifiee` → `ClaimResponse`, history →
      `Bundle` of `ExplanationOfBenefit`; validated with the HAPI FHIR validator (R5 core package, offline).
      FHIR `Money` in decimal TND (ruling R8), integer millimes everywhere else.
- [x] **Step 4** — `/translate`: one message SOAP XML ↔ XML ↔ JSON ↔ FHIR JSON ↔ Protobuf (+ ProtoJSON), no field
      loss for the mapped fields, ordered list of the applied patterns.
- [x] **Step 5** — REST/FHIR façade per the OpenAPI contract (OperationOutcome / problem+json), JWT validation,
      health probes, JSON logs, OpenTelemetry agent, Dockerfile, README, container-phase test tagged `integration`.

## 4. Decisions worth defending

1. **Business outcomes of `CheckCoverage` are never errors** (R11): decided in `CoverageRules`, shared by the gRPC
   API, the REST `$check` operation and the lab (a `cnamFault` given as source becomes a status).
2. **The breaker counts only technical failures**: a SOAP business fault is a valid CNAM answer.
3. **Only idempotent reads are retried**; `emettreFeuilleDeSoins` is never retried by the hub (the orchestrator
   retries with the same idempotency key, which the CNAM deduplicates on `referenceEmetteur`).
4. **The signed care sheet is carried verbatim** (`signed_document`, `Provenance.signature`): the hub cannot
   re-create the CNAM signature, so the XML representation of a certified sheet is the original document.
5. **No Spring Security, no Spring gRPC starter**: one `TokenVerifier` port (Nimbus) shared by the HTTP filter and
   the gRPC interceptor; the service owns its Netty gRPC server (ADR-001).

## 5. Verification

`./gradlew test` (JDK 25) — unit and in-process tests only, no container. `./gradlew test -Pintegration` adds
`CnamSoapContainerPhaseTest` against the real `cnam-soap` of the compose stack (container phase).
