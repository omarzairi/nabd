# 04 — Architecture References (Verified Bibliography)

Curated reference list for the SOC polyglot-microservices project (SOAP, REST, GraphQL, gRPC, Kafka events, saga orchestrator, API gateway, protocol-mediation service with a canonical model, MCP server, AI features). Cite entries in the architecture document and ADRs by their key, e.g. `[EIP-CDM]`, `[MS-SAGA]`, `[RFC9457]`.

**Verification status (2026-11-17).** Every URL below was fetched live on 2026-11-17. We confirmed that each one resolved (HTTP 200, after redirects) and checked its title, version and date against the page. Two exceptions:

- **†** = Medium-hosted Netflix TechBlog posts. Cloudflare blocks automated fetches, so we confirmed the exact URL and title through a search-engine index rather than a direct fetch. Open them once in a browser before submission.
- **‡** = Uber Engineering blog. The pages returned HTTP 200 with the expected title on the first check, then HTTP 406 (rate limiting) on later checks.

Living web pages (microservices.io, Azure Architecture Center, AIPs, docs sites) have no fixed edition. Cite them as "accessed 2026-11-17".

Entry format: **[KEY]** Author / organisation. *Title*. Venue, year / version. URL. Followed by what the reference justifies in our design.

---

## 1. Architecture & integration patterns

### 1.1 Microservices pattern language — Chris Richardson (microservices.io)

- **[MS-LANG]** Richardson, C. *A pattern language for microservices*. microservices.io (living). <https://microservices.io/patterns/index.html>
  Gives the umbrella catalogue that our pattern choices are taken from. Cite it once, in the architecture overview, to frame the rest of the `MS-*` entries.
- **[MS-ARCH]** Richardson, C. *Pattern: Microservice Architecture*. microservices.io. <https://microservices.io/patterns/microservices.html>
  Justifies splitting the system into independently deployable services, each owning one business capability. This is the baseline decision for the polyglot service set.
- **[MS-BOOK]** Richardson, C. *Microservices Patterns*. Manning, 2018. <https://microservices.io/book>
  The book behind the pattern site. It gives fuller treatment of sagas, outbox, CQRS and API composition when an ADR needs more depth than a pattern page.
- **[MS-APIGW]** Richardson, C. *Pattern: API Gateway / Backends for Frontends*. microservices.io. <https://microservices.io/patterns/apigateway.html>
  Justifies a single entry point that routes, composes and translates protocols for clients. The page also covers authentication at the edge.
- **[MS-BFF]** Richardson, C. *Pattern: API Gateway / Backends for Frontends*, section "Variation: Backends for frontends". Same page. <https://microservices.io/patterns/apigateway.html>
  Justifies giving each client type (web, mobile, AI agent) its own gateway or edge API instead of one general-purpose API.
- **[MS-APICOMP]** Richardson, C. *Pattern: API Composition*. <https://microservices.io/patterns/data/api-composition.html>
  Justifies queries that the gateway or GraphQL layer composes across several services' APIs, so there are no cross-service joins.
- **[MS-DBPS]** Richardson, C. *Pattern: Database per service*. <https://microservices.io/patterns/data/database-per-service.html>
  Justifies private persistence per service, which also allows heterogeneous storage. This decision is why we need sagas and events.
- **[MS-SAGA]** Richardson, C. *Pattern: Saga*. <https://microservices.io/patterns/data/saga.html>
  Defines a saga as a sequence of local transactions undone by compensating transactions. It also contrasts **choreography** (events trigger the next step) with **orchestration** (an orchestrator tells participants what to do). This is the primary citation for our orchestrator decision.
- **[MS-OUTBOX]** Richardson, C. *Pattern: Transactional outbox*. <https://microservices.io/patterns/data/transactional-outbox.html>
  Justifies writing domain events to an outbox table in the same local transaction as the state change. This avoids dual-write inconsistency between the database and Kafka.
- **[MS-TLT]** Richardson, C. *Pattern: Transaction log tailing*. <https://microservices.io/patterns/data/transaction-log-tailing.html>
  One way to relay the outbox: change data capture (CDC) from the database log, e.g. Debezium.
- **[MS-POLL]** Richardson, C. *Pattern: Polling publisher*. <https://microservices.io/patterns/data/polling-publisher.html>
  The simpler outbox-relay alternative. Cite it if we poll the outbox table instead of using CDC.
- **[MS-IDEMP]** Richardson, C. *Pattern: Idempotent Consumer*. <https://microservices.io/patterns/communication-style/idempotent-consumer.html>
  Justifies de-duplicating by message ID in every Kafka consumer, because outbox and at-least-once delivery can redeliver messages.
- **[MS-MSG]** Richardson, C. *Pattern: Messaging*. <https://microservices.io/patterns/communication-style/messaging.html>
  Justifies asynchronous broker-based inter-service communication (Kafka) alongside synchronous RPC.
- **[MS-DOMEVT]** Richardson, C. *Pattern: Domain event*. <https://microservices.io/patterns/data/domain-event.html>
  Justifies publishing domain events whenever an aggregate changes state. These events are the payloads on our Kafka topics.
- **[MS-CQRS]** Richardson, C. *Pattern: Command Query Responsibility Segregation (CQRS)*. <https://microservices.io/patterns/data/cqrs.html>
  Justifies read-optimised views, such as reporting or GraphQL read models, that are fed by events from other services.
- **[MS-ES]** Richardson, C. *Pattern: Event sourcing*. <https://microservices.io/patterns/data/event-sourcing.html>
  Reference for the alternative we considered against outbox. Cite it in the ADR's "considered options".
- **[MS-CB]** Richardson, C. *Pattern: Circuit Breaker*. <https://microservices.io/patterns/reliability/circuit-breaker.html>
  Justifies failing fast on calls to an unhealthy downstream service, at the gateway, in the orchestrator and in the mediation service.
- **[MS-SREG]** Richardson, C. *Pattern: Service registry*. <https://microservices.io/patterns/service-registry.html>
  Justifies a registry of service instances, e.g. Consul, Eureka or Kubernetes DNS.
- **[MS-CSD]** Richardson, C. *Pattern: Client-side service discovery*. <https://microservices.io/patterns/client-side-discovery.html>
  Use when the caller resolves instances itself, e.g. gRPC client-side load balancing.
- **[MS-SSD]** Richardson, C. *Pattern: Server-side service discovery*. <https://microservices.io/patterns/server-side-discovery.html>
  Use when a router or load balancer resolves instances, e.g. the gateway or a Kubernetes Service.
- **[MS-HEALTH]** Richardson, C. *Pattern: Health Check API*. <https://microservices.io/patterns/observability/health-check-api.html>
  Justifies the liveness and readiness endpoints on every service. See also `[GRPC-HEALTH]`.
- **[MS-TRACE]** Richardson, C. *Pattern: Distributed tracing*. <https://microservices.io/patterns/observability/distributed-tracing.html>
  Justifies propagating a trace ID through the gateway, RPC and Kafka hops. The standards are `[W3C-TRACE]` and `[OTEL-SPEC]`.
- **[MS-LOGAGG]** Richardson, C. *Pattern: Log aggregation*. <https://microservices.io/patterns/observability/application-logging.html>
  Justifies centralised, correlated logs.
- **[MS-METRICS]** Richardson, C. *Pattern: Application metrics*. <https://microservices.io/patterns/observability/application-metrics.html>
  Justifies per-service metrics collection, which feeds `[SRE-MON]`.
- **[MS-CDCT]** Richardson, C. *Pattern: Service Integration Contract Test*. <https://microservices.io/patterns/testing/service-integration-contract-test.html>
  Richardson's name for consumer-driven contract testing: a test suite written by the consuming service's developers that verifies the provider meets their expectations. It justifies Pact or Spring Cloud Contract tests between services. microservices.io has no page at `.../consumer-driven-contract-test.html` (it returns 404).
- **[MS-COMPTEST]** Richardson, C. *Pattern: Service Component Test*. <https://microservices.io/patterns/testing/service-component-test.html>
  Justifies testing each service in isolation with test doubles for its dependencies (Testcontainers-backed).
- **[MS-ACL]** Richardson, C. *Pattern: Anti-corruption layer*. <https://microservices.io/patterns/refactoring/anti-corruption-layer.html>
  Justifies a translation layer between our domain model and legacy or external (SOAP) models. This is the conceptual role of the protocol-mediation service.
- **[MS-STRANGLER]** Richardson, C. *Pattern: Strangler application*. <https://microservices.io/patterns/refactoring/strangler-application.html>
  Justifies incrementally replacing or wrapping a legacy SOAP system behind the gateway.
- **[MS-TOKEN]** Richardson, C. *Pattern: Access token*. <https://microservices.io/patterns/security/access-token.html>
  Justifies having the gateway authenticate the caller and pass a token, e.g. a JWT, that downstream services verify.

### 1.2 Enterprise Integration Patterns — Hohpe & Woolf

- **[EIP-BOOK]** Hohpe, G.; Woolf, B. *Enterprise Integration Patterns: Designing, Building, and Deploying Messaging Solutions*. Addison-Wesley, 2003 (published 10 Oct 2003), ISBN 9780321200686. <https://www.informit.com/store/enterprise-integration-patterns-designing-building-9780321200686> · companion site <https://www.enterpriseintegrationpatterns.com/books1.html>
  The canonical vocabulary for our messaging and mediation design. The site hosts all 65 patterns from the book.
- **[EIP-CDM]** Hohpe & Woolf. *Canonical Data Model*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/CanonicalDataModel.html>
  The core justification for the mediation service's canonical model. Each format (XML/SOAP, JSON, Protobuf) needs only one translator to and from the canonical model, instead of N×(N−1) point-to-point translators.
- **[EIP-MT]** Hohpe & Woolf. *Message Translator*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/MessageTranslator.html>
  Justifies the individual format converters, e.g. SOAP envelope to canonical and canonical to Protobuf.
- **[EIP-NORM]** Hohpe & Woolf. *Normalizer*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/Normalizer.html>
  Justifies a router that detects the inbound format (content type or envelope) and dispatches to the right translator, so every message leaves in canonical form.
- **[EIP-CBR]** Hohpe & Woolf. *Content-Based Router*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/ContentBasedRouter.html>
  Justifies routing on message content or headers, both in the mediation service and in gateway routing rules.
- **[EIP-CE]** Hohpe & Woolf. *Content Enricher*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/DataEnricher.html>
  Justifies enriching a message with data from another source during translation or orchestration, e.g. looking up customer data.
- **[EIP-DLC]** Hohpe & Woolf. *Dead Letter Channel*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html>
  Justifies dead-letter topics for Kafka messages that cannot be processed after retries.
- **[EIP-MGW]** Hohpe & Woolf. *Messaging Gateway*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/MessagingGateway.html>
  Justifies wrapping Kafka producer and consumer APIs behind domain-specific interfaces, i.e. the hexagonal outbound port.
- **[EIP-CA]** Hohpe & Woolf. *Channel Adapter*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/ChannelAdapter.html>
  Justifies adapters that connect non-messaging endpoints (SOAP/REST services) to the Kafka bus.
- **[EIP-CID]** Hohpe & Woolf. *Correlation Identifier*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/CorrelationIdentifier.html>
  Justifies carrying a correlation or saga ID on every request, reply and event so the orchestrator can match replies to saga instances.
- **[EIP-PM]** Hohpe & Woolf. *Process Manager*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/ProcessManager.html>
  The EIP name for a central component that maintains process state and decides the next step. This is the pattern our saga orchestrator implements.
- **[EIP-IR]** Hohpe & Woolf. *Idempotent Receiver*. <https://www.enterpriseintegrationpatterns.com/patterns/messaging/IdempotentReceiver.html>
  The EIP counterpart of `[MS-IDEMP]`. Use it to justify de-duplication in consumers.

### 1.3 Domain-Driven Design and Hexagonal Architecture

- **[DDD-EVANS]** Evans, E. *Domain-Driven Design: Tackling Complexity in the Heart of Software*. Addison-Wesley, 2003 (published 20 Aug 2003), ISBN 9780321125217. <https://www.informit.com/store/domain-driven-design-tackling-complexity-in-the-heart-9780321125217>
  The primary source for Bounded Context, Context Map and Anti-Corruption Layer. It justifies our service boundaries and the mediation service's ACL role.
- **[DDD-REF]** Evans, E. *DDD Reference: Definitions and Pattern Summaries*. Domain Language, Inc. <https://www.domainlanguage.com/ddd/reference/>
  A free summary of every pattern definition in Evans's book. It is a convenient citable source for exact definitions such as "Anti-Corruption Layer" and "Bounded Context".
- **[FOWLER-BC]** Fowler, M. *Bounded Context*. martinfowler.com bliki, 15 Jan 2014. <https://martinfowler.com/bliki/BoundedContext.html>
  A short, widely cited explanation of bounded contexts. It justifies one model per service and explicit translation between models.
- **[AZ-ACL]** Microsoft. *Anti-Corruption Layer pattern*. Azure Architecture Center (living). <https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer>
  A vendor-neutral description of the ACL as a façade or adapter between subsystems with different semantics. It supports making the mediation service a separately deployable ACL.
- **[HEX-COCKBURN]** Cockburn, A. *The Hexagonal (Ports & Adapters) Architecture*. HaT Technical Report 2005.02, dated 2005-09-04. <https://alistair.cockburn.us/hexagonal-architecture>
  The original article. It justifies the internal structure of every service: a domain core behind ports, with SOAP, REST, GraphQL, gRPC and Kafka as interchangeable adapters.
- **[NFLX-HEX]** † Netflix Technology Blog. *Ready for changes with Hexagonal Architecture*. <https://netflixtechblog.com/ready-for-changes-with-hexagonal-architecture-b315ec967749>
  An industrial precedent for ports and adapters, used to swap data sources and protocols without touching business logic.

### 1.4 Microsoft Azure Architecture Center — cloud design patterns

All entries: Microsoft, *Azure Architecture Center* (living documentation), accessed 2026-11-17.

- **[AZ-GWROUTE]** *Gateway Routing pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-routing>
  Justifies the gateway routing requests to multiple backends behind one endpoint.
- **[AZ-GWAGG]** *Gateway Aggregation pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-aggregation>
  Justifies the gateway fanning out to several services and aggregating the responses, which cuts client round trips.
- **[AZ-GWOFF]** *Gateway Offloading pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/gateway-offloading>
  Justifies moving cross-cutting concerns (TLS termination, authentication, rate limiting, CORS) into the gateway.
- **[AZ-BFF]** *Backends for Frontends pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/backends-for-frontends>
  A second authoritative source for BFF, alongside `[NEWMAN-BFF]` and `[MS-BFF]`.
- **[AZ-STRANGLER]** *Strangler Fig pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig>
  Justifies incremental migration from, or wrapping of, the legacy SOAP service.
- **[AZ-SAGA]** *Saga design pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/saga>
  An independent description of saga choreography versus orchestration, compensating transactions and saga data anomalies. It complements `[MS-SAGA]`.
- **[AZ-COMP]** *Compensating Transaction pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction>
  Justifies designing an explicit, idempotent compensation step for each saga step.
- **[AZ-RETRY]** *Retry pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/retry>
  Justifies retries with backoff and jitter for transient faults, but only for idempotent operations (see `[IDEMP-KEY]`).
- **[AZ-BULKHEAD]** *Bulkhead pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/bulkhead>
  Justifies isolating resource pools, e.g. a separate thread pool or connection pool per downstream service, so one failure cannot exhaust everything.
- **[AZ-CB]** *Circuit Breaker pattern*. <https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker>
  A second source for circuit breakers, covering the states (closed, open, half-open) and tuning guidance.

### 1.5 Foundational articles and books

- **[FOWLER-MS]** Lewis, J.; Fowler, M. *Microservices*. martinfowler.com, 25 Mar 2014. <https://martinfowler.com/articles/microservices.html>
  The defining article: componentisation via services, decentralised data management, smart endpoints and dumb pipes. It justifies the overall architectural style and the polyglot approach.
- **[FOWLER-CB]** Fowler, M. *Circuit Breaker*. martinfowler.com bliki, 6 Mar 2014. <https://martinfowler.com/bliki/CircuitBreaker.html>
  The classic explanation of circuit-breaker mechanics.
- **[FOWLER-EDA]** Fowler, M. *What do you mean by "Event-Driven"?* martinfowler.com, 7 Feb 2017. <https://martinfowler.com/articles/201701-event-driven.html>
  Distinguishes event notification, event-carried state transfer, event sourcing and CQRS. Use it to state precisely which kind of events our Kafka topics carry.
- **[FOWLER-CQRS]** Fowler, M. *CQRS*. martinfowler.com bliki, 14 Jul 2011. <https://martinfowler.com/bliki/CQRS.html>
  A cautionary framing of CQRS. Cite it to justify applying CQRS only where read and write models really diverge.
- **[FOWLER-STRANGLER]** Fowler, M. *Strangler Fig*. martinfowler.com bliki, revised 22 Aug 2024. <https://martinfowler.com/bliki/StranglerFigApplication.html>
  The original metaphor for incremental legacy replacement.
- **[NEWMAN-BFF]** Newman, S. *Pattern: Backends For Frontends*. samnewman.io, 18 Nov 2015. <https://samnewman.io/patterns/architectural/bff/>
  The original BFF write-up: single-purpose edge services per user experience. It justifies a dedicated BFF, e.g. for the web UI versus the AI/MCP clients.
- **[NEWMAN-BM2]** Newman, S. *Building Microservices: Designing Fine-Grained Systems*, 2nd ed. O'Reilly Media, Aug 2021, ISBN 9781492034025. <https://samnewman.io/books/building_microservices_2nd_edition/>
  The comprehensive textbook reference for service boundaries, communication styles, sagas, testing, security and observability. The O'Reilly catalogue page is bot-protected, so use the author's page.
- **[12FACTOR]** Wiggins, A. *The Twelve-Factor App*. 12factor.net, last updated 2017. <https://12factor.net/>
  Justifies configuration in the environment, stateless processes, port binding, dev/prod parity and logs as event streams. This is the baseline for every container image.

### 1.6 Architecture documentation and decision records

- **[ADR-NYGARD]** Nygard, M. *Documenting Architecture Decisions*. Cognitect blog, 15 Nov 2011. <https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions>
  The origin of the ADR format (context, decision, status, consequences). It justifies keeping lightweight ADRs in the repository.
- **[ADR-ORG]** ADR GitHub organisation. *Architectural Decision Records (ADRs)*. <https://adr.github.io/>
  A hub of ADR templates and tooling. Cite it for ADR practice in general.
- **[MADR4]** ADR GitHub organisation (MADR project). *MADR — Markdown Architectural Decision Records*, version 4.0.0 (released 2024-09-17). <https://adr.github.io/madr/>
  The template our ADRs follow. It adds considered options, decision drivers and pros and cons to Nygard's format.
- **[ARC42]** Starke, G. et al. *arc42 — template for architecture communication and documentation*. <https://arc42.org/> · docs: <https://docs.arc42.org/home/>
  Justifies the section structure of the architecture document: context, building blocks, runtime, deployment, cross-cutting concepts, decisions, quality and risks.
- **[C4]** Brown, S. *The C4 model for visualising software architecture*. <https://c4model.com/>
  Justifies our diagram levels: system context, containers (each microservice, Kafka, the databases), components and code.

### 1.7 Site Reliability Engineering (Google)

All entries are from Beyer, B. et al. (eds.), *Site Reliability Engineering* (O'Reilly, 2016) and *The Site Reliability Workbook*, as published free at sre.google.

- **[SRE-MON]** Google. *Monitoring Distributed Systems* (SRE book, ch. 6). <https://sre.google/sre-book/monitoring-distributed-systems/>
  The source of the **Four Golden Signals** (latency, traffic, errors, saturation). It justifies the minimum metrics every service and the gateway must export.
- **[SRE-SLO]** Google. *Service Level Objectives* (SRE book, ch. 4). <https://sre.google/sre-book/service-level-objectives/>
  Justifies defining SLIs and SLOs per user-facing API, e.g. gateway availability and saga completion latency.
- **[SRE-RISK]** Google. *Embracing Risk* (SRE book, ch. 3). <https://sre.google/sre-book/embracing-risk/>
  Introduces error budgets as the tool for balancing reliability against change velocity.
- **[SRE-EBP]** Google. *Error Budget Policy* (SRE Workbook). <https://sre.google/workbook/error-budget-policy/>
  A concrete example policy. Cite it if we document what happens when an SLO is breached.
- **[SRE-IMPLSLO]** Google. *Implementing SLOs* (SRE Workbook). <https://sre.google/workbook/implementing-slos/>
  Practical guidance on choosing SLIs and measuring them.

---

## 2. Big-tech precedents

### 2.1 Netflix

- **[NFLX-CONDUCTOR]** † Netflix Technology Blog. *Netflix Conductor: A microservices orchestrator*. Dec 2016. <https://netflixtechblog.com/netflix-conductor-a-microservices-orchestrator-2e8d4771bf40>
  Netflix moved from peer-to-peer choreography to a central orchestrator because choreographed flows became hard to track and scale. This is the main industry precedent for choosing saga orchestration.
- **[NFLX-CONDUCTOR-GH]** Netflix. *Netflix/conductor* (GitHub repository, README). Archived by Netflix on 13 Dec 2023. <https://github.com/Netflix/conductor>
  The README states that Netflix no longer maintains the open-source repository and points to community forks. Cite it as a caveat if Conductor is considered as an engine.
- **[NFLX-ZUUL1]** † Netflix Technology Blog. *Announcing Zuul: Edge Service in the Cloud*. 2013. <https://netflixtechblog.com/announcing-zuul-edge-service-in-the-cloud-ab3af5be08ee>
  An edge-gateway precedent: a filter-based gateway for routing, authentication, resiliency and monitoring at the edge.
- **[NFLX-ZUUL2-ASYNC]** † Netflix Technology Blog. *Zuul 2: The Netflix Journey to Asynchronous, Non-Blocking Systems*. <https://netflixtechblog.com/zuul-2-the-netflix-journey-to-asynchronous-non-blocking-systems-45947377fb5c>
  Supports choosing a non-blocking, event-loop gateway (e.g. Netty, Spring Cloud Gateway or Envoy) for high-concurrency edge traffic.
- **[NFLX-ZUUL2-OSS]** † Netflix Technology Blog. *Open Sourcing Zuul 2*. <https://netflixtechblog.com/open-sourcing-zuul-2-82ea476cb2b3>
  Lists the gateway features in production use: HTTP/2, mutual TLS, adaptive retries, concurrency limits, request tracing, rate limiting. Use it as a checklist precedent for our gateway.
- **[NFLX-ZUUL-GH]** Netflix. *Netflix/zuul* (GitHub). <https://github.com/Netflix/zuul>
  Primary source for the gateway's current open-source status.
- **[NFLX-HYSTRIX]** † Christensen, B. (Netflix). *Introducing Hystrix for Resilience Engineering*. Netflix Technology Blog, 26 Nov 2012. <https://netflixtechblog.com/introducing-hystrix-for-resilience-engineering-13531c1ab362>
  The historical precedent for circuit breakers and bulkheads (thread isolation) with fallbacks at scale.
- **[NFLX-HYSTRIX-GH]** Netflix. *Netflix/Hystrix* (GitHub README, "Hystrix Status"). <https://github.com/Netflix/Hystrix>
  The README says: "Hystrix is no longer in active development, and is currently in maintenance mode." It also says Netflix will "leverage open and active projects like resilience4j for new internal projects. We are beginning to recommend others do the same." This justifies choosing Resilience4j (`[R4J]`) over Hystrix.
- **[NFLX-API-REDESIGN]** † Netflix Technology Blog. *Embracing the Differences: Inside the Netflix API Redesign*. 2012. <https://netflixtechblog.com/embracing-the-differences-inside-the-netflix-api-redesign-15fd8b3dc49d>
  Device-specific endpoints and server-side adapters owned by UI teams. This is the industrial antecedent of the BFF pattern.
- **[NFLX-API-OPT]** † Netflix Technology Blog. *Optimizing the Netflix API*. <https://netflixtechblog.com/optimizing-the-netflix-api-5c9ac715cf19>
  A companion to the redesign post on reducing chattiness through server-side aggregation. Supports `[AZ-GWAGG]`.
- **[NFLX-DGS-OSS]** † Netflix Technology Blog. *Open Sourcing the Netflix Domain Graph Service Framework: GraphQL for Spring Boot*. 2021. <https://netflixtechblog.com/open-sourcing-the-netflix-domain-graph-service-framework-graphql-for-spring-boot-92b9dcecda18>
  A precedent and implementation option for a Spring Boot GraphQL service with federation support.
- **[NFLX-DGS]** Netflix. *DGS Framework* (official documentation). <https://netflix.github.io/dgs/>
  Primary documentation if the GraphQL service is built on the JVM.
- **[NFLX-FED-1]** † Netflix Technology Blog. *How Netflix Scales its API with GraphQL Federation (Part 1)*. <https://netflixtechblog.com/how-netflix-scales-its-api-with-graphql-federation-part-1-ae3557c187e2>
  The precedent for a federated graph. Domain teams own subgraphs, a schema registry composes them, and a gateway plans queries across them.
- **[NFLX-FED-2]** † Netflix Technology Blog. *How Netflix Scales its API with GraphQL Federation (Part 2)*. <https://netflixtechblog.com/how-netflix-scales-its-api-with-graphql-federation-part-2-bbe71aaec44a>
  Covers operational lessons (schema governance, tracing) for the federated approach.
- **[NFLX-TEMPORAL]** † Netflix Technology Blog. *How Temporal Powers Reliable Cloud Operations at Netflix*. Publication date not confirmed. <https://netflixtechblog.com/how-temporal-powers-reliable-cloud-operations-at-netflix-73c69ccb5953>
  Evidence that Netflix also runs Temporal-style durable execution in production. This supports `[TEMPORAL-VS-CADENCE]` as an orchestration-engine option.

### 2.2 Uber — Cadence, then Temporal

- **[UBER-CADENCE]** ‡ Uber Engineering. *Conducting Better Business with Uber's Open Source Orchestration Tool, Cadence*. 2019. <https://www.uber.com/blog/open-source-orchestration-tool-cadence-overview/>
  Uber's workflow-as-code orchestration engine (open-sourced in 2017), which mediates long-running flows across microservices. A precedent for a code-first saga orchestrator.
- **[UBER-CADENCE1]** ‡ Uber Engineering. *Announcing Cadence 1.0: The Powerful Workflow Platform Built for Scale and Reliability*. Jun 2023. <https://www.uber.com/blog/announcing-cadence/>
  Shows that Cadence reached 1.0 after years of production use at Uber.
- **[CADENCE]** Cadence project. *Cadence Workflow*. <https://cadenceworkflow.io/>
  The site states that Cadence is now a CNCF project under open governance, in production at Uber and others.
- **[TEMPORAL-VS-CADENCE]** Temporal Technologies. *Temporal vs. Cadence*. <https://temporal.io/temporal-versus/cadence>
  The primary statement of the lineage: "Temporal is the Cadence project's fork led by its original founders, Maxim Fateev and Samar Abbas."
- **[TEMPORAL-ABOUT]** Temporal Technologies. *About Temporal*. <https://temporal.io/about>
  States that the founders "reunited at Uber to co-create Cadence" in 2015, and that Cadence is Temporal's predecessor.
- **[UBER-DOMA]** ‡ Gluck, A. (Uber Engineering). *Introducing Domain-Oriented Microservice Architecture*. 23 Jul 2020. <https://www.uber.com/blog/microservice-architecture/>
  Groups microservices into domains, each with a single gateway entry point and a layering rule. A precedent for organising services by bounded context with per-domain gateways.

### 2.3 Google — API design and gRPC origin

- **[GOOGLE-AIP]** Google. *API Improvement Proposals (AIP)*. <https://google.aip.dev/>
  Google's public API design rules. Use it as the authority for resource naming, standard methods, errors and pagination in our REST and gRPC APIs.
- **[AIP-121]** Google. *AIP-121: Resource-oriented design*. <https://google.aip.dev/121>
  Justifies resource-oriented REST and gRPC API modelling.
- **[AIP-155]** Google. *AIP-155: Request identification*. <https://google.aip.dev/155>
  Justifies a client-supplied `request_id` for idempotent retries in gRPC. This is the gRPC counterpart of `[IDEMP-KEY]`.
- **[AIP-158]** Google. *AIP-158: Pagination*. <https://google.aip.dev/158>
  Justifies token-based pagination in list RPCs and REST collections.
- **[AIP-180]** Google. *AIP-180: Backwards compatibility*. <https://google.aip.dev/180>
  Justifies the rules for evolving Protobuf and OpenAPI contracts without breaking clients.
- **[AIP-193]** Google. *AIP-193: Errors*. <https://google.aip.dev/193>
  Says services must return `google.rpc.Status` with canonical codes and `ErrorInfo`. This justifies our gRPC error model and its mapping to `[RFC9457]` at the gateway.
- **[GOOGLE-APIDG]** Google Cloud. *API design guide*. <https://docs.cloud.google.com/apis/design>
  Google's API design guide for networked APIs. The older `cloud.google.com/apis/design` URL now redirects here.
- **[GRPC-PRINCIPLES]** gRPC Authors. *gRPC Motivation and Design Principles*. grpc.io blog, 2015. <https://grpc.io/blog/principles/>
  The origin story. Google ran a general-purpose RPC system called **Stubby** for over a decade and built gRPC as its open, standards-based (HTTP/2) successor. It justifies gRPC for internal service-to-service calls.

### 2.4 LinkedIn — Kafka origin

- **[KAFKA-NETDB]** Kreps, J.; Narkhede, N.; Rao, J. (LinkedIn). *Kafka: a Distributed Messaging System for Log Processing*. NetDB Workshop, 2011. PDF: <https://www.microsoft.com/en-us/research/wp-content/uploads/2017/09/Kafka.pdf>
  The original Kafka paper from LinkedIn (title, authors and abstract confirmed in the PDF). It justifies Kafka's partitioned, append-only log design for high-throughput event streaming.
- **[KAFKA-POWEREDBY]** Apache Software Foundation. *Apache Kafka — Powered By*. <https://kafka.apache.org/powered-by>
  States that Kafka is used at LinkedIn for activity-stream data and operational metrics. A production precedent.
- **[KAFKA-DOCS]** Apache Software Foundation. *Apache Kafka Documentation*. <https://kafka.apache.org/documentation/>
  The authoritative reference for delivery semantics, idempotent producers, transactions and consumer groups that our event design relies on.

---

## 3. Protocol and API standards

### 3.1 SOAP / WS-* / XML

- **[SOAP12-P1]** W3C. *SOAP Version 1.2 Part 1: Messaging Framework (Second Edition)*. W3C Recommendation, 27 Apr 2007. <https://www.w3.org/TR/soap12-part1/>
  The normative envelope, processing model and fault model for the SOAP service and the mediation service's SOAP adapter.
- **[SOAP12-P2]** W3C. *SOAP Version 1.2 Part 2: Adjuncts (Second Edition)*. W3C Recommendation, 27 Apr 2007. <https://www.w3.org/TR/soap12-part2/>
  Defines the SOAP HTTP binding and RPC conventions.
- **[WSDL11]** Christensen, E. et al. *Web Services Description Language (WSDL) 1.1*. W3C Note, 15 Mar 2001. <https://www.w3.org/TR/2001/NOTE-wsdl-20010315>
  The contract format most SOAP toolkits (JAX-WS/CXF, .NET) still generate. It justifies a contract-first WSDL for the SOAP service.
- **[WSDL20]** W3C. *Web Services Description Language (WSDL) Version 2.0 Part 1: Core Language*. W3C Recommendation, 26 Jun 2007. <https://www.w3.org/TR/wsdl20/>
  Cite it to explain why we target WSDL 1.1 for toolkit compatibility even though 2.0 exists.
- **[WSS111]** OASIS. *Web Services Security: SOAP Message Security Version 1.1.1*. OASIS Standard, 18 May 2012. <https://docs.oasis-open.org/wss-m/wss/v1.1.1/os/wss-SOAPMessageSecurity-v1.1.1-os.html>
  Justifies message-level security on SOAP: signatures, encryption, UsernameToken and timestamps.
- **[WSI-BP20]** WS-I. *Basic Profile Version 2.0* (Final Material, 2010-11-09). <https://ws-i.org/Profiles/BasicProfile-2.0-2010-11-09.html> · OASIS-hosted copy: <https://docs.oasis-open.org/ws-brsp/BasicProfile/v2.0/BasicProfile-v2.0.html>
  Interoperability constraints for SOAP 1.2 and WSDL 1.1 (document/literal). Justifies the profile our SOAP contract conforms to.
- **[XSD11-1]** W3C. *XML Schema Definition Language (XSD) 1.1 Part 1: Structures*. W3C Recommendation, 5 Apr 2012. <https://www.w3.org/TR/xmlschema11-1/>
  Schema validation of SOAP payloads and the XML side of the canonical-model mapping.
- **[XSD11-2]** W3C. *XML Schema Definition Language (XSD) 1.1 Part 2: Datatypes*. W3C Recommendation, 5 Apr 2012. <https://www.w3.org/TR/xmlschema11-2/>
  Justifies the datatype mapping between XSD types, JSON Schema and Protobuf scalars in the mediation service.
- **[MTOM]** W3C. *SOAP Message Transmission Optimization Mechanism*. W3C Recommendation, 25 Jan 2005. <https://www.w3.org/TR/soap12-mtom/>
  Justifies binary attachments over SOAP without base64 inflation, if the SOAP service exchanges documents.

### 3.2 HTTP / REST / JSON

- **[OAS32]** OpenAPI Initiative. *OpenAPI Specification v3.2.1*. Released 10 Sep 2026; this is the latest published version. <https://spec.openapis.org/oas/v3.2.1.html>
  The contract format for REST APIs. v3.2.0 (19 Sep 2025, <https://spec.openapis.org/oas/v3.2.0.html>) and v3.1.2 (19 Sep 2025, <https://spec.openapis.org/oas/v3.1.2.html>) remain published. Pin the version your tooling supports in the ADR.
- **[JSONSCHEMA]** JSON Schema. *JSON Schema Draft 2020-12* (Core and Validation). <https://json-schema.org/draft/2020-12> · core: <https://json-schema.org/draft/2020-12/json-schema-core>
  The dialect used by OAS 3.1+ schemas. It justifies validating JSON payloads and expressing the canonical model in JSON.
- **[RFC9110]** Fielding, R.; Nottingham, M.; Reschke, J. (eds.). *RFC 9110: HTTP Semantics* (STD 97). IETF, Jun 2022. <https://www.rfc-editor.org/rfc/rfc9110>
  The normative source for method safety and idempotency, status codes and conditional requests in our REST API and gateway.
- **[RFC9457]** Nottingham, M.; Wilde, E.; Dalal, S. *RFC 9457: Problem Details for HTTP APIs*. IETF, Jul 2023. <https://www.rfc-editor.org/rfc/rfc9457>
  Justifies `application/problem+json` as the uniform REST error body. The gateway maps gRPC and SOAP faults into it.
- **[IDEMP-KEY]** Jena, J.; Dalal, S.; Tishkin, D. *The Idempotency-Key HTTP Header Field*. IETF httpapi WG, Internet-Draft `draft-ietf-httpapi-idempotency-key-header-08`, last updated 2026-10-22 (active WG draft, not yet an RFC). <https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/>
  Justifies requiring an `Idempotency-Key` header on non-idempotent POSTs that start sagas, so client retries are safe. Cite it as a work in progress.
- **[RFC8288]** Nottingham, M. *RFC 8288: Web Linking*. IETF, Oct 2017. <https://www.rfc-editor.org/rfc/rfc8288>
  Justifies `Link` headers for pagination and related resources in REST responses.
- **[RFC9562]** Davis, K.; Peabody, B.; Leach, P. *RFC 9562: Universally Unique IDentifiers (UUIDs)*. IETF, May 2024. <https://www.rfc-editor.org/rfc/rfc9562>
  Defines **UUIDv7**, which is time-ordered. It justifies UUIDv7 for entity, event, saga and correlation IDs: they sort well in B-tree indexes and in logs.

### 3.3 GraphQL

- **[GQL-SPEC]** GraphQL Foundation. *GraphQL Specification, September 2026 Edition* (latest release, listed 12 Nov 2026). <https://spec.graphql.org/September2026/> · all versions: <https://spec.graphql.org/>
  The normative language and execution semantics for the GraphQL service. Earlier editions are September 2025 (<https://spec.graphql.org/September2025/>) and October 2021.
- **[GQL-HTTP]** GraphQL Foundation. *GraphQL over HTTP* (Working Draft). <https://graphql.github.io/graphql-over-http/draft/>
  Justifies the HTTP transport conventions for the GraphQL endpoint: GET/POST, the `application/graphql-response+json` media type, and status codes. Cite it as a draft.
- **[GQL-CONN]** Meta / Relay. *GraphQL Cursor Connections Specification*. <https://relay.dev/graphql/connections.htm>
  Justifies cursor-based pagination (`edges`, `node`, `pageInfo`) in the GraphQL schema.
- **[GQL-FED]** GraphQL Foundation. *GraphQL federation* (learn guide). <https://graphql.org/learn/federation/> · vendor implementation: Apollo, *Introduction to Apollo Federation*, <https://www.apollographql.com/docs/graphos/schema-design/federated-schemas/federation>
  Background for the federated-graph option (see `[NFLX-FED-1]`).

### 3.4 gRPC / Protocol Buffers / browser RPC

- **[GRPC-CORE]** gRPC Authors. *Core concepts, architecture and lifecycle*. <https://grpc.io/docs/what-is-grpc/core-concepts/>
  Defines unary, server-streaming, client-streaming and bidirectional-streaming RPCs, plus deadlines, cancellation and metadata. It justifies our choice of RPC types and deadline propagation.
- **[GRPC-HTTP2]** gRPC Authors. *gRPC over HTTP/2* (PROTOCOL-HTTP2.md). <https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md>
  The wire protocol. The mediation service and gateway need it to transcode correctly.
- **[GRPC-HEALTH]** gRPC Authors. *Health Checking* guide and *GRPC Health Checking Protocol*. <https://grpc.io/docs/guides/health-checking/> · protocol: <https://github.com/grpc/grpc/blob/master/doc/health-checking.md>
  Justifies implementing `grpc.health.v1.Health` on gRPC services for Kubernetes probes and load balancers.
- **[GRPC-ERR]** gRPC Authors. *Error handling* (standard and richer error model). <https://grpc.io/docs/guides/error/>
  Justifies the richer error model: `google.rpc.Status` with typed details. Use it with `[AIP-193]`.
- **[PROTOBUF-ED]** Google. *Protobuf Editions Overview*. <https://protobuf.dev/editions/overview/> · language guide: <https://protobuf.dev/programming-guides/editions/>
  Editions (e.g. `edition = "2023"` / `"2024"`) replace `syntax = "proto2"` / `"proto3"`. Justifies the `.proto` dialect we standardise on.
- **[GRPC-WEB]** gRPC Authors. *gRPC Web* protocol (PROTOCOL-WEB.md). <https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-WEB.md> · implementation: <https://github.com/grpc/grpc-web>
  Justifies gRPC-Web (behind an Envoy or gateway translation) if browsers must call gRPC services directly.
- **[CONNECT]** Connect RPC. *Connect Protocol Reference*. <https://connectrpc.com/docs/protocol/>
  An alternative browser- and cURL-friendly protocol over HTTP/1.1 or HTTP/2 that interoperates with gRPC and gRPC-Web. Cite it in the "considered options" for browser RPC.

### 3.5 Events and asynchronous APIs

- **[CE-SPEC]** CNCF CloudEvents. *CloudEvents Specification v1.0.2* (latest release `ce@v1.0.2`). <https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md> · project: <https://cloudevents.io/>
  Justifies a standard event envelope (`id`, `source`, `type`, `specversion`, `time`, `subject`, `datacontenttype`) on all Kafka events.
- **[CE-KAFKA]** CNCF CloudEvents. *Kafka Protocol Binding for CloudEvents*. <https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/kafka-protocol-binding.md>
  Justifies binary-mode mapping, i.e. CloudEvents attributes carried as `ce_*` Kafka headers, and the use of the Kafka key for partitioning.
- **[ASYNCAPI3]** AsyncAPI Initiative. *AsyncAPI Specification 3.1.0* (latest). <https://www.asyncapi.com/docs/reference/specification/v3.1.0> · 3.0.0: <https://www.asyncapi.com/docs/reference/specification/v3.0.0>
  Justifies documenting Kafka topics, messages and operations as a machine-readable contract, the event-side counterpart of OpenAPI.

### 3.6 Observability

- **[W3C-TRACE]** W3C. *Trace Context*. W3C Recommendation, 23 Nov 2021. <https://www.w3.org/TR/trace-context/> · Level 2 (Candidate Recommendation Draft, 28 Mar 2024): <https://www.w3.org/TR/trace-context-2/>
  Justifies the `traceparent` and `tracestate` headers across HTTP, gRPC and (via headers) Kafka hops.
- **[OTEL-SPEC]** OpenTelemetry (CNCF). *OpenTelemetry Specification* (v1.62.0 as displayed on 2026-11-17). <https://opentelemetry.io/docs/specs/otel/> · propagators: <https://opentelemetry.io/docs/specs/otel/context/api-propagators/>
  Justifies vendor-neutral traces, metrics and logs with OTLP export from every service, whatever its language.
- **[OTEL-SEMCONV]** OpenTelemetry. *Semantic Conventions* (v1.45.0 as displayed on 2026-11-17). <https://opentelemetry.io/docs/specs/semconv/> · Kafka: <https://opentelemetry.io/docs/specs/semconv/messaging/kafka/>
  Justifies consistent span and metric attribute names, including the messaging conventions for Kafka producers and consumers.

### 3.7 AI agent protocols

- **[MCP-SPEC]** Model Context Protocol. *Specification, revision 2026-07-28* (marked "latest"). <https://modelcontextprotocol.io/specification/2026-07-28>
  The normative spec for our MCP server: tools, resources and prompts over JSON-RPC, plus the transports. The previous revision is 2025-11-25 (<https://modelcontextprotocol.io/specification/2025-11-25>).
- **[MCP-CHANGES]** Model Context Protocol. *Key Changes* (2026-07-28 vs 2025-11-25). <https://modelcontextprotocol.io/specification/2026-07-28/changelog>
  Notes, among the major changes, that protocol-level sessions and the `Mcp-Session-Id` header were **removed** from the Streamable HTTP transport. This is design-relevant for a stateless MCP server behind the gateway.
- **[MCP-AUTH]** Model Context Protocol. *Authorization* (2026-07-28). <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>
  The MCP authorization model. It builds on OAuth 2.1 (`draft-ietf-oauth-v2-1-13`) and RFC 8414, 7591, 8707, 9728 and 9207. It justifies protecting the MCP server as an OAuth resource server (see `[RFC9728]`, `[RFC8707]`).
- **[A2A-SPEC]** A2A Project (Linux Foundation). *Agent2Agent (A2A) Protocol Specification*, latest released spec version 1.0.0. GitHub release v1.0.1 is tagged "Latest" (28 May 2026). <https://a2a-protocol.org/latest/specification/> · releases: <https://github.com/a2aproject/A2A/releases>
  The agent-to-agent interoperability protocol. The spec includes an appendix on how A2A relates to MCP. Cite it if AI features expose or consume agents, as distinct from tools (MCP).

---

## 4. Security

- **[OWASP-API-2023]** OWASP. *OWASP Top 10 API Security Risks – 2023*. <https://api-security.owasp.org/editions/2023/en/0x11-t10/> (redirect target of <https://owasp.org/API-Security/editions/2023/en/0x11-t10/>)
  The threat checklist for every exposed API: API1 Broken Object Level Authorization, API2 Broken Authentication, API3 Broken Object Property Level Authorization, API4 Unrestricted Resource Consumption, and so on. It justifies object-level authorisation checks in services, not just at the gateway.
- **[OWASP-ASVS5]** OWASP. *Application Security Verification Standard 5.0.0*. Published 30 May 2025 (stable release). <https://asvs.owasp.org/> · releases: <https://github.com/OWASP/ASVS/releases>
  The verification requirements we map security controls to, e.g. a target ASVS level per service.
- **[OWASP-LLM-2025]** OWASP Gen AI Security Project. *OWASP Top 10 for LLM Applications 2025*. 17 Nov 2024. <https://genai.owasp.org/resource/owasp-top-10-for-llm-applications-2025/> · index: <https://genai.owasp.org/llm-top-10/>
  The threat model for the AI features and the MCP server: prompt injection, sensitive information disclosure, excessive agency, improper output handling, and so on.
- **[OAUTH21]** Hardt, D.; Parecki, A.; Lodderstedt, T. *The OAuth 2.1 Authorization Framework*. IETF OAuth WG, Internet-Draft `draft-ietf-oauth-v2-1-17`, 31 Oct 2026 (expires 4 May 2027; active draft, not yet an RFC). <https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/>
  Justifies the authorisation-code flow with PKCE only, no implicit or password grants, and exact redirect-URI matching. Cite it as a work in progress, and note that MCP references draft-13.
- **[RFC9700]** Lodderstedt, T. et al. *RFC 9700: Best Current Practice for OAuth 2.0 Security* (BCP 240). IETF, Jan 2025. <https://www.rfc-editor.org/rfc/rfc9700>
  The normative OAuth hardening guidance: PKCE, sender-constrained tokens, refresh-token protection and audience restriction.
- **[RFC8705]** Campbell, B. et al. *RFC 8705: OAuth 2.0 Mutual-TLS Client Authentication and Certificate-Bound Access Tokens*. IETF, Feb 2020. <https://www.rfc-editor.org/rfc/rfc8705>
  Justifies mTLS between gateway and services, with certificate-bound tokens for service-to-service calls.
- **[RFC9449]** Fett, D. et al. *RFC 9449: OAuth 2.0 Demonstrating Proof of Possession (DPoP)*. IETF, Sep 2023. <https://www.rfc-editor.org/rfc/rfc9449>
  Justifies sender-constrained tokens for public clients (SPA, AI agents) where mTLS is impractical.
- **[NIST-800-207]** Rose, S. et al. (NIST). *SP 800-207: Zero Trust Architecture*. Aug 2020. <https://csrc.nist.gov/pubs/sp/800/207/final>
  Justifies never trusting the network location. Every request is authenticated and authorised per resource (mTLS plus tokens inside the cluster).
- **[NIST-AI-RMF]** NIST. *Artificial Intelligence Risk Management Framework (AI RMF 1.0)*, NIST AI 100-1. Released 26 Jan 2023. <https://www.nist.gov/itl/ai-risk-management-framework> · PDF: <https://doi.org/10.6028/NIST.AI.100-1>
  Justifies the Govern, Map, Measure and Manage structure of our AI-risk section.
- **[NIST-AI-600-1]** Autio, C. et al. (NIST). *AI RMF: Generative Artificial Intelligence Profile*, NIST AI 600-1. 26 Jul 2024. <https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence> · PDF: <https://doi.org/10.6028/NIST.AI.600-1>
  Lists the GenAI-specific risks (confabulation, information integrity, data privacy, etc.) that we use to scope the AI features' controls.
- **[SLSA]** OpenSSF. *SLSA (Supply-chain Levels for Software Artifacts) v1.2* (status: Approved; current version). <https://slsa.dev/spec/v1.2/> · site: <https://slsa.dev/>
  Justifies build provenance and attestation targets for our CI pipeline and container images.
- **[OSSF-SCORECARD]** OpenSSF. *OpenSSF Scorecard*. <https://scorecard.dev/> · repo: <https://github.com/ossf/scorecard>
  Justifies automated supply-chain hygiene checks on our repository and on third-party dependencies we adopt.

Supplementary OAuth and JWT RFCs, cited by `[MCP-AUTH]` or needed for the gateway token design:

- **[RFC7636]** Sakimura, N. et al. *RFC 7636: Proof Key for Code Exchange (PKCE)*. IETF, Sep 2015. <https://www.rfc-editor.org/rfc/rfc7636> — required PKCE for all authorisation-code clients.
- **[RFC8725]** Sheffer, Y.; Hardt, D.; Jones, M. *RFC 8725: JSON Web Token Best Current Practices* (BCP 225). IETF, Feb 2020. <https://www.rfc-editor.org/rfc/rfc8725> — JWT validation rules: algorithm pinning, audience and issuer checks.
- **[RFC9068]** Bertocci, V. *RFC 9068: JWT Profile for OAuth 2.0 Access Tokens*. IETF, Oct 2021. <https://www.rfc-editor.org/rfc/rfc9068> — the access-token claim structure the gateway and services validate.
- **[RFC8693]** Jones, M. et al. *RFC 8693: OAuth 2.0 Token Exchange*. IETF, Jan 2020. <https://www.rfc-editor.org/rfc/rfc8693> — exchanging an edge token for a down-scoped internal token (gateway to service, or MCP server to downstream API).
- **[RFC9728]** Jones, M.B.; Hunt, P.; Parecki, A. *RFC 9728: OAuth 2.0 Protected Resource Metadata*. IETF, Apr 2025. <https://www.rfc-editor.org/rfc/rfc9728> — how the MCP server advertises its authorisation server (required by `[MCP-AUTH]`).
- **[RFC8707]** Campbell, B.; Bradley, J.; Tschofenig, H. *RFC 8707: Resource Indicators for OAuth 2.0*. IETF, Feb 2020. <https://www.rfc-editor.org/rfc/rfc8707> — audience-restricted tokens per resource, so a token issued for the MCP server cannot be replayed elsewhere.

---

## 5. Resilience and testing

- **[R4J]** Resilience4j. *Resilience4j documentation* (docs version 2.2.0 as displayed). <https://resilience4j.readme.io/docs/getting-started> · CircuitBreaker: <https://resilience4j.readme.io/docs/circuitbreaker>
  Covers CircuitBreaker, Bulkhead, RateLimiter, Retry and TimeLimiter for the JVM services. Netflix itself points users to it (`[NFLX-HYSTRIX-GH]`).
- **[POLLY]** App vNext / .NET Foundation. *Polly — the .NET resilience library*. <https://www.pollydocs.org/> · repo: <https://github.com/App-vNext/Polly>
  The .NET equivalent of `[R4J]`: retry, circuit breaker, timeout and fallback composed as resilience pipelines.
- **[MS-DOTNET-RES]** Microsoft. *Introduction to resilient app development* (.NET). <https://learn.microsoft.com/en-us/dotnet/core/resilience/>
  States that `Microsoft.Extensions.Resilience` and `Microsoft.Extensions.Http.Resilience` are built on Polly. It justifies the standard resilience handler for `HttpClient` in .NET services.
- **[RELEASE-IT]** Nygard, M. T. *Release It! Design and Deploy Production-Ready Software*, 2nd ed. Pragmatic Bookshelf, Jan 2018, ISBN 9781680502398. <https://pragprog.com/titles/mnee2/release-it-second-edition/>
  The original source of the stability patterns (Circuit Breaker, Bulkhead, Timeouts, Steady State, Fail Fast) and anti-patterns such as cascading failures. Cite it as the conceptual root of `[MS-CB]` and `[AZ-BULKHEAD]`.
- **[TESTCONTAINERS]** Testcontainers project. *Testcontainers*. <https://testcontainers.com/> · Java: <https://java.testcontainers.org/>
  Justifies integration tests against real, throwaway dependencies (Kafka, PostgreSQL, a SOAP mock) in Docker instead of in-memory fakes.
- **[PACT]** Pact Foundation. *Pact Docs* (Introduction; How Pact works). <https://docs.pact.io/> · <https://docs.pact.io/getting_started/how_pact_works>
  The tooling for consumer-driven contract tests (`[MS-CDCT]`) across our HTTP and message (Kafka) interactions, with a Pact Broker for verification in CI.
- **[FOWLER-CDC]** Robinson, I. *Consumer-Driven Contracts: A Service Evolution Pattern*. martinfowler.com, 12 Jun 2006. <https://martinfowler.com/articles/consumerDrivenContracts.html>
  The original description of consumer-driven contracts. It justifies letting consumer expectations drive provider evolution.
- **[FOWLER-TESTPYR]** Vocke, H. *The Practical Test Pyramid*. martinfowler.com, 26 Feb 2018. <https://martinfowler.com/articles/practical-test-pyramid.html>
  Justifies our test portfolio: many unit tests, fewer integration and contract tests, very few end-to-end tests.
- **[FOWLER-TP]** Fowler, M. *Test Pyramid*. martinfowler.com bliki, 1 May 2012. <https://martinfowler.com/bliki/TestPyramid.html>
  A short definition of the test-pyramid concept.
- **[GTB-E2E]** Wacker, M. (Google). *Just Say No to More End-to-End Tests*. Google Testing Blog, 22 Apr 2015. <https://testing.googleblog.com/2015/04/just-say-no-to-more-end-to-end-tests.html>
  Google's argument for a 70/20/10 unit, integration and end-to-end split. It justifies limiting the cross-service end-to-end suite.
- **[GTB-TOTT]** Google. *Testing on the Toilet* (TotT) series. Google Testing Blog. <https://testing.googleblog.com/search/label/TotT>
  Short Google testing guidance (test doubles, hermetic tests). Cite individual episodes as needed.
- **[CHAOS]** Principles of Chaos Engineering community. *Principles of Chaos Engineering*. Last updated March 2019. <https://principlesofchaos.org/>
  Justifies fault-injection experiments: killing a saga participant, pausing Kafka, adding latency in the mediation service. Each experiment starts from a steady-state hypothesis.

---

## 6. Not verified or excluded (do not cite as-is)

- **Kreps, J. "The Log: What every software engineer should know about real-time data's unifying abstraction"** (LinkedIn Engineering, 16 Dec 2013). It is still listed in search indexes at `engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying`, but the URL returned **HTTP 404** on 2026-11-17, after LinkedIn's engineering-site migration. Excluded. Use `[KAFKA-NETDB]` for the Kafka origin.
- **"Open-sourcing Kafka, LinkedIn's distributed message queue"** (blog.linkedin.com, 11 Jan 2011). The URL now redirects to a generic LinkedIn page, so the post is no longer reachable. Excluded.
- **O'Reilly catalogue page for *Building Microservices* 2e.** It returned HTTP 403 (bot protection), so `[NEWMAN-BM2]` cites the author's page instead.
- **microservices.io `.../testing/consumer-driven-contract-test.html` and `.../observability/log-aggregation.html`.** Both return 404. The correct pages are `[MS-CDCT]` (Service Integration Contract Test) and `[MS-LOGAGG]` (`application-logging.html`).
- **Netflix TechBlog posts (†).** Direct automated fetch was blocked by Cloudflare (HTTP 403). The exact URL and title were confirmed via the search index. Publication years given for † entries come from search snippets or the well-known publication record, and the date of `[NFLX-TEMPORAL]` is unconfirmed. Check each one in a browser.
- **Uber Engineering posts (‡).** These returned HTTP 200 with the correct title on first fetch, then 406 on re-checks (rate limiting). Treat them as verified but re-open them once before submission.
- **arc42 template version number, MADR author list beyond the project page, and the *DDD Reference* edition year** were not confirmed on the pages, so they are deliberately left out of the entries.
