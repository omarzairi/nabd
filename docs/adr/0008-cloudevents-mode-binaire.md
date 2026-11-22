---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0008 — Événements au format CloudEvents 1.0, mode binaire

## Contexte et problème

Sept topics, cinq producteurs en cinq langages. Sans enveloppe commune, chaque consommateur doit deviner le type,
l'origine et l'identifiant d'un message, et la déduplication comme la traçabilité se font au cas par cas.

## Options envisagées

1. **Enveloppe maison** dans la charge utile : à spécifier et à maintenir seuls.
2. **CloudEvents, mode structuré** : attributs et données dans une enveloppe JSON — impose JSON à toutes les
   charges utiles, et il faut désérialiser pour router.
3. **CloudEvents, mode binaire** : attributs dans les en-têtes Kafka `ce_*`, charge utile intacte dans la valeur
   [CE-KAFKA].

## Décision

**CloudEvents 1.0, mode binaire** [CE-SPEC], [CE-KAFKA] :

- `ce_id` (identifiant unique, clé de déduplication), `ce_source` = `/nabd/<service>`,
  `ce_type` = `tn.nabd.<domaine>.<événement>.v1`, `ce_time`, `ce_specversion` ;
- clé Kafka = `patientId` ; en-têtes `traceparent` [W3C-TRACE] et `correlationid` [EIP-CID] ;
- charge utile JSON validée par JSON Schema — **sauf** le flux haute fréquence des constantes
  (`nabd.telemetry.vitals.v1`), en Protobuf : le mode binaire permet de mélanger les deux sans changer l'enveloppe ;
- le type est versionné dans son nom (`.v1`) ; les canaux et messages sont décrits en AsyncAPI 3 [ASYNCAPI3].

## Conséquences

- Positif : un consommateur route, déduplique et trace **sans lire la charge utile** ; les files de lettres mortes
  conservent les en-têtes d'origine, ce qui rend le rejeu sûr (recopie de la valeur, de la clé et des `ce_*`) ; le
  format est un standard CNCF outillé dans tous nos langages.
- Négatif : les attributs vivent hors de la charge utile — un outil qui n'affiche pas les en-têtes Kafka montre un
  message incomplet ; chaque service doit valider la présence des en-têtes obligatoires.
- Dette connue : dans `clinical-dashboard`, le `ce_id` d'une commande retombe sur une valeur par défaut si
  l'identifiant de corrélation manque (arc42 §11).

## Sources

[CE-SPEC], [CE-KAFKA], [ASYNCAPI3], [JSONSCHEMA], [W3C-TRACE], [EIP-CID], [MS-IDEMP], [OTEL-SEMCONV] ;
`contracts/asyncapi/nabd-events.v1.yaml` ; spécification §6.6.
