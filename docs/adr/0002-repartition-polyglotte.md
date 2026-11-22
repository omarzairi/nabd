---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0002 — Répartition polyglotte : un langage par service, chacun justifié

## Contexte et problème

Le projet veut démontrer l'interopérabilité entre systèmes hétérogènes. Un seul langage partout cacherait le
problème réel (des équipes et des éditeurs différents) ; trop de langages sans raison serait gratuit. Il faut une
règle d'attribution défendable à l'oral.

## Options envisagées

1. **Un langage unique** (par exemple Java partout) : simple à maintenir, mais l'interopérabilité n'est plus
   démontrée et certaines piles seraient de second choix (GraphQL, IoT embarqué, IA).
2. **Polyglotte libre** : chaque service choisit sans contrainte — risque d'incohérence des pratiques.
3. **Polyglotte gouverné** : un langage par service, choisi pour la maturité de son écosystème sur **le protocole
   du service**, avec les mêmes conventions transverses partout.

## Décision

Option 3. Répartition (spécification §4) :

| Service | Langage / socle | Raison |
|---|---|---|
| `cnam-soap` | Java 25, Spring Boot 4.1, Spring-WS, WSS4J | Écosystème SOAP / WS-Security le plus mûr ; profil réaliste d'un système institutionnel |
| `patient-portal` | C# / .NET 10, ASP.NET Core Minimal APIs, EF Core | OpenAPI 3.1 natif, référence des SI d'entreprise |
| `clinical-dashboard` | TypeScript, Node.js, GraphQL Yoga | Écosystème GraphQL le plus riche, même langage que le client Web |
| `telemetry` | Go 1.27, grpc-go | Concurrence légère, faible empreinte mémoire pour des milliers de flux |
| `integration-hub` | Kotlin (JDK 25), Apache Camel 4.22, HAPI FHIR R5 | Camel implémente les *Enterprise Integration Patterns* [EIP-BOOK] ; HAPI est la bibliothèque FHIR de référence |
| `care-orchestrator` | Go 1.27, SDK Temporal | Temporal est écrit en Go ; exécution durable des sagas |
| `ai-copilot`, `mcp-server` | Python 3.14, FastAPI, SDK Anthropic, SDK MCP | Écosystème IA et SDK MCP de référence |
| `device-simulator` | Rust (édition 2024), tokio, tonic | Langage des systèmes embarqués : réaliste pour un micrologiciel de capteur |
| `web` | TypeScript, React 19, Vite | Client unique |

Les conventions sont **communes** et indépendantes du langage : structure hexagonale [HEX-COCKBURN], sondes
`/health/live` et `/health/ready` [MS-HEALTH], journaux JSON, OpenTelemetry, configuration par variables
d'environnement [12FACTOR], validation locale du JWT, événements CloudEvents, Dockerfile multi-étapes non root.

## Conséquences

- Positif : chaque service utilise la pile la plus solide pour son protocole ; l'interopérabilité est prouvée par
  les contrats et non par une bibliothèque partagée ; une limite mémoire adaptée par conteneur (64 Mo pour Rust,
  128 Mo pour Go, 512 Mo pour les JVM).
- Négatif : sept chaînes d'outils à maintenir, pas de code partagé (les contrats sont le seul couplage) ; les
  clients Kafka diffèrent selon le langage (ADR de service : `ai-copilot` ADR-001, `clinical-dashboard` ADR-001).
- Atténuation : le guide d'implémentation commun et les contrats générateurs de code (ADR-0003).

## Sources

[EIP-BOOK], [HEX-COCKBURN], [MS-HEALTH], [12FACTOR], [FOWLER-MS] (« decentralized governance ») ;
`docs/research/01-languages-and-frameworks.md` ; spécification §4.
