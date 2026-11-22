---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (service clinical-dashboard)
consulted: spécification de conception §6.6 et §16, AsyncAPI `nabd-events.v1.yaml`
---

# ADR-001 — Client Kafka du service `clinical-dashboard` : `@platformatic/kafka`

## Contexte et énoncé du problème

Le tableau de bord médical (S3, TypeScript) consomme cinq topics Kafka pour alimenter son modèle de lecture CQRS
(`nabd.telemetry.alerts.v1`, `nabd.ai.anomalies.v1`, `nabd.portal.appointments.v1`, `nabd.portal.dispatches.v1`,
`nabd.care.interventions.v1`) et produit les commandes des médecins sur `nabd.care.commands.v1`, ainsi que les
messages en échec sur `<topic>.dlq.clinical-dashboard`. Le format est CloudEvents 1.0 en mode binaire (en-têtes
`ce_*`), clé de partition = `patientId`, avec acquittement manuel des offsets (au moins une fois) et consommateurs
idempotents.

Le client historique de l'écosystème Node.js, **KafkaJS**, n'est plus maintenu : sa dernière version (2.2.4) date du
27 février 2023 et ses mainteneurs ont annoncé l'arrêt du projet. La spécification (§16) demande une bibliothèque
**maintenue** par langage. Quel client Kafka retenir ?

## Facteurs de décision

* Maintenance active et licence compatible (projet académique, versions épinglées, chaîne d'approvisionnement §9).
* Image `node:24-alpine` (musl) de 256 Mio maximum (`deploy/compose/compose.yaml`) : pas de compilation native au
  build, empreinte mémoire faible.
* Fonctions nécessaires : groupes de consommateurs, commit manuel par message, en-têtes binaires, producteur
  idempotent (`acks = all`), compatibilité avec le courtier Apache Kafka 4.4 (KRaft) de la plateforme.
* Typage TypeScript strict et API à base de promesses / flux (`for await`).
* Testabilité : la logique métier (décodage CloudEvents, validation JSON Schema, tentatives, DLQ) ne doit pas dépendre
  du client (architecture hexagonale) et se teste avec des doublures.

## Options envisagées

* `@platformatic/kafka` 2.17.0 (Platformatic, Apache-2.0) — client en TypeScript pur.
* `@confluentinc/kafka-javascript` 1.11.0 (Confluent, MIT) — liaison native vers librdkafka, API compatible KafkaJS.
* `kafkajs` 2.2.4 (MIT) — TypeScript/JavaScript pur, non maintenu.

## Résultat de la décision

Option retenue : **`@platformatic/kafka`**, parce qu'elle est la seule à réunir maintenance active (version 2.17.0
publiée le 2026-11-17), code 100 % JavaScript (aucun module natif à compiler ni binaire prébâti à télécharger dans
l'image Alpine), typage strict et les fonctions requises (commit manuel `message.commit()`, en-têtes, producteur
idempotent). Elle est isolée derrière les ports `RecordSender` et le `MessageProcessor` (`src/messaging/`), si bien
qu'un changement de client ne toucherait que `src/messaging/kafka.ts`.

### Conséquences

* Bon : image plus légère et build reproductible (pas de `node-pre-gyp`, pas de dépendance à la glibc/musl).
* Bon : la logique d'intégration (Message Translator CloudEvents, validation de contrat, Retry, Dead Letter Channel)
  est testée unitairement sans courtier ; le client n'est exercé que par le test d'intégration
  `test/messaging/kafka.int.test.ts` (phase conteneurs).
* Mauvais : la bibliothèque exige Node.js ≥ 22.22 ou ≥ 24.6 ; la machine de développement (Node 22.17) n'exécute
  donc que les tests unitaires, le test d'intégration Kafka tourne dans l'image (Node 24.22).
* Mauvais / risque : la matrice officiellement testée par le projet s'arrête à Apache Kafka 4.2 alors que la
  plateforme utilise Kafka 4.4. Le protocole Kafka négocie les versions d'API (`ApiVersions`), le risque est donc
  faible, mais il doit être levé par le test d'intégration (image `apache/kafka-native:4.4.0`) avant la démonstration.
* Neutre : la bibliothèque est plus jeune que librdkafka ; les performances ne sont pas un enjeu ici (quelques
  événements par seconde).

### Confirmation

`npm run test:int` (phase conteneurs) : aller-retour réel avec un courtier `apache/kafka-native:4.4.0` — projection
unique malgré une relivraison du même `ce_id`, et message non conforme déplacé vers
`nabd.telemetry.alerts.v1.dlq.clinical-dashboard` avec les en-têtes `dlq_*`.

## Avantages et inconvénients des options

### `@platformatic/kafka`

* Bon : maintenu (publications mensuelles en 2026), TypeScript natif, API promesses + flux, aucun code natif.
* Bon : commit manuel, en-têtes, producteur idempotent, groupes de consommateurs (protocole classique).
* Neutre : communauté plus restreinte que celle de KafkaJS.
* Mauvais : exigence Node.js ≥ 22.22 / 24.6 ; matrice de test officielle jusqu'à Kafka 4.2.

### `@confluentinc/kafka-javascript`

* Bon : maintenu par Confluent, s'appuie sur librdkafka (référence de performance et de conformité).
* Bon : API compatible KafkaJS, ce qui facilite la migration de code existant.
* Mauvais : module natif (`node-pre-gyp install --fallback-to-build`) : binaire à télécharger au build ou chaîne de
  compilation C/C++ dans l'image, image plus lourde, mémoire native hors du tas V8 dans une limite de 256 Mio.

### `kafkajs`

* Bon : très répandu, documentation abondante, JavaScript pur.
* Mauvais : non maintenu depuis 2023 (aucun correctif de sécurité ni support des évolutions du protocole) — exclu par
  la spécification §16.

## Informations complémentaires

* Registre npm, consulté le 2026-11-22 : `kafkajs` 2.2.4 (2023-02-27), `@confluentinc/kafka-javascript` 1.11.0
  (2026-10-07), `@platformatic/kafka` 2.17.0 (2026-11-17).
* README de `@platformatic/kafka` : versions Kafka prises en charge 3.5.0 à 4.2.0, Node.js 22.22+ / 24.6+.
* Patterns appliqués : *Idempotent Consumer* (`ce_id` enregistré dans la même transaction que la projection),
  *Dead Letter Channel* après 3 tentatives avec attente exponentielle, *Message Translator* (CloudEvents binaire).
