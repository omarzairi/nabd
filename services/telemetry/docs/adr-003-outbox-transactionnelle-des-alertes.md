---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR 003 — Outbox transactionnelle pour les événements d'alerte, publication directe pour les constantes

## Contexte et problème

`alert.raised` déclenche le processus d'urgence (workflow identifié par `alertId`) : une alerte enregistrée mais
jamais publiée serait une urgence perdue ; une alerte publiée mais non enregistrée serait introuvable
(`AcknowledgeAlert`). Le flux des constantes (`nabd.telemetry.vitals.v1`) est à haute fréquence et non décisionnel
(détection d'anomalies du copilote IA).

## Options envisagées

1. Publication Kafka directe après l'écriture en base (double écriture non atomique).
2. **Transactional Outbox** + *Polling Publisher* pour les alertes ; publication directe asynchrone pour les lots
   de constantes.

## Décision

Option 2. L'alerte (ou son acquittement) et son CloudEvent sont écrits dans la même transaction (`alerts` +
`outbox`) ; le relais publie les événements en attente (franz-go, producteur idempotent, `acks=all`) puis les
marque publiés, avec reprise exponentielle si Kafka est indisponible. Livraison *au moins une fois* : les
consommateurs dédoublonnent sur `ce_id`, et l'orchestrateur démarre au plus un workflow par `alertId`. Les lots de
constantes sont produits sans attente d'accusé (perte tolérée, journalisée).

## Conséquences

- Bon : aucune alerte perdue ni fantôme ; Kafka indisponible = mode dégradé (`/health/ready` reste UP, état
  `kafka: DOWN`), les événements partent au retour du courtier, y compris après redémarrage.
- Mauvais : latence de publication bornée par le relais (réveil immédiat à l'insertion, sinon 500 ms) ; table
  `outbox` à purger (événements publiés de plus de 7 jours).
