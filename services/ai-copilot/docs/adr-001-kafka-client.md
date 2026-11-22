---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd (Task 9)
---

# ADR-001 — Client Kafka de `ai-copilot` : confluent-kafka

## Contexte et problème

`ai-copilot` consomme le flux haute fréquence `nabd.telemetry.vitals.v1` (Protobuf, CloudEvents en mode binaire)
et publie les pré-alertes `nabd.ai.anomalies.v1`. Il faut un client Kafka Python maintenu, compatible avec
**Python 3.14** sur le poste de développement (Windows 11) **et** dans l'image (`python:3.14-slim`, Linux), qui
gère les en-têtes, le commit manuel des offsets (au moins une fois + déduplication par `ce_id`) et un producteur
idempotent. La spécification de conception (§16) recommande « le client Confluent en JS/Python ».

## Facteurs de décision

- Roues binaires disponibles pour CPython 3.14 (`win_amd64` et `manylinux x86_64`) : pas de compilation locale.
- Maturité et performance (débit du flux de constantes), producteur idempotent (`enable.idempotence`).
- Commit manuel après traitement, en-têtes binaires, callbacks d'erreur pour la sonde de disponibilité.
- Empreinte mémoire compatible avec la limite de 256 Mio du conteneur.

## Options étudiées

1. **confluent-kafka 2.16.2** (librdkafka) — roues `cp314-win_amd64` et `cp314-manylinux` publiées sur PyPI
   (vérifié le 2026-11-22).
2. **aiokafka 0.15.0** — asyncio natif, roues cp314 également disponibles ; implémentation Python du protocole.
3. kafka-python — maintenance irrégulière, pas de producteur idempotent complet : écarté.

## Décision

**confluent-kafka 2.16.2.** Le consommateur tourne dans un fil dédié (*Polling Consumer*) qui appelle le service
applicatif synchrone (`AnomalyDetectionService`, calcul CPU pur) ; FastAPI reste sur sa boucle asyncio, sans
partage d'état. Configuration : groupe `ai-copilot`, `enable.auto.commit=false` (commit après traitement),
`auto.offset.reset=latest` (flux temps réel), producteur `acks=all` + `enable.idempotence=true`.

### Conséquences

- Positif : client de référence (librdkafka), roues 3.14 disponibles, producteur idempotent, débit élevé ;
  même bibliothèque que celle recommandée par la spécification.
- Positif : la logique de reprise (3 tentatives) et le *Dead Letter Channel*
  (`nabd.telemetry.vitals.v1.dlq.ai-copilot`, en-têtes `dlq_*`) sont testés sans courtier, avec des doublures
  du consommateur et du producteur injectées dans `VitalsConsumerWorker` (`app/anomaly/kafka_adapter.py`).
- Négatif : API synchrone — un fil dédié est nécessaire (géré par le cycle de vie de l'application, arrêt
  propre : `stop()` → `close()` du consommateur, `flush()` du producteur).
- Positif : la bibliothèque fournit ses stubs de types (`cimpl.pyi`) : le code de l'adaptateur passe `mypy --strict`.

## Validation

Tests unitaires `tests/test_kafka_adapter.py` (reprises, DLQ, en-têtes) ; test d'intégration
`tests/integration/test_kafka_roundtrip.py` (marqueur `integration`, exécuté pendant la phase conteneurs).
