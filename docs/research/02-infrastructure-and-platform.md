# 02 — Infrastructure & Platform Snapshot (as of 2026-11-17)

> Scope: options for the polyglot "Smart Healthcare" project (SOAP, REST, GraphQL, gRPC services; workflow orchestrator; API gateway; browser client; MCP server; AI features; event messaging) running on a student laptop with Docker Compose, with Kubernetes as an option.
>
> Method: versions and dates were checked on 2026-11-17 against GitHub Releases/tags (via the GitHub API), Docker Hub tags, and official docs and release notes. A date marked "tag" is a git tag or commit date, not a published release date. Anything marked **unverified** could not be confirmed at a primary source and needs re-checking before you cite it. Footprint figures are only given when a source states them. Everything else is described qualitatively.
>
> Legend: ✅ supported natively in the free/OSS edition · ⚠️ partial, pass-through only, or needs custom code · ❌ not in the free edition (paid/Enterprise) or not supported · 🚩 licensing or deprecation trap.

---

## 0. Executive summary: licensing traps, deprecations, and decisions

| # | Finding | Impact on us |
|---|---------|--------------|
| 1 | 🚩 **Kong Gateway OSS is frozen at 3.9.x.** The `kong` / `kong/kong` images top out at 3.9.4 (2026-10-12), while Kong Gateway Enterprise is at 3.16.0.2 (2026-11-10). OIDC, DeGraphQL, GraphQL rate limiting and XML threat protection are Enterprise-only. | Don't pick Kong OSS for new work. |
| 2 | 🚩 **ingress-nginx is retired.** Maintenance stopped in March 2026, the last controller release was v1.15.1 (2026-03-19), and the repo is archived with no further security fixes. | Use the Gateway API (Envoy Gateway, etc.) for the K8s option. |
| 3 | 🚩 **KrakenD CE excludes gRPC and SOAP backends.** Both are Enterprise Edition features. | KrakenD CE can't cover our gRPC and SOAP needs. |
| 4 | 🚩 **Camunda 8 (≥ 8.6) is not open source.** The source is under the Camunda License v1. The binaries are free only under the *Non-Production* license, and production needs an Enterprise license. **Camunda 7 CE reached EOL in Oct 2025**: 7.24 was the final CE release and no further CE patches will ship. | Camunda 8 is OK for a university demo (non-production), but say so in the doc. Temporal (MIT) is the clean OSS choice. |
| 5 | 🚩 **Source-available or copyleft components:** Redpanda (BSL 1.1 + RCL), Redpanda Console (BSL; SSO/RBAC paid), Restate (BSL 1.1), Confluent Schema Registry (Confluent Community License), MongoDB (SSPL), Redis 8 (RSALv2 / SSPLv1 / **AGPLv3**), TimescaleDB Community Edition (Timescale License), Zitadel (AGPL-3.0), the Grafana stack (AGPL-3.0), k6 and Renovate (AGPL-3.0), MedGemma (HAI-DEF terms, not OSI). | All usable for education. Prefer Valkey, Apicurio or Karapace, Kafka, and Postgres + pgvector where an Apache/BSD option exists. |
| 6 | **MCP spec 2026-07-28 is a breaking, stateless revision.** It removes the `initialize` handshake, `Mcp-Session-Id` and SSE resumability, and moves Tasks to an extension. **Roots, Sampling, Logging and Dynamic Client Registration are deprecated**, and the old HTTP+SSE transport has been deprecated since 2025-03-26. | Build the MCP server on a Tier-1 SDK version that supports 2026-07-28, using Streamable HTTP plus OAuth 2.1 resource-server auth. |
| 7 | **Supply-chain incidents in 2026:** Trivy v0.69.4 and the trivy-action/setup-trivy tags were hijacked on 2026-03-19 (CVE-2026-33634). LiteLLM PyPI 1.82.7 and 1.82.8 were backdoored on 2026-03-24. | Pin GitHub Actions by commit SHA and pin Python dependencies with hashes. |
| 8 | **Best laptop gateway for gRPC-Web + SOAP + GraphQL + JWT is Apache APISIX 3.20 in standalone mode (Apache-2.0).** It covers all six capabilities in OSS without etcd. **Envoy 1.40** is the runner-up: native Connect and gRPC-Web bridging, but SOAP and GraphQL are pass-through only. | See §1. |

---

## 1. API gateways

### 1.1 Comparison

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Envoy Proxy** | v1.40.2 (2026-10-27); 1.40.0 on 2026-10-13 | Apache-2.0 (CNCF graduated) | Light. Single C++ process with static YAML; no DB needed. | gRPC-Web filter; **Connect-gRPC Bridge** filter ("enables a Connect RPC client to connect to a compliant gRPC server"); gRPC-JSON transcoder; `jwt_authn` (JWKS) and `oauth2` filters; local rate limit (global limiting needs an external RLS + Redis); OTel tracing. SOAP and GraphQL are plain HTTP pass-through; XML transforms need Lua, Wasm or ext_proc. | [releases](https://github.com/envoyproxy/envoy/releases) · [gRPC-Web](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/grpc_web_filter) · [Connect bridge](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/connect_grpc_bridge_filter) |
| **Envoy Gateway** (Gateway API controller) | v1.10.0 (2026-11-06). Bundles Envoy v1.40.x and Gateway API **v1.6.1**; supports K8s 1.34–1.37; EOL 2027-05-05. | Apache-2.0 | Needs K8s (kind/k3d) plus a controller pod and an Envoy pod. Heavier than raw Envoy. | GRPCRoute with gRPC-Web (`enableGRPCWeb`, grpc_web filter); SecurityPolicy (JWT/OIDC; 1.10 drops HTTP OIDC issuers); BackendTrafficPolicy rate limiting (global limiting via a rate-limit service); OTel. SOAP and GraphQL are pass-through. | [v1.10 notes](https://gateway.envoyproxy.io/news/releases/v1.10/) · [compat matrix](https://gateway.envoyproxy.io/news/releases/matrix/) |
| **Kong Gateway OSS** 🚩 | **3.9.4 (2026-10-12)**, the OSS line. Enterprise is at 3.16.0.2 (2026-11-10). | Apache-2.0 (OSS) | Medium. OpenResty plus Postgres, or DB-less YAML. | Free tier: grpc-web, grpc-gateway, jwt, rate-limiting, opentelemetry. **Enterprise-only:** openid-connect, degraphql, graphql-rate-limiting-advanced, xml-threat-protection, datakit. No new OSS minor release since 3.9 (Dec 2024). | [Docker Hub `kong`](https://hub.docker.com/_/kong) · [OIDC plugin (Enterprise)](https://developer.konghq.com/plugins/openid-connect/) · [endoflife](https://endoflife.date/kong-gateway) |
| **Apache APISIX** | 3.20.0 (2026-11-11) | Apache-2.0 (ASF) | Light to medium. Standalone/data_plane mode reads a YAML/JSON file, so **no etcd**. Traditional mode needs etcd. | `grpc-web`, `grpc-transcode`; **`body-transformer`** (JSON↔XML, with a documented **SOAP** upstream example); `degraphql`, `graphql-limit-count`, `graphql-proxy-cache`; `jwt-auth`, `openid-connect`; `limit-count/req/conn`; `opentelemetry`; plus `ai-proxy` and `ai-rate-limiting` plugins. | [releases](https://github.com/apache/apisix/releases) · [body-transformer (SOAP)](https://apisix.apache.org/docs/apisix/plugins/body-transformer/) · [deployment modes](https://apisix.apache.org/docs/apisix/deployment-modes/) |
| **KrakenD CE** 🚩 | v3.0.4 (2026-11-12); KrakenD 3.0.0 on 2026-09-30 | Apache-2.0 (CE) | Very light. Single Go binary, stateless. | JWT validation, rate limiting and OTel are in CE. **gRPC client / gRPC↔REST and SOAP backends are Enterprise-only.** GraphQL adapter: listed as CE in the KrakenD docs, but **unverified** in this pass. | [releases](https://github.com/krakend/krakend-ce/releases) · [gRPC = EE](https://www.krakend.io/docs/enterprise/backends/grpc/) · [SOAP = EE](https://www.krakend.io/docs/enterprise/backends/soap/) |
| **Traefik Proxy** | v3.7.19 (2026-11-13); v3.7.0 on 2026-05-05. The v2.11 maintenance line is still patched. | MIT | Light. Single Go binary with Docker-label discovery, which is great for Compose. | `grpcWeb` middleware; RateLimit middleware; OTel. **JWT/OIDC middlewares belong to Traefik Hub (commercial)**; OSS only offers ForwardAuth. SOAP and GraphQL are pass-through. | [releases](https://github.com/traefik/traefik/releases) · [grpcWeb](https://doc.traefik.io/traefik/middlewares/http/grpcweb/) |
| **Spring Cloud Gateway** | v5.0.4 (2026-10-23); train 2025.1.x "Oakwood" | Apache-2.0 | Medium to heavy (JVM). | gRPC proxy over HTTP/2 and the `JSONToGRPC` filter; JWT via Spring Security resource server; `RequestRateLimiter` (Redis); OTel via Micrometer Tracing. Native gRPC-Web is **unverified (not found)**. SOAP and GraphQL are pass-through or need custom filters. | [releases](https://github.com/spring-cloud/spring-cloud-gateway/releases) · [JSONToGRPC](https://docs.spring.io/spring-cloud-gateway/reference/spring-cloud-gateway-server-webflux/gatewayfilter-factories/jsontogrpc-factory.html) |
| **Tyk OSS** | v5.16.0 (2026-10-27); LTS line 5.8.20 (2026-11-06) | MPL-2.0 | Medium. Go gateway plus **Redis (required)**. | Native GraphQL (proxy and Universal Data Graph); **SOAP-to-REST / XML↔JSON** body transforms; JWT; rate limiting; OTel; gRPC proxying. gRPC-Web support is **unverified**. | [releases](https://github.com/TykTechnologies/tyk/releases) · [request-body transforms (SOAP to REST)](https://tyk.io/docs/api-management/traffic-transformation/request-body/) |
| **Kubernetes Gateway API** | v1.7.0 (2026-10-29). v1.7 promotes HTTPRoute retries (GEP-1731) to Standard and adds GatewayListenerFilters and ClusterTrustBundle refs. v1.6 graduated TCPRoute/UDPRoute. | Apache-2.0 | n/a (CRDs) | GA since v1.0 (2023). HTTPRoute and GRPCRoute are Standard, ListenerSet is available, and BackendTLSPolicy is in place. This is the successor path for Ingress. | [v1.7.0 release](https://github.com/kubernetes-sigs/gateway-api/releases/tag/v1.7.0) · [site](https://gateway-api.sigs.k8s.io/) |
| **ingress-nginx** 🚩 | **Retired.** Last controller-v1.15.1 (2026-03-19); repo archived. | Apache-2.0 | n/a | "In March 2026, Ingress NGINX maintenance will be halted… no further releases, no bugfixes, and no updates to resolve any security vulnerabilities." InGate is also retired. | [K8s blog](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/) · [repo README](https://github.com/kubernetes/ingress-nginx) |

### 1.2 Capability matrix (free/OSS edition only)

| Gateway | (a) Browser gRPC-Web / Connect → gRPC | (b) SOAP/XML | (c) GraphQL | (d) JWT / OIDC | (e) Rate limit | (f) OTel |
|---|---|---|---|---|---|---|
| Envoy Proxy | ✅ gRPC-Web + ✅ Connect bridge | ⚠️ pass-through | ⚠️ pass-through | ✅ jwt_authn (JWKS) / oauth2 | ✅ local (global via RLS) | ✅ |
| Envoy Gateway | ✅ gRPC-Web on GRPCRoute; Connect unverified | ⚠️ | ⚠️ | ✅ SecurityPolicy | ✅ | ✅ |
| Kong OSS 3.9 | ✅ grpc-web | ❌ XML plugins are Enterprise | ⚠️ (degraphql is Enterprise) | ⚠️ jwt ✅ / OIDC ❌ | ✅ | ✅ |
| **APISIX 3.20** | ✅ grpc-web (Connect clients must use the gRPC-Web transport) | ✅ body-transformer (SOAP example) | ✅ degraphql, graphql-limit-count | ✅ jwt-auth / openid-connect | ✅ | ✅ |
| KrakenD CE | ❌ (EE) | ❌ (EE) | ✅ (unverified) | ✅ | ✅ | ✅ |
| Traefik OSS | ✅ grpcWeb | ⚠️ | ⚠️ | ❌ (Hub) | ✅ | ✅ |
| Spring Cloud Gateway | ⚠️ no native gRPC-Web found | ⚠️ custom filter | ⚠️ | ✅ (Spring Security) | ✅ (Redis) | ✅ |
| Tyk OSS | ⚠️ gRPC proxy; gRPC-Web unverified | ✅ SOAP↔REST transforms | ✅ native | ✅ | ✅ | ✅ |

**Recommendation for our project.** Use **Apache APISIX 3.20 in standalone (YAML, no etcd) mode** as the single edge gateway in Docker Compose. It is the only Apache-licensed option that does gRPC-Web→gRPC, SOAP XML↔JSON, GraphQL-aware routing, OIDC/JWT against Keycloak, rate limiting and OTel without paid add-ons. Configure the browser client's Connect-ES library with the gRPC-Web transport. If the team prefers the Connect protocol natively, or wants the smallest footprint, swap in **Envoy 1.40** and accept SOAP and GraphQL as plain pass-through. For the optional K8s profile, use **Envoy Gateway 1.10 (Gateway API v1.6.1)**. Avoid ingress-nginx (retired), Kong OSS (frozen), KrakenD CE (gRPC and SOAP are EE) and Traefik OSS (no JWT).

---

## 2. Messaging, schemas & event contracts

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Apache Kafka** | **4.4.0 (2026-10-22)**; 4.3.2 bug-fix (Oct 2026) | Apache-2.0 | One combined-mode KRaft node is enough. `apache/kafka-native` (GraalVM) 4.4.0 image for dev and test. Brokers need **Java 17**; clients need Java 11. | **KRaft-only; ZooKeeper removed in 4.0.** **Queues for Kafka / share groups (KIP-932) have been production-ready since 4.2** (Feb 2026). 4.4 adds DLQs for share groups (KIP-1191) and offset init from file (KIP-1323). With fewer than 3 brokers, set `share.coordinator.state.topic.replication.factor=1` and `min.isr=1`. | [4.4.0 announcement](https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/) · [4.2 upgrade notes (KIP-932 GA)](https://kafka.apache.org/42/getting-started/upgrade/) · [4.4 upgrade (Java 17)](https://kafka.apache.org/44/getting-started/upgrade/) |
| **Redpanda** 🚩 | v26.2.7 (Docker Hub, 2026-11-12) | **BSL 1.1** for the core (becomes Apache-2.0 after the change date). Enterprise features are under the **Redpanda Community License (RCL)**. | Light. Single C++ binary with no JVM. | Kafka-API compatible. BSL forbids offering Redpanda as a commercial streaming service; internal and education use is fine. | [licenses README](https://github.com/redpanda-data/redpanda/blob/dev/licenses/README.md) · [licensing docs](https://docs.redpanda.com/current/get-started/licensing/overview) |
| **RabbitMQ** | 4.4.1 (2026-11-16); 4.4.0 on 2026-10-19 | MPL-2.0. Tanzu RabbitMQ adds commercial extras. | Light to medium (Erlang VM). | **Classic queue mirroring removed in 4.0**: migrate to quorum queues or streams. **Native AMQP 1.0** is a core, always-on protocol since 4.0. **Khepri** became the default metadata store for new clusters in 4.2 and the only one in 4.3 (Mnesia removed). Streams are supported. 4.4 adds deferred and delayed messages for quorum queues. | [4.0.1 release notes](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.0.1) · [4.4 blog](https://www.rabbitmq.com/blog/2026/10/20/rabbitmq-4.4-release) · [Khepri roadmap](https://www.rabbitmq.com/blog/2025/09/01/6-khepri-default) |
| **NATS Server (JetStream)** | v2.15.3 (2026-11-11); v2.15.0 on 2026-09-17 | Apache-2.0 (CNCF). Synadia's April 2025 plan to withdraw NATS and relicense it under BUSL was **resolved in May 2025**: NATS stays in the CNCF under Apache-2.0. | Very light. Single Go binary. | JetStream gives persistence, KV and object store. Good for lightweight request/reply plus streams. | [releases](https://github.com/nats-io/nats-server/releases) · [CNCF statement](https://www.cncf.io/blog/2025/05/01/protecting-nats-and-the-integrity-of-open-source-cncfs-commitment-to-the-community/) |
| **Apicurio Registry** | 3.3.4 (2026-11-03) | Apache-2.0 | Medium (Quarkus/JVM). In-memory or SQL storage. | Multi-format registry (Avro, Protobuf, JSON Schema, OpenAPI, AsyncAPI, etc.) with a Confluent-compatible API. | [releases](https://github.com/Apicurio/apicurio-registry/releases) |
| **Confluent Schema Registry** 🚩 | v8.4.1 (tag; date unverified) | **Confluent Community License** (source-available, not OSI). Some listed modules are Apache-2.0. | Medium (JVM). | The de-facto reference API. The license forbids offering it as a competing SaaS. | [README (license section)](https://github.com/confluentinc/schema-registry/blob/master/README.md) |
| **Karapace** | 6.2.4 (2026-10-02) | Apache-2.0 | Light (Python). | Drop-in, API-compatible replacement for Schema Registry and the REST proxy. | [releases](https://github.com/Aiven-Open/karapace/releases) |
| **Kafbat UI** | v1.5.0 (2026-04-20) | Apache-2.0 | Light to medium (JVM). | Community fork of provectus kafka-ui. Free web UI for topics, consumers and schemas. | [releases](https://github.com/kafbat/kafka-ui/releases) |
| **AKHQ** | 0.29.0 (2026-11-16) | Apache-2.0 | Medium (JVM). | Kafka UI with schema-registry and Connect support. | [releases](https://github.com/tchiotludo/akhq/releases) |
| **Redpanda Console** 🚩 | v3.14.0 (2026-11-05) | BSL core. **SSO (OIDC) and RBAC are enterprise, behind a license key.** | Light (Go). | Works with Apache Kafka too. Enterprise features stop when the license expires. | [releases](https://github.com/redpanda-data/console/releases) · [licensing](https://docs.redpanda.com/current/get-started/licensing/overview) |
| **Debezium** | 3.7.1.Final (2026-11-06); 3.8.0.Alpha1 in progress | Apache-2.0 | Medium. Kafka Connect worker or Debezium Server. | **Outbox Event Router SMT** (`aggregatetype` → topic routing) gives a transactional outbox from Postgres. | [Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html) · [tags](https://github.com/debezium/debezium/tags) |
| **CloudEvents** | Spec v1.0.2 (2022-02-06). The Kafka binding on `main` is labelled 1.0.3-wip. | Apache-2.0 (CNCF graduated) | n/a | The Kafka protocol binding defines **binary** (`ce_` headers) and **structured** (JSON envelope) content modes, plus key mapping. | [releases](https://github.com/cloudevents/spec/releases) · [Kafka binding](https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/kafka-protocol-binding.md) |
| **AsyncAPI** | 3.1.0 (2026-01-31) | Apache-2.0 | n/a | Current spec for documenting Kafka, AMQP and NATS channels and operations. 3.0.0 dates from Dec 2023. | [spec releases](https://github.com/asyncapi/spec/releases) |

**Recommendation for our project.** Run **Kafka 4.4 as one KRaft node** (use the `apache/kafka-native` image to save RAM) with **Apicurio Registry 3.3** (Apache, and it also stores our OpenAPI, AsyncAPI and WSDL artifacts) and **Kafbat UI**. Wrap events as **CloudEvents (binary mode)**, publish them via the **Debezium outbox**, and document them in **AsyncAPI 3.1**. Share groups make a "work-queue" consumer for notifications possible without RabbitMQ. Add **RabbitMQ 4.4** only if an AMQP 1.0 demo is a requirement. Note Redpanda's BSL if it is chosen for lower RAM.

---

## 3. Workflow / orchestration (saga-style business process)

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Temporal** | Server v1.32.2 (2026-11-02; v1.32.0 on 2026-09-11). CLI v1.10.1 (2026-11-13). | **MIT** | Very light for dev. `temporal server start-dev` runs a single process on **SQLite** and keeps data in memory unless you pass `--db-filename`. Web UI on **:8233**. | Durable execution, so sagas with compensations, timers, signals and queries are code-first. **SDKs:** Go, Java 1.41.1, Python 1.36.1, TypeScript 1.25.0, .NET 1.22.0, Ruby 1.11.0 (all Nov 2026); PHP also exists (version unverified). The UI shows the event history and timeline, **not BPMN**. | [server releases](https://github.com/temporalio/temporal/releases) · [CLI `start-dev`](https://docs.temporal.io/cli/server) · [SDKs](https://docs.temporal.io/encyclopedia/temporal-sdks) |
| **Camunda 8** 🚩 | **8.10** (minor released 2026-10-13; patch 8.10.9 on 2026-11-05). Standard maintenance runs to 2028-04-11. | 🚩 Source under the **Camunda License v1** (source-available). **Binaries ship under the proprietary *Self-Managed Non-Production* license** (dev and test only); production needs Enterprise. This has applied since **8.6 (Oct 2024)**. Connector SDK and REST connector are Apache-2.0; Desktop Modeler is MIT. | **Laptop-friendly profiles:** the Docker Compose "lightweight" config (Orchestration Cluster + Connectors + **file-based H2**) or **Camunda 8 Run** (H2 default). The full profile (ES/OpenSearch, Identity/Keycloak, Web Modeler, Optimize) is heavy. Official RAM figures: unverified. | **Visual BPMN/DMN** (Desktop and Web Modeler), Operate (running instances drawn on BPMN), Tasklist (human tasks). Camunda says it grants free non-commercial licences to academic institutions (2024 blog). Confirm with Camunda before relying on it. | [licenses](https://docs.camunda.io/docs/reference/licenses/) · [licensing blog (8.6)](https://camunda.com/blog/2024/10/camunda-licensing-what-you-need-to-know/) · [Compose quickstart](https://docs.camunda.io/docs/self-managed/quickstart/developer-quickstart/docker-compose/) · [8.10 announcements](https://docs.camunda.io/docs/next/reference/announcements-release-notes/8100/8100-announcements/) |
| **Camunda 7 CE** 🚩 | **Final CE release 7.24.0 (Oct 2025); CE EOL Oct 2025.** No further CE releases or security patches. | Apache-2.0 (CE code) | Light (embedded Java engine). | Enterprise support runs to Apr 2030 according to Camunda's blog; the docs list a different end-of-maintenance date. The community fork is **Operaton** (Apache-2.0). | [C7 EOL forum post](https://forum.camunda.io/t/camunda-7-community-edition-october-2025/45277) · [C7 Enterprise extension](https://camunda.com/blog/2025/02/camunda-7-enterprise-end-of-life-extension/) |
| **Restate** 🚩 | v1.8.1 (2026-10-21; hotfix on 2026-11-02) | **BSL 1.1**: converts to Apache-2.0 4 years after each release. The additional use grant excludes managed-service resale. | Light. Single Rust binary with a built-in UI. | Durable execution and virtual objects, with a journal UI. SDK language list is unverified (TS, Java/Kotlin, Python, Go and Rust per vendor docs). | [LICENSE](https://github.com/restatedev/restate/blob/main/LICENSE) · [local dev](https://docs.restate.dev/develop/local_dev) |
| **Conductor OSS** (Orkes) | v3.33.1 (2026-11-12) | Apache-2.0 | Medium (JVM server plus persistence/queue backends). | JSON workflow DSL. The **UI renders the workflow as a visual diagram**. **Netflix/conductor is archived**: Netflix stopped maintaining it, and conductor-oss is the community continuation. | [conductor-oss](https://github.com/conductor-oss/conductor) · [Netflix repo notice](https://github.com/Netflix/conductor) |
| **Dapr Workflow** | Dapr v1.19.1 (2026-10-31) | Apache-2.0 (CNCF graduated) | Medium. Sidecar per service plus a state store and Dapr control-plane services. | **Workflow API stable since v1.15 (2025-02-27)** in .NET, Java, Python, Go and JS SDKs. Code-first. A separate Dapr dev dashboard exists. | [v1.15 announcement](https://blog.dapr.io/posts/2025/02/27/dapr-v1.15-is-now-available/) · [workflow overview](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-overview/) |
| **Apache Airflow** (not suitable) | 3.4.0 (2026-11-06) | Apache-2.0 | Heavy (scheduler, API server, DB, workers). | **Not a saga engine.** It is a batch and data-pipeline DAG scheduler. There is no per-business-instance durable state with compensations, signals or low-latency event triggers. It is designed for scheduled ETL, not request-driven transactions. | [releases](https://github.com/apache/airflow/releases) |

**Visual UI summary:** BPMN modelling and monitoring come from **Camunda 8** only. Conductor draws its JSON DSL as a diagram. Temporal, Restate and Dapr provide execution-history and timeline UIs, not process models.

**Recommendation for our project.** Use **Temporal (MIT)** as the saga orchestrator. It has the lightest dev server, SDKs for every language we use, and no licensing caveats. If the course grades **visual BPMN**, add **Camunda 8.10 "lightweight" (H2) or C8 Run** and state explicitly that it runs under the non-production license. Do **not** start on Camunda 7 CE (EOL).

---

## 4. Identity

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Keycloak** | **26.8.2 (2026-11-05)**; 26.8.0 on 2026-10-01 | Apache-2.0 (CNCF) | Sizing guide: "base memory usage for a Pod including caches of Realm data and 10,000 cached sessions is **1250 MB of RAM**" (production-style). `start-dev` on a laptop is lighter but has no official figure. | **Organizations supported since 26.0.0.** **Standard Token Exchange (RFC 8693) supported since 26.2.0**; 26.7 adds cross-domain token exchange via an Identity Assertion JWT grant (experimental) and delegation (preview). **DPoP supported since 26.4.0.** Optional **OAuth 2.1** client-policy profiles. **Keycloak as an authorization server for MCP** (guide added in 26.5). **OAuth Client ID Metadata Document** (experimental, 26.6), which matters for MCP CIMD. | [release notes](https://www.keycloak.org/docs/latest/release_notes/index.html) · [memory sizing](https://www.keycloak.org/high-availability/single-cluster/concepts-memory-and-cpu-sizing) |
| **OAuth 2.1** (spec) | **Still an Internet-Draft:** `draft-ietf-oauth-v2-1-17`, last updated 2026-10-30. WG milestone: submit to IESG by Dec 2026. | IETF | n/a | Not an RFC yet. MCP's authorization spec normatively references the OAuth 2.1 draft. | [datatracker](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/) |
| **Zitadel** 🚩 | v4.20.3 (2026-11-13) | **AGPL-3.0**, moved from Apache-2.0 (see the "Moving to AGPL 3" blog). LICENSING.md lists Apache and MIT exceptions for specific parts. | Light (Go plus Postgres). | Multi-tenant (organizations) and OIDC/SAML. A good alternative if AGPL is acceptable. | [LICENSE](https://github.com/zitadel/zitadel/blob/main/LICENSE) · [AGPL blog](https://zitadel.com/blog/apache-to-agpl) |
| **Authentik** | 2026.8.5 (2026-10-21) | MIT for the core. **`authentik/enterprise/` is under a separate enterprise license.** | Medium (Python/Go plus Postgres). | Flow-based IdP with OIDC, SAML and proxy outposts. | [LICENSE](https://github.com/goauthentik/authentik/blob/main/LICENSE) · [releases](https://github.com/goauthentik/authentik/releases) |

**Recommendation for our project.** Use **Keycloak 26.8** (Apache-2.0) as the single IdP. Model hospitals or clinics as **Organizations**. Have the gateway validate tokens via OIDC/JWKS. Use **Token Exchange** for service-to-service delegation (e.g. the Temporal worker calling the FHIR/SOAP service on behalf of a user). Turn on **DPoP** for the browser client as a security showcase. Keycloak can also act as the **authorization server for the MCP server**, so one IdP covers every protocol.

---

## 5. Observability

### 5.1 Components

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **OTel Collector** (core/contrib distributions) | v0.165.0 (2026-11-07) | Apache-2.0 | Light (Go). | OTLP in; fan-out to Prometheus, Tempo/Jaeger and Loki. Still on 0.x versioning. | [releases](https://github.com/open-telemetry/opentelemetry-collector-releases/releases) |
| **grafana/otel-lgtm** (all-in-one) | v0.41.0 (2026-11-13) | Apache-2.0 (image repo). Bundled Grafana, Loki, Tempo and Pyroscope are AGPL. | One container. The README raises Apple Container's 1 GB default to **2 GB** because 1 GB "is insufficient for the stack". | Bundles the **OTel Collector, Prometheus, Tempo, Loki, Pyroscope and Grafana**. "Intended for development, demo, and testing environments." | [README](https://github.com/grafana/docker-otel-lgtm) |
| **Grafana** 🚩 | v13.3.1 (2026-11-10) | AGPL-3.0 | Light to medium. | Dashboards. AGPL obligations apply only if you modify it and serve it to others. | [releases](https://github.com/grafana/grafana/releases) |
| **Loki** 🚩 | v3.7.10 (2026-11-13) | AGPL-3.0 | Light (single-binary mode). | Logs. | [releases](https://github.com/grafana/loki/releases) |
| **Tempo** 🚩 | v3.1.1 (2026-10-21); 3.0.0 on 2026-05-28 | AGPL-3.0 | Light to medium. | Traces (TraceQL). | [releases](https://github.com/grafana/tempo/releases) |
| **Mimir** 🚩 | 3.2.5 (2026-11-13); 3.0.0 on 2025-10-31 | AGPL-3.0 | Heavy for a laptop. | Long-term metrics. Overkill for us; Prometheus is enough. | [releases](https://github.com/grafana/mimir/releases) |
| **Prometheus** | v3.16.0 (2026-11-05); 3.0 on 2024-11-14 | Apache-2.0 | Light. | Native OTLP ingestion (3.x). | [releases](https://github.com/prometheus/prometheus/releases) |
| **Jaeger v2** | v2.23.0 (2026-11-05) | Apache-2.0 | Light. Single binary with an OTLP receiver. | "**Jaeger v2, released in November 2024, is built on the OpenTelemetry Collector framework.**" **Jaeger v1 reached EOL on 2025-12-31.** | [docs](https://www.jaegertracing.io/docs/latest/) · [download / EOL note](https://www.jaegertracing.io/download/) |
| **Pyroscope** 🚩 | v2.4.3 (2026-11-03) | AGPL-3.0 | Light to medium. | Continuous profiling. Java is the only OTel SDK with profiles in development. | [releases](https://github.com/grafana/pyroscope/releases) |
| **Grafana Alloy** | v1.22.0 (2026-11-13) | Apache-2.0 | Light. | An OTel-Collector-based Grafana agent (an alternative to a vanilla Collector). | [releases](https://github.com/grafana/alloy/releases) |

### 5.2 OpenTelemetry signal stability per language (from opentelemetry.io/status, 2026-11-17)

| Language | Traces | Metrics | Logs | Latest SDK release |
|---|---|---|---|---|
| Java | Stable | Stable | Stable (profiles: Development) | v1.68.0 (2026-11-06) |
| C# / .NET | Stable | Stable | Stable | core-1.21.0 (2026-11-11) |
| Go | Stable | Stable | **Release candidate** | v1.47.0 (2026-10-02) |
| Python | Stable | Stable | **Development** | v1.45.2 (2026-10-29) |
| JavaScript / Node | Stable | Stable | **Development** | stable packages v3.1.1 (2026-11-09); experimental 0.301.x |
| Rust | **Beta** | Stable | Stable | opentelemetry 0.33.1 (2026-10-09) |

**GenAI / LLM semantic conventions.** These are still at **Development** status. They have **moved out of the core repo** (core semconv is at v1.45.0, 2026-11-02) into a new repository, **`open-telemetry/semantic-conventions-genai`** (created May 2026). It covers GenAI client spans, metrics and events, provider-specific conventions, and **MCP conventions** (also Development). In addition, MCP spec 2026-07-28 standardises W3C `traceparent`/`tracestate`/`baggage` propagation in `_meta` (SEP-414). Sources: [status page](https://opentelemetry.io/status/) · [genai repo](https://github.com/open-telemetry/semantic-conventions-genai) · [moved notice](https://opentelemetry.io/docs/specs/semconv/gen-ai/)

**Recommendation for our project.** Use **one `grafana/otel-lgtm` container** for dev (about 2 GB+ RAM). Every service exports OTLP to it. Use Jaeger v2 only if a "pure CNCF" trace UI is wanted. Use GenAI and MCP semconv attributes for the AI/MCP spans but label them "Development" in the report. Expect log signals in Python and Node to be less mature than in Java or .NET.

---

## 6. Data stores

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **PostgreSQL 18** | **18.7 (2026-11-12)**. 18.0 released 2025-09-25; supported until 2030-11-14. **PG 19 is at RC2 (2026-11-12), not GA yet.** | PostgreSQL License (permissive) | Light. | **Asynchronous I/O subsystem** (`io_method`), **`uuidv7()`**, virtual generated columns, OAuth 2.0 authentication for SSO. | [PG 18 release](https://www.postgresql.org/about/news/postgresql-18-released-3142/) · [versioning](https://www.postgresql.org/support/versioning/) |
| **TimescaleDB** 🚩 | 2.32.0 (2026-11-12) | Two editions. **Apache-2 Edition** vs **Community Edition** (Timescale License, the default in Tiger Data images). **Columnstore/compression and continuous aggregates are Community-only.** | Light (Postgres extension). | Hypertables for vitals and IoT time series. `SHOW timescaledb.license` tells you which edition you have. | [editions](https://docs.tigerdata.com/about/latest/timescaledb-editions/) · [releases](https://github.com/timescale/timescaledb/releases) |
| **MongoDB** 🚩 | **9.0** (GA announced 2026-09-29); patch tag r9.0.8 (2026-11-11). Previous: 8.3 and 8.0. | **SSPL v1** (Community Server; not OSI) | Medium. | Document store. Use only if a document model is required. | [release notes](https://www.mongodb.com/docs/manual/release-notes/) · [LICENSE-Community](https://github.com/mongodb/mongo/blob/master/LICENSE-Community.txt) |
| **Redis 8** 🚩 | 8.10.3 (2026-10-26); 8.10.0 on 2026-07-29; 8.0 on 2025-05-02 | Since Redis 8 you choose **RSALv2, SSPLv1 or AGPLv3**. AGPL is the OSI option. | Light. | Cache, streams, vector sets. | [licenses](https://redis.io/legal/licenses/) · [releases](https://github.com/redis/redis/releases) |
| **Valkey** | **9.1.3** (2026-10-26); 9.1.0 on 2026-05-19; 9.0.0 on 2025-10-21. 8.1.x and 8.0.x are still patched. | **BSD-3-Clause** (Linux Foundation) | Light. | Drop-in Redis-protocol cache with no licensing caveats. | [releases](https://github.com/valkey-io/valkey/releases) · [COPYING](https://github.com/valkey-io/valkey/blob/unstable/COPYING) |
| **pgvector** | 0.8.7 (2026-10-01). The next release drops PG 13 and 14. | PostgreSQL License | Negligible (extension). | HNSW and IVFFlat vector indexes inside Postgres, so RAG needs no extra service. | [CHANGELOG](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md) |
| **Qdrant** | v1.20.2 (2026-11-16) | Apache-2.0 | Light to medium (Rust). | Dedicated vector DB with filtering and hybrid search. | [releases](https://github.com/qdrant/qdrant/releases) |

**Recommendation for our project.** Standardise on **PostgreSQL 18** (using `uuidv7()` keys) with **pgvector 0.8.7** for embeddings. One engine covers relational, vector and (optionally) **TimescaleDB** for vitals, but say which TimescaleDB edition you use. Use **Valkey 9.1** (BSD) rather than Redis for cache and rate-limit storage. Avoid MongoDB unless a document model is a deliberate polyglot-persistence showcase, and note SSPL if you use it.

---

## 7. AI runtime, MCP & A2A

### 7.1 Model serving & models

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Ollama** | v0.40.16 (2026-11-09); v0.40.0 on 2026-09-25 | MIT | Model-dependent. CPU or GPU, GGUF quantised. | **OpenAI-compatible** `/v1/chat/completions`, `/v1/responses`, `/v1/embeddings`. **Anthropic-compatible** "subset of the Anthropic Messages API" (`/v1/messages`), usable by Anthropic SDKs and tools. | [OpenAI compat](https://docs.ollama.com/api/openai-compatibility) · [Anthropic compat](https://docs.ollama.com/api/anthropic-compatibility) |
| **MedGemma 1.5 4B** 🚩 | Released 2026-01-13 (Google Research blog). Ollama tag `medgemma1.5:4b` (Q4) is **3.3 GB**. The 27B checkpoints remain MedGemma 1.0 (`medgemma:27b`, 17 GB). | **Health AI Developer Foundations terms of use**, not OSI | 4B Q4 fits in 8–16 GB RAM. | Medical text and image model (Gemma 3-based). The model card says it is "not intended to be used without appropriate validation, adaptation, and/or making meaningful modification". It is a **non-clinical demo only**. | [Google Research blog](https://research.google/blog/next-generation-medical-image-interpretation-with-medgemma-15-and-medical-speech-to-text-with-medasr/) · [model card](https://developers.google.com/health-ai-developer-foundations/medgemma/model-card) · [Ollama](https://ollama.com/library/medgemma1.5) |
| **Gemma 4** | Ollama `gemma4`: E2B 4.6 GB, **E4B 6.6 GB (default)**, 12B 7.7 GB, 26B (MoE) 16 GB, 31B 19 GB. Release date per secondary sources: 2026-04-02 (unverified). | **Apache-2.0** (HF model card) | E2B/E4B for 8–16 GB laptops. | General multimodal model with tool calling. | [Ollama tags](https://ollama.com/library/gemma4/tags) · [HF card](https://huggingface.co/google/gemma-4-E4B-it) |
| **Qwen3.5** | Ollama `qwen3.5`: 0.8B 1.2 GB, 2B 2.7 GB, **4B 3.3 GB**, **9B 6.6 GB**, 27B 17 GB… | Apache-2.0 (HF card) | 4B or 9B on 8–16 GB. | Strong at tool and function calling for agent/MCP demos. | [Ollama tags](https://ollama.com/library/qwen3.5/tags) · [HF card](https://huggingface.co/Qwen/Qwen3.5-4B) |
| Embeddings | `embeddinggemma` (300M), `qwen3-embedding`, `nomic-embed-text` in the Ollama library | per model | Small. | Use with pgvector for RAG over clinical guidelines. | [Ollama library](https://ollama.com/library/embeddinggemma) |
| **LiteLLM** 🚩 | v1.108.10 (2026-11-16) | MIT, except the `enterprise/` directory (separate license) | Light (Python proxy). | OpenAI-format gateway in front of Ollama or cloud LLMs, with budgets and keys. ⚠️ **PyPI 1.82.7 and 1.82.8 were backdoored (2026-03-24, TeamPCP)**. Pin versions and hashes or use the Docker image. | [LICENSE](https://github.com/BerriAI/litellm/blob/main/LICENSE) · [incident](https://www.bleepingcomputer.com/news/security/popular-litellm-pypi-package-compromised-in-teampcp-supply-chain-attack/) |
| **vLLM** | v0.34.0 (2026-11-16) | Apache-2.0 | **GPU-oriented.** A CPU backend exists but is not practical on a student laptop. | High-throughput serving (PagedAttention) with an OpenAI-compatible server. | [releases](https://github.com/vllm-project/vllm/releases) · [CPU install](https://docs.vllm.ai/en/latest/getting_started/installation/cpu.html) |

### 7.2 Model Context Protocol (MCP)

| Item | Latest (date) | License / governance | Notes | Sources |
|---|---|---|---|---|
| **Spec revision** | **2026-07-28 (latest)**. Previous revisions: 2025-11-25, 2025-06-18, 2025-03-26. | Spec is being relicensed from MIT to **Apache-2.0** (docs CC-BY-4.0). **Governance:** MCP is a founding project of the **Agentic AI Foundation (AAIF)**, a Linux Foundation directed fund announced 2025-12-09, alongside goose and AGENTS.md. | **Breaking:** no `initialize` handshake (protocol version and capabilities travel in `_meta` on every request); new `server/discover`; **no protocol sessions / `Mcp-Session-Id`**; `subscriptions/listen` replaces GET streams and resource subscribe; **Multi Round-Trip Requests** replace server-initiated sampling and elicitation requests; Tasks moved to the `io.modelcontextprotocol/tasks` extension; SSE resumability removed; required `Mcp-Method`/`Mcp-Name` headers; `ttlMs`/`cacheScope` caching hints; OTel trace-context in `_meta`. | [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) · [AAIF coverage](https://workos.com/blog/the-linux-foundation-launches-the-aaif) |
| **Deprecations** | Lifecycle policy SEP-2596 | — | Deprecated in 2026-07-28: **Roots, Sampling, Logging, Dynamic Client Registration** (move to Client ID Metadata Documents). Earliest removal is the first revision on or after 2027-07-28. **HTTP+SSE transport deprecated since 2025-03-26** in favour of Streamable HTTP. | [deprecated features](https://modelcontextprotocol.io/specification/2026-07-28/deprecated) |
| **Transports** | stdio and **Streamable HTTP** | — | Streamable HTTP: "each message is an HTTP POST to a single MCP endpoint; replies arrive as a JSON object or a request-scoped SSE stream". | [transports](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) |
| **Authorization** | 2026-07-28 | — | A protected MCP server is an **OAuth 2.1 resource server**. It uses RFC 9728 Protected Resource Metadata, RFC 8707 resource indicators, RFC 8414 AS metadata, RFC 9207 `iss` validation (now required when present), and Client ID Metadata Documents (preferred over DCR). | [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) |
| **MCP Inspector** | 2.15.0 (2026-11-12); legacy 1.0.5 (2026-11-11) | — | Interactive test client for servers. | [releases](https://github.com/modelcontextprotocol/inspector/releases) |
| **MCP Registry** | Server v1.8.9 (2026-11-10). API: **preview** since 2025-09-08, API freeze v0.1 since 2025-10-24. GA status unverified. | — | Public metadata registry for MCP servers. | [README](https://github.com/modelcontextprotocol/registry) |
| **A2A (Agent2Agent)** | **v1.0.1 (2026-05-28)**; v1.0.0 on 2026-03-12 | Apache-2.0; **Linux Foundation** project (contributed by Google) | Agent Cards for discovery; JSON-RPC 2.0 over HTTP(S) plus streaming and push. Complements MCP (agent↔agent versus agent↔tool). | [README](https://github.com/a2aproject/A2A) · [releases](https://github.com/a2aproject/A2A/releases) |

**Official MCP SDKs** (tiers from modelcontextprotocol.io/docs/sdk; versions from GitHub Releases)

| SDK | Tier | Latest (date) | 2026-07-28 support |
|---|---|---|---|
| TypeScript | 1 | v2.4.0 (2026-10-23); legacy 1.32.2 | Yes (release notes reference 2026-07-28 rules) |
| Python | 1 | v2.3.0 (2026-10-02); v1.30.0 maintenance | Yes (release notes) |
| C# | 1 | v2.4.0 (2026-11-07); v1.4.2 maintenance | Code references found; confirm in docs |
| Go | 1 | v1.8.0 (2026-09-14) | Yes: "2026-07-28 remains the newest version the SDK negotiates" |
| Rust (`rmcp`) | 1 | rmcp-v3.10.0 (2026-11-12) | Code references found; confirm |
| Ruby | 1 | v1.10.0 (2026-11-11) | Code references found; confirm |
| Java | 2 | v2.2.0 (2026-11-16); 1.1.x and 0.18.x maintenance | Yes: v2.2.0 "adds support for the 2026-07-28 … revision" |
| Swift | 3 | 0.12.1 (2026-05-07) | Unverified |
| PHP | 3 | v0.10.0 (2026-11-10) | Yes (release notes) |
| Kotlin | 3 | 0.16.0 (2026-10-27) | Code references found; confirm |

**Recommendation for our project.** Run **Ollama 0.40** in Compose. Use **qwen3.5:4b / 9b** or **gemma4:e4b** for agentic tool calls, **medgemma1.5:4b** for the medical-summary demo (clearly labelled non-clinical, HAI-DEF terms), and `embeddinggemma` with pgvector for RAG. Point all services at the OpenAI-compatible endpoint, optionally behind LiteLLM (pinned). Build the MCP server with the **TypeScript v2 or Python v2 SDK** targeting **spec 2026-07-28 over Streamable HTTP**, protected as an **OAuth 2.1 resource server by Keycloak**. Test it with MCP Inspector 2.x, and don't rely on Sampling or Roots (deprecated). Mention A2A 1.0 only as future work.

---

## 8. Dev / deploy / quality tooling

| Item | Latest stable (date) | License | Laptop footprint | Capability notes | Sources |
|---|---|---|---|---|---|
| **Docker Compose** | **v5.7.2 (2026-11-17)**. v5.0.0 (2025-12-02) made Compose usable as an SDK and **removed the internal builder (builds delegate to Docker Bake)**. Versions 3 and 4 were skipped to avoid confusion with legacy file-format versions. | Apache-2.0 | — | Compose Spec features we rely on: `profiles`; **`develop.watch`** (`sync`, `rebuild`, `sync+restart`, `sync+exec`; needs Compose ≥ 2.22.0); **`include`** (≥ 2.20.3); `depends_on: {condition: service_healthy}` with `healthcheck`. | [v5.0.0 release](https://github.com/docker/compose/releases/tag/v5.0.0) · [watch](https://docs.docker.com/compose/how-tos/file-watch/) · [include](https://docs.docker.com/compose/how-tos/multiple-compose-files/include/) |
| **Docker Desktop (Windows / WSL2)** | 4.99.0 (2026-11-09) | Docker subscription terms. Free tier for personal, education and small business (terms not re-verified here). | With the WSL2 backend, limits come from `.wslconfig`. Defaults: **memory = 50% of host RAM**, **swap = 25% of memory**, **processors = all logical CPUs**. | Resource Saver mode. Desktop also ships an MCP Catalog/Toolkit (beta). | [release notes](https://docs.docker.com/desktop/release-notes/) · [WSL config](https://learn.microsoft.com/en-us/windows/wsl/wsl-config) |
| **kind** | v0.33.0 (2026-08-26) | Apache-2.0 | Medium (K8s nodes as containers). | Upstream conformant K8s. Best for CI. | [releases](https://github.com/kubernetes-sigs/kind/releases) |
| **k3d** | v5.9.0 (2026-06-02) | MIT | **Lightest** (k3s in Docker). | Built-in registry and load balancer. Good for a 16 GB laptop. k3s itself is at v1.37.2+k3s1. | [releases](https://github.com/k3d-io/k3d/releases) · [k3s](https://github.com/k3s-io/k3s/releases) |
| **minikube** | v1.39.0 (2026-09-02) | Apache-2.0 | Medium to heavy (VM or Docker driver). | Many addons and drivers. Kubernetes upstream is at v1.37.2 (2026-10-28). | [releases](https://github.com/kubernetes/minikube/releases) |
| **Helm 4** | **v4.3.2 (2026-11-13)**. Helm 4 GA was 2025-11-12. | Apache-2.0 | — | Wasm-based plugin system, server-side apply, post-renderers as plugins. 🚩 **Helm 3: 3.22 is the final feature release, with security patches only until 2027-02-10.** | [Helm 4 released](https://helm.sh/blog/helm-4-released/) · [Helm 3 EOL](https://helm.sh/blog/helm-v3-end-of-life) |
| **Tilt** | v0.37.9 (2026-11-14) | Apache-2.0 | Light. | Live-update inner loop for K8s and Compose. | [releases](https://github.com/tilt-dev/tilt/releases) |
| **Testcontainers** | Java 2.0.5 (2026-04-20) · Go v0.45.0 (2026-11-05) · .NET 4.17.0 (2026-11-16) · Node 12.2.1 (2026-10-13) · Python 4.15.0 (2026-07-24) | MIT (Java); others per repo | Needs a Docker daemon. | testcontainers.com also lists Rust, Haskell, Ruby, Clojure, Elixir, Scala and PHP. Modules exist for Kafka, Postgres, Keycloak and others. | [testcontainers.com](https://testcontainers.com/) |
| **Pact** | pact-js v17.1.4 (2026-09-07); **pact-protobuf-plugin v0.8.1** (2026-10-05) | MIT | Light. | Consumer-driven contracts for HTTP and **message (async) pacts**. The protobuf plugin covers **gRPC/protobuf** contracts via the Pact V4 plugin framework. | [protobuf plugin](https://github.com/pactflow/pact-protobuf-plugin) · [pact-js](https://github.com/pact-foundation/pact-js) |
| **k6** 🚩 | **v2.4.0 (2026-11-12)**; v2.0.0 on 2026-05-11 (deprecated APIs removed). The v1.8.x line is still patched. | **AGPL-3.0** | Light (Go). | `k6/net/grpc` (unary and streaming). `k6/websockets` (the `experimental/websockets` module is deprecated). The v2 OTel output uses `K6_OTEL_EXPORTER_PROTOCOL`. | [v2.0.0 notes](https://grafana.com/docs/k6/latest/release-notes/v2.0.0/) · [gRPC](https://grafana.com/docs/k6/latest/javascript-api/k6-net-grpc/) · [websockets](https://grafana.com/docs/k6/latest/javascript-api/k6-websockets/) |
| **Playwright** | v1.65.1 (2026-11-13) | Apache-2.0 | Medium (browsers). | E2E tests for the web client. | [releases](https://github.com/microsoft/playwright/releases) |
| **Schemathesis** | v4.33.4 (2026-11-12) | MIT | Light (Python). | Property-based fuzzing from OpenAPI (and GraphQL) schemas. | [releases](https://github.com/schemathesis/schemathesis/releases) |
| **SoapUI Open Source** | 5.10.0 (2026-06-02) | EUPL-1.1 | Medium (Java desktop). | Still maintained for SOAP/WSDL testing. **ReadyAPI** is SmartBear's commercial product. | [releases](https://github.com/SmartBear/soapui/releases) |
| **Trivy** 🚩 | v0.76.2 (2026-11-05) | Apache-2.0 | Light. | Image, IaC and SBOM scanning. ⚠️ **2026-03-19 compromise** (malicious v0.69.4; 76 of 77 trivy-action tags re-pointed; CVE-2026-33634). **Pin actions to full commit SHAs.** | [Aqua advisory](https://www.aquasec.com/blog/trivy-supply-chain-attack/) · [releases](https://github.com/aquasecurity/trivy/releases) |
| **Syft** | v1.57.2 (2026-11-16) | Apache-2.0 | Light. | SBOM generation (SPDX, CycloneDX). | [releases](https://github.com/anchore/syft/releases) |
| **Cosign** | v3.1.4 (2026-10-20); v2.6.x maintenance | Apache-2.0 | Light. | Keyless signing and attestation of images and SBOMs. | [releases](https://github.com/sigstore/cosign/releases) |
| **GitHub Actions** | n/a (SaaS) | Proprietary SaaS | — | Hosted-runner prices fell by **up to 39% on 2026-01-01**. The proposed **$0.002/min self-hosted platform fee was postponed** in Dec 2025; current status is unverified. Free for public repos. | [GitHub pricing changes](https://resources.github.com/actions/2026-pricing-changes-for-github-actions/) |
| **Renovate** 🚩 | 44.249.2 (2026-11-17) | **AGPL-3.0** (self-hosted CLI); the Mend-hosted app is free | Light. | Dependency-update PRs with digest pinning (pairs with the Trivy lesson). | [releases](https://github.com/renovatebot/renovate/releases) |
| **pre-commit** | v4.7.0 (2026-10-13) | MIT | — | Git hook framework. | [releases](https://github.com/pre-commit/pre-commit/releases) |
| **commitlint / Commitizen** | commitlint v21.2.4 (2026-10-18) · Commitizen v4.19.3 (2026-10-24) | MIT / MIT | — | Conventional Commits enforcement, changelog and version bumping. | [commitlint](https://github.com/conventional-changelog/commitlint/releases) · [commitizen](https://github.com/commitizen-tools/commitizen/releases) |

**Recommendation for our project.**
- **Compose:** Use Compose v5 as the primary runtime. Put heavy extras (Camunda full profile, AKHQ, Jaeger) behind `profiles`, and use `develop.watch` for the inner loop, `include` per bounded context, and `depends_on: service_healthy` everywhere.
- **Laptop RAM:** On 16 GB Windows laptops, set `.wslconfig` `memory=10–12GB` explicitly; the default is half of host RAM.
- **Kubernetes:** Use **k3d plus Helm 4**, not Helm 3, which reaches EOL.
- **Testing:** Testcontainers, Pact (HTTP, message and protobuf), Schemathesis, SoapUI OS, k6 (gRPC and WebSocket) and Playwright.
- **CI:** In GitHub Actions run Trivy, Syft and Cosign, with **every action pinned by SHA**, plus pre-commit and commitlint.

---

### Re-verification checklist (items marked unverified above)
- Gateways: KrakenD CE GraphQL adapter; gRPC-Web support in Tyk OSS and Spring Cloud Gateway; Connect protocol in Envoy Gateway.
- Confluent Schema Registry 8.4.1 release date.
- Temporal PHP SDK version; Restate SDK language list; Camunda academic licence terms and official laptop RAM figures.
- Gemma 4 release date; Swift MCP SDK support for 2026-07-28; MCP Registry GA status.
- GitHub self-hosted runner fee status; Docker Desktop licence terms.
- PostgreSQL 19 GA date: it was at RC2 on 2026-11-12, so re-check before submission.
