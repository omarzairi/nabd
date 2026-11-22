---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0004 — Temporal pour l'orchestration du processus métier, BPMN pour le modèle

## Contexte et problème

La prise en charge d'une urgence est un processus long (attente d'un médecin, minuterie d'escalade), réparti sur
cinq systèmes et qui ne doit **jamais** perdre une alerte, même si un service ou l'orchestrateur redémarre. Il faut
un moteur d'exécution durable, licite sans restriction, et léger sur un portable.

## Options envisagées (état vérifié le 2026-11-17, `docs/research/02` §3)

| Option | Licence | Constat |
|---|---|---|
| **Temporal** (serveur 1.32, CLI 1.10.1) | MIT | Exécution durable : minuteries, signaux, requêtes, compensations écrites en code ; serveur de développement en un seul processus (SQLite), interface sur le port 8233 ; SDK pour nos langages |
| Camunda 8 (8.10) | Camunda License v1 ; binaires sous licence *non-production* | Seul moteur avec modélisation et suivi BPMN visuels, mais ni libre ni utilisable en production sans licence Enterprise ; Camunda 7 CE est en fin de vie depuis octobre 2025 |
| Conductor OSS (3.33) | Apache-2.0 | DSL JSON dessiné en diagramme ; serveur JVM plus lourd avec ses dépendances de persistance ; le dépôt Netflix d'origine est archivé [NFLX-CONDUCTOR-GH] |
| Saga codée à la main sur Kafka | — | Ré-implémenter minuteries, reprises et historique : c'est le métier d'un moteur |

## Décision

**Temporal** exécute la saga (`EmergencyCareWorkflow`, Go). Le **modèle** reste un diagramme **BPMN 2.0**
(`docs/architecture/diagrams/emergency-care.bpmn`) : les identifiants d'étapes publiés par le workflow
(`PATIENT_CONTEXT`, `COVERAGE_CHECK`, …) **sont** les identifiants des éléments BPMN, ce qui permet au client Web de
surligner l'étape active en direct. On obtient la lisibilité de BPMN sans dépendre de Camunda.

L'identifiant du workflow est l'`alertId` : Temporal garantit un seul processus par alerte (détails dans
`services/care-orchestrator/docs/adr-001` et `adr-002`).

## Conséquences

- Positif : aucune réserve de licence ; l'urgence survit à un redémarrage (état persistant) ; l'historique de
  chaque exécution est consultable dans l'interface Temporal ; l'environnement de test Temporal permet de tester la
  saga sans infrastructure.
- Négatif : le BPMN n'est pas exécuté — sa cohérence avec le code repose sur les identifiants communs et sur les
  tests ; le code d'un workflow doit rester déterministe (stratégie de version : `care-orchestrator` ADR-004).
- Le serveur de développement Temporal (SQLite) ne convient pas à la production : voir la vue de déploiement.

## Sources

[MS-SAGA], [AZ-SAGA], [AZ-COMP], [EIP-PM], [NFLX-CONDUCTOR], [NFLX-CONDUCTOR-GH], [NFLX-TEMPORAL],
[UBER-CADENCE], [TEMPORAL-ABOUT] ; `docs/research/02-infrastructure-and-platform.md` §0 et §3 ; spécification §7.
