# Décisions d'architecture (ADR) — Nabd

Les décisions sont consignées au format **MADR 4** [MADR4], [ADR-NYGARD] : contexte, options envisagées, décision,
conséquences, sources. Les clés entre crochets renvoient à la bibliographie
[`docs/research/04-architecture-references.md`](../research/04-architecture-references.md). Les mentions
« R1 … R21 » renvoient aux arbitrages pris pendant la réalisation ; la table en fin de page indique où chacun est
consigné.

## Décisions de plateforme

| N° | Décision | Alternatives écartées | Arbitrages |
|---|---|---|---|
| [0001](0001-microservices-evenementiels-et-mediation-aux-frontieres.md) | Microservices orientés événements avec médiation aux frontières (approche B) | ESB central, chorégraphie pure | — |
| [0002](0002-repartition-polyglotte.md) | Répartition polyglotte : un langage par service, chacun justifié | Langage unique, polyglotte libre | — |
| [0003](0003-contrats-d-abord.md) | Contrats d'abord pour toutes les interfaces | Code d'abord, Pact | R5, R7, R9, R18, R20, R21 |
| [0004](0004-temporal-pour-l-orchestration.md) | Temporal pour l'orchestration, BPMN pour le modèle | Camunda 8, Conductor, saga artisanale | — |
| [0005](0005-kafka-comme-bus-d-evenements.md) | Apache Kafka comme bus d'événements | RabbitMQ, NATS, Redpanda | — |
| [0006](0006-apisix-comme-passerelle.md) | Apache APISIX comme API Gateway | Envoy, Kong OSS, KrakenD, Traefik | R2, R3 |
| [0007](0007-fhir-r5-modele-canonique.md) | HL7 FHIR R5 comme modèle canonique de la médiation | Point à point, modèle maison | R8 |
| [0008](0008-cloudevents-mode-binaire.md) | Événements CloudEvents 1.0, mode binaire | Enveloppe maison, mode structuré | — |
| [0009](0009-keycloak-echange-de-jeton-et-audience-par-ressource.md) | Keycloak, échange de jeton et audience par ressource | Clés d'API, relais de jeton, compte tout-puissant | R2, R4, R6, R19 |
| [0010](0010-place-de-l-ia-et-garde-fous.md) | Place de l'IA et garde-fous : jamais dans le chemin d'une alerte | Pas d'IA, IA décisionnelle | R21 |
| [0011](0011-serveur-mcp-sans-etat.md) | Serveur MCP sans état, façade au-dessus de la passerelle | stdio, HTTP+SSE à sessions, accès direct aux bases | R19 |
| [0012](0012-une-base-par-service-sur-une-instance-postgresql.md) | Une base par service sur une seule instance PostgreSQL | Base partagée, un serveur par service | — |
| [0013](0013-saga-et-securite-du-patient.md) | Règles de saga orientées sécurité du patient | Saga symétrique, aucune compensation | R10, R14, R14b, R15, R16, R17 |
| [0014](0014-une-urgence-n-est-jamais-refusee.md) | Une urgence n'est jamais refusée : sémantique de couverture | Erreurs partout, vérification sautée | R5, R11, R18 |

## Décisions propres à un service

Elles restent à côté du code qu'elles expliquent.

| Service | ADR |
|---|---|
| `cnam-soap` | [001 — JAXB généré depuis `cnam.xsd`, WSDL publié à l'identique](../../services/cnam-soap/docs/adr-001-contrat-wsdl-jaxb-et-publication-a-l-identique.md) · [002 — WS-Security, `PasswordText` réservé à la passerelle](../../services/cnam-soap/docs/adr-002-ws-security-passwordtext-pour-la-passerelle.md) · [003 — Signature XMLDSig et clé de démonstration](../../services/cnam-soap/docs/adr-003-signature-xmldsig-et-cle-de-demonstration.md) · [004 — Règles de liquidation et fautes métier](../../services/cnam-soap/docs/adr-004-regles-de-liquidation-et-fautes.md) · [005 — Persistance, plafond dérivé, jeu de données](../../services/cnam-soap/docs/adr-005-persistance-plafond-derive-et-jeu-de-donnees.md) |
| `patient-portal` | [001 — Structure hexagonale en trois projets](../../services/patient-portal/docs/adr-001-structure-hexagonale.md) · [002 — Image d'exécution](../../services/patient-portal/docs/adr-002-image-conteneur.md) · [003 — Idempotence transactionnelle des POST](../../services/patient-portal/docs/adr-003-idempotence-transactionnelle.md) · [004 — Validation par les schémas du contrat](../../services/patient-portal/docs/adr-004-validation-par-le-contrat.md) |
| `clinical-dashboard` | [001 — Client Kafka `@platformatic/kafka`](../../services/clinical-dashboard/docs/adr-001-kafka-client.md) |
| `telemetry` | [001 — Moteur de règles par épisode](../../services/telemetry/docs/adr-001-moteur-de-regles-par-episode.md) · [002 — Session de capteur résiliente](../../services/telemetry/docs/adr-002-session-capteur-resiliente.md) · [003 — Outbox transactionnelle des alertes](../../services/telemetry/docs/adr-003-outbox-transactionnelle-des-alertes.md) |
| `device-simulator` | [001 — Scénarios reproductibles](../../services/device-simulator/docs/adr-001-scenarios-reproductibles.md) |
| `integration-hub` | [001 — Spring Boot 4.1 + Apache Camel 4.22](../../services/integration-hub/docs/adr-001-framework.md) · [002 — Modèle canonique FHIR R5 et traducteurs](../../services/integration-hub/docs/adr-002-modele-canonique.md) · [003 — Résilience de l'appel CNAM et lettres mortes](../../services/integration-hub/docs/adr-003-resilience-et-lettres-mortes.md) |
| `care-orchestrator` | [001 — Saga orchestrée par Temporal, modélisée en BPMN](../../services/care-orchestrator/docs/adr-001-saga-orchestree-temporal.md) · [002 — Démarrage exactement une fois et idempotence](../../services/care-orchestrator/docs/adr-002-demarrage-exactement-une-fois-et-idempotence.md) · [003 — Politique de dégradation](../../services/care-orchestrator/docs/adr-003-politique-de-degradation.md) · [004 — Alertes périmées et versions du workflow](../../services/care-orchestrator/docs/adr-004-alertes-perimees-et-versions-du-workflow.md) |
| `ai-copilot` | [001 — Client Kafka confluent-kafka](../../services/ai-copilot/docs/adr-001-kafka-client.md) · [002 — Port `LlmProvider` et repli déterministe](../../services/ai-copilot/docs/adr-002-port-llm-et-repli.md) · [003 — Détection d'anomalies en flux](../../services/ai-copilot/docs/adr-003-detection-anomalies.md) |
| `mcp-server` | [001 — SDK MCP v2, transport sans état, autorisation](../../services/mcp-server/docs/adr-001-sdk-et-autorisation.md) |
| `web` | [001 — Client GraphQL urql et SSE](../../web/docs/adr-001-client-graphql-urql-sse.md) · [002 — Constantes en direct : gRPC-Web et uPlot](../../web/docs/adr-002-flux-constantes-grpc-web-uplot.md) · [003 — Configuration à l'exécution et code généré](../../web/docs/adr-003-configuration-execution-et-code-genere.md) |

## Arbitrages R1 à R21

| Arbitrage | Objet | Consigné dans |
|---|---|---|
| R1 | Réalisation des services en parallèle, un arbre de travail git par service | Organisation du projet (arc42 §2) |
| R2 | JWT revalidé par chaque service d'API ; `cnam-soap` en WS-Security seul | ADR-0006, ADR-0009 |
| R3 | Démonstration JSON→SOAP : `svc-gateway` en `PasswordText` sur le réseau interne | ADR-0006, `cnam-soap` ADR-002 |
| R4 | Clé de signature de test pour les tests de contrat, jamais dans Compose | ADR-0009 |
| R5 | `TO_REGULARIZE` partout, `A_REGULARISER` en SOAP/XSD seulement | ADR-0003, ADR-0014 |
| R6 | Rôle realm `service` pour les comptes `svc-*` | ADR-0009 |
| R7 | Contrats OpenAPI pour toutes les API HTTP inter-services | ADR-0003 |
| R8 | `Money` FHIR en TND décimal ; millimes entiers ailleurs | ADR-0007 |
| R9 | Une orthographe par concept dans tous les contrats | ADR-0003 |
| R10 | Règle de démarrage du workflow selon le risque et le type d'alerte | ADR-0013 |
| R11 | Un résultat de couverture n'est jamais une erreur gRPC | ADR-0014 |
| R12 | Branche plateforme fusionnée avant sa revue | Organisation du projet (arc42 §2) |
| R13 | Pas de conteneurs pendant la réalisation : tests locaux seulement | arc42 §2 et §11 |
| R14, R14b | Compensation uniquement sur décision clinique | ADR-0013 |
| R15 | File de lettres mortes après 3 tentatives, rejeu par l'opérateur | ADR-0013 |
| R16 | Réessais durables des étapes de soins, jamais d'abandon silencieux | ADR-0013 |
| R17 | Boîte d'envoi ordonnée interne au workflow | ADR-0013 |
| R18 | Droits fermés = réponse, pas faute ; le contrat l'emporte | ADR-0003, ADR-0014 |
| R19 | `mcp-server` n'accepte que les jetons émis pour lui | ADR-0009, ADR-0011 |
| R20 | Événement `appointment.rescheduled` | ADR-0003 |
| R21 | Pré-alertes IA exposées dans le SDL GraphQL | ADR-0003, ADR-0010 |
