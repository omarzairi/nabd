---
status: accepté
date: 2026-11-22
---

# ADR-001 — Saga orchestrée exécutée par Temporal, modélisée en BPMN 2.0

## Contexte et problème

La prise en charge d'une urgence traverse six systèmes (CNAM via le hub, portail, IA, tableau de bord, Kafka) et
comprend une attente humaine de durée inconnue. Le processus doit survivre à un redémarrage, ne jamais perdre une
urgence, rester lisible pour un évaluateur et pouvoir être défait (fausse alerte).

## Options envisagées

1. **Chorégraphie** par événements Kafka entre services.
2. **Moteur BPMN** (Camunda/Zeebe) exécutant directement le diagramme.
3. **Orchestration par code durable** (Temporal) + diagramme BPMN 2.0 comme modèle de référence.

## Décision

Option 3. `EmergencyCareWorkflow` est le *process manager* ; chaque effet de bord est une activité Temporal ;
le diagramme `emergency-care.bpmn` est le modèle métier, et **les identifiants de ses éléments sont les valeurs
canoniques `InterventionStep`** publiées dans `intervention.step.changed`. Un test vérifie que les étapes du code,
l'énumération du contrat et les identifiants BPMN coïncident.

## Conséquences

- Positif : état durable, minuteries et signaux natifs, réessais déclaratifs, historique auditable, tests de tous
  les chemins sans infrastructure (`testsuite`).
- Positif : le processus est explicite à deux niveaux (diagramme pour le métier, code pour l'exécution).
- Négatif : le diagramme n'est pas exécuté ; sa cohérence avec le code repose sur le test de correspondance des
  identifiants et sur la revue.
- Négatif : dépendance à un serveur Temporal (le service démarre sans lui et réessaie).
