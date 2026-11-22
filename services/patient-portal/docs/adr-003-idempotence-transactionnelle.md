---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 4, patient-portal)
---

# Idempotence transactionnelle des POST de création

## Contexte et problème

Le contrat impose `Idempotency-Key` sur `bookAppointment`, `bookEmergencyAppointment` et `dispatchAmbulance` :
rejouer la même clé avec le même corps renvoie la réponse d'origine ; corps différent → `422` ; requête d'origine en
cours → `409`. L'orchestrateur Temporal réessaie ses activités (`{interventionId}:ambulance-dispatch`) : un réessai ne
doit **jamais** créer une seconde ambulance ou un second rendez-vous (Review Focus n°1).

## Facteurs de décision

* Aucune fenêtre où la ressource existe sans son enregistrement d'idempotence (crash entre les deux).
* Réponse rejouée identique à l'octet près (`Location`, `ETag`, corps).
* Fonctionner sur PostgreSQL (production) et SQLite (tests).

## Options envisagées

* Enregistrement « en cours » validé avant le traitement, puis complété après (deux transactions).
* Une seule transaction englobant le traitement, l'événement d'outbox et la réponse mémorisée.
* Déduplication métier uniquement (index unique sur `interventionId`).

## Décision

Option 2 : le filtre d'endpoint (`IdempotencyFilter`, *Idempotent Receiver*) ouvre une transaction via
`IIdempotencyStore`, le cas d'utilisation y valide ses changements (EF Core crée un *savepoint*, ce qui autorise les
réessais internes après conflit), puis la réponse `201` est stockée et la transaction validée. Seules les réponses 2xx
sont conservées (un échec peut être rejoué avec la même clé). Portée = `sub` du jeton (un client ne peut pas rejouer la
clé d'un autre), empreinte = SHA-256 de la méthode, du chemin et du JSON canonique. Sur PostgreSQL,
`pg_try_advisory_xact_lock` détecte l'original encore en cours → `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`. Rétention 24 h
(nettoyage horaire).

### Conséquences

* Bon : exactement-une-fois du point de vue de l'appelant ; l'outbox ne peut pas publier un événement « fantôme ».
* Bon : SQLite sérialise les transactions d'écriture (`BEGIN IMMEDIATE`) — les tests locaux reproduisent la garantie.
* Moins bon : la transaction couvre toute la requête (verrous plus longs) ; acceptable pour des POST courts.

### Confirmation

`BookingTests` (rejeu → même 201, une ligne ; 422 ; 400), `EmergencyEndpointTests` (rejeu orchestrateur),
`PostgresConcurrencyTests` (phase conteneur : verrou consultatif → « en cours »).
