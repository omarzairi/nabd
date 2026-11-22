---
status: accepté
date: 2026-11-22
---

# ADR-003 — Politique de dégradation : une urgence n'est jamais bloquée par un système annexe

## Contexte et problème

La spécification impose : urgence jamais refusée (§7), repli déterministe si l'IA est indisponible (§8.1),
compensation dans l'ordre inverse en cas d'échec après réservation (§7). Il faut décider, étape par étape, ce qui
arrête le processus et ce qui ne l'arrête pas.

## Décision

| Étape en échec (réessais épuisés) | Comportement | Justification |
|---|---|---|
| Dossier patient | poursuite sans contexte clinique | information d'enrichissement, pas un préalable |
| Couverture (`UNAVAILABLE`, `DEADLINE_EXCEEDED`) | couverture `UNKNOWN`, facturation `TO_REGULARIZE`, poursuite | décision R11 |
| Couverture `CLOSED` | poursuite, facturation `TO_REGULARIZE` | règle éthique |
| Ambulance / créneau | compensation de ce qui existe, issue `FAILED` | aucune prise en charge n'a pu être organisée |
| Fiche IA | fiche de repli calculée par règles (`RULES`), poursuite | l'IA n'est jamais dans le chemin de décision |
| Publication de la fiche | compensation dans l'ordre inverse, issue `FAILED` | §7, échec après réservation |
| Feuille de soins | clôture `COMPLETED`, facturation `TO_REGULARIZE`, sans numéro | les soins ont eu lieu et sont acquittés : on ne les annule pas |
| Publication d'un événement d'étape | journalisé, poursuite | une notification ne retarde pas une urgence ; l'historique Temporal fait foi |

Après l'escalade, l'attente d'acquittement **continue sans limite** : seul un médecin clôt une intervention
(acquittement ou fausse alerte).

## Conséquences

- Positif : chaque branche est testée (`internal/workflow`).
- Négatif : un échec de publication annule une ambulance déjà partie — conforme à la spécification, mais
  discutable cliniquement ; les réessais sont donc larges (6 tentatives) avant d'en arriver là.
- Négatif : une intervention jamais acquittée reste ouverte à l'état `ESCALATED` (visible sur le tableau de bord).
