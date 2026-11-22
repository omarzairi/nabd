---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0005 — Apache Kafka comme bus d'événements (plutôt que RabbitMQ)

## Contexte et problème

Les services doivent s'informer de faits métier (alerte levée, rendez-vous réservé, étape d'intervention) sans se
connaître. Plusieurs consommateurs lisent le même fait à leur rythme (orchestrateur **et** tableau de bord pour une
alerte), l'ordre par patient compte, et un consommateur en panne doit pouvoir rattraper son retard.

## Options envisagées (état vérifié le 2026-11-17, `docs/research/02` §2)

| Option | Licence | Constat |
|---|---|---|
| **Apache Kafka 4.4** | Apache-2.0 | Journal partitionné et rejouable ; un seul nœud KRaft suffit (plus de ZooKeeper depuis 4.0) ; image `apache/kafka-native` légère |
| RabbitMQ 4.4 | MPL-2.0 | Excellent courtier de files (AMQP 1.0, files quorum) ; le modèle « message consommé puis supprimé » convient moins à plusieurs lecteurs indépendants et au rejeu |
| NATS JetStream 2.15 | Apache-2.0 | Très léger ; écosystème et outillage de contrat plus réduits |
| Redpanda | BSL 1.1 | Compatible Kafka mais non libre |

## Décision

**Kafka 4.4, un nœud KRaft**, limité à 512 Mo.

- Clé de partition = `patientId` : les événements d'un patient restent ordonnés.
- Sept topics métier créés à partir du contrat AsyncAPI (`auto.create.topics.enable=false`), huit files de
  lettres mortes `<topic>.dlq.<consommateur>` [EIP-DLC].
- Publication fiable par **boîte d'envoi transactionnelle** dans le portail et la télémétrie [MS-OUTBOX] ;
  **consommateurs idempotents** dédupliquant sur `ce_id` [MS-IDEMP], [EIP-IR].
- Kafka transporte des **faits**, jamais des appels : les requêtes synchrones restent en gRPC, REST ou GraphQL
  (« dumb pipes » [FOWLER-MS]).
- Enveloppe CloudEvents en mode binaire (ADR-0008).

## Conséquences

- Positif : découplage temporel (le tableau de bord continue d'afficher l'alerte même si l'orchestrateur est
  arrêté) ; rejeu possible depuis une file de lettres mortes ; contrat d'événements versionné.
- Négatif : composant à part entière à exploiter ; cohérence à terme des modèles de lecture ; un client Kafka
  différent par langage.
- Écarts assumés par rapport à la recommandation de la recherche : pas de registre de schémas (les schémas JSON
  vivent dans `contracts/`) et pas de Debezium (le relais d'outbox est dans chaque service, voir `telemetry`
  ADR-003 et `patient-portal` ADR-003) — moins de conteneurs sur un portable.

## Sources

[KAFKA-NETDB], [KAFKA-DOCS], [MS-MSG], [MS-OUTBOX], [MS-IDEMP], [EIP-IR], [EIP-DLC], [MS-DOMEVT], [FOWLER-EDA],
[FOWLER-MS] ; `docs/research/02-infrastructure-and-platform.md` §2 ; spécification §6.6.
