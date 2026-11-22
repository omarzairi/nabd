---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0012 — Une base par service, sur une seule instance PostgreSQL

## Contexte et problème

Le patron *Database per Service* [MS-DBPS] demande que chaque service possède ses données et que personne d'autre
n'y accède. L'appliquer à la lettre (un serveur de base par service) coûterait plusieurs centaines de Mo par
service sur un portable dont environ 8 Go seulement sont libres.

## Options envisagées

1. **Une base partagée, schéma commun** : couplage par les données, c'est l'anti-patron que le style microservices
   veut éviter [FOWLER-MS].
2. **Un serveur PostgreSQL par service** : isolation maximale, coût mémoire incompatible avec la contrainte.
3. **Un serveur, une base et un rôle par service** : isolation logique stricte, coût d'un seul serveur.
4. **Persistance polyglotte** (un moteur différent par service) : intérêt pédagogique faible ici, exploitation plus
   lourde.

## Décision

Option 3 : **PostgreSQL 18, une instance limitée à 384 Mo**, avec une base et un rôle par service
(`platform/postgres/init/`) : `cnam`, `portal`, `telemetry`, `dashboard`, plus `keycloak`. Le droit `CONNECT` est
retiré à `PUBLIC` : un service ne peut pas se connecter à la base d'un autre.

- Aucune clé étrangère ni jointure entre bases : les services se réfèrent par identifiant (UUIDv7 [RFC9562]) et
  s'informent par événements.
- La vue consolidée du médecin est un **modèle de lecture** alimenté par Kafka dans la base `dashboard`
  [MS-CQRS] ; ce n'est pas une lecture dans les bases des autres services.
- Les écritures qui doivent produire un événement utilisent une **boîte d'envoi** dans la même transaction
  [MS-OUTBOX].
- `integration-hub`, `care-orchestrator`, `ai-copilot`, `mcp-server` et `device-simulator` n'ont pas de base :
  l'état de la saga est dans Temporal.

## Conséquences

- Positif : la propriété des données est respectée et vérifiable (droits PostgreSQL) ; un seul conteneur de base ;
  passage à un serveur par service sans changer le code (seule l'URL de connexion change).
- Négatif : **point de défaillance et de contention unique** en local ; sauvegarde et montée de version communes ;
  ce n'est pas une isolation de ressources.
- Dette connue : `CONNECT` n'est pas retiré sur `template1` ; `patient-portal` n'a pas de clés étrangères internes
  (arc42 §11).

## Sources

[MS-DBPS], [MS-CQRS], [MS-OUTBOX], [MS-APICOMP], [FOWLER-MS], [FOWLER-CQRS], [RFC9562] ;
`deploy/compose/README.md` §7 ; spécification §12.
