---
status: accepté
date: 2026-11-22
---

# ADR-002 — Démarrage exactement une fois et idempotence de bout en bout

## Contexte et problème

Kafka livre *au moins une fois* ; une activité Temporal peut être rejouée après un délai dépassé. Une alerte
rejouée ne doit produire ni second processus ni seconde ambulance.

## Décision

Trois barrières, de la moins chère à la plus forte :

1. **Consommateur idempotent** : cache borné des `ce_id` déjà traités (absorbe les relivraisons courantes).
   Ce cache est volatile ; il n'est pas la garantie.
2. **Identifiant de workflow = `alertId`**, politique de conflit `FAIL` et politique de réutilisation
   `REJECT_DUPLICATE` : Temporal refuse tout second démarrage, que le premier soit en cours ou terminé. Le
   consommateur traite « déjà démarré » comme un succès. C'est la garantie durable.
3. **Clés d'idempotence dérivées de l'identité du workflow** : `Idempotency-Key = {interventionId}:ambulance-dispatch` ou `{interventionId}:emergency-appointment` (interventionId = workflowId = alertId) pour les
   `POST` du portail, `idempotency_key = workflowId` pour `IssueCareSheet`, `ce_id` = UUIDv5 de
   (intervention, type, séquence) pour les événements. Fonctions pures : un réessai rejoue la même clé.

Les compensations (annulation d'ambulance, libération de créneau) et `publishInterventionSheet` sont idempotentes
par contrat.

## Conséquences

- Positif : vérifié sur un vrai serveur Temporal (`internal/e2e`) et par les tests du consommateur.
- Négatif : `ce_id` des événements émis en UUIDv5 (déterministe) et non UUIDv7 ; le contrat n'exige qu'un UUID.
- Les offsets Kafka ne sont validés qu'après traitement ou mise en DLQ ; un message ni traité ni rangé est rejoué.
