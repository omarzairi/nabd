---
status: accepté
date: 2026-11-22
---

# ADR-003 — Politique de dégradation : une urgence n'est jamais bloquée ni défaite par un système annexe

## Contexte et problème

La spécification impose : urgence jamais refusée (§7), repli déterministe si l'IA est indisponible (§8.1),
compensation de la saga (§7). Il faut décider, étape par étape, ce qui arrête le processus, ce qui ne l'arrête pas,
et surtout ce qui a le droit d'annuler des soins déjà engagés.

**Décision R14 (sécurité du patient).** Les compensations — annuler l'envoi d'ambulance, libérer le créneau
d'urgence — ne s'exécutent que sur une décision clinique explicite : le signal `falseAlarm` d'un médecin. Une
panne technique ne défait jamais des soins engagés.

## Décision

| Étape en échec (réessais épuisés) | Comportement | Justification |
|---|---|---|
| Dossier patient | poursuite sans contexte clinique | information d'enrichissement, pas un préalable |
| Couverture (`UNAVAILABLE`, `DEADLINE_EXCEEDED`) | couverture `UNKNOWN`, facturation `TO_REGULARIZE`, poursuite | décision R11 |
| Couverture `CLOSED` | poursuite, facturation `TO_REGULARIZE` | règle éthique |
| Ambulance / créneau | issue `FAILED`, sans compensation | aucune prise en charge n'a pu être organisée ; il n'existe pas d'étape de soins antérieure à défaire (une seule étape de soins par processus) |
| Fiche IA | fiche de repli calculée par règles (`RULES`), poursuite | l'IA n'est jamais dans le chemin de décision |
| Publication de la fiche | étape `FAILED` marquée dégradée, poursuite (attente d'acquittement, escalade), issue `COMPLETED` | R14 : étape hors soins |
| Feuille de soins | clôture `COMPLETED`, facturation `TO_REGULARIZE`, sans numéro | les soins ont eu lieu et sont acquittés : on ne les annule pas |
| Publication d'un événement d'étape | journalisé, poursuite | une notification ne retarde pas une urgence ; l'historique Temporal fait foi |

Après l'escalade, l'attente d'acquittement **continue sans limite** : seul un médecin clôt une intervention
(acquittement ou fausse alerte).

## Conséquences

- Positif : chaque branche est testée (`internal/workflow`).
- Positif : aucune panne technique (tableau de bord, IA, Kafka, CNAM) ni annulation technique du workflow ne peut
  rappeler une ambulance.
- Négatif : si la fiche n'est pas publiée, le médecin n'est informé que par l'alerte et les événements d'étape ;
  l'escalade reste active.
- Le modèle BPMN reflète la règle : les événements de compensation ne sont rattachés qu'aux deux tâches de soins
  et ne sont déclenchés que par le chemin « fausse alerte ».
- Négatif : une intervention jamais acquittée reste ouverte à l'état `ESCALATED` (visible sur le tableau de bord).
