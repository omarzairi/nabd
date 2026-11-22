---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 3, cnam-soap)
---

# ADR-005 — Persistance : consommation du plafond dérivée, verrou par assuré, chargement idempotent du jeu

## Contexte et énoncé du problème

Le jeu de données partagé fournit, par assuré, un solde d'ouverture du plafond (`plafond.consumedMillimes`, exercice
2026) et un extrait de bulletins déjà inclus dans ce solde. Le service émet ensuite de nouvelles feuilles qui
consomment le plafond. Le chargement du jeu (`SEED_DATA_PATH`) a lieu à chaque démarrage et doit être idempotent ;
deux feuilles concurrentes d'un même assuré ne doivent jamais dépasser son plafond.

## Options envisagées

1. Une colonne « consommé » mise à jour à chaque émission (le rechargement du jeu l'écraserait ou devrait l'ignorer).
2. Consommation dérivée : solde d'ouverture (rechargé à l'identique) + somme des imputations des feuilles émises par
   le service (`care_sheet.origin = 'ISSUED'`), assuré verrouillé pendant la liquidation.

## Résultat de la décision

Option 2. Schéma Flyway `V1__schema.sql` en SQL portable (PostgreSQL 18 en production, H2 mode PostgreSQL pour les
tests en processus) ; adaptateurs JDBC (`JdbcClient`) derrière les ports de l'application (architecture
hexagonale). Le chargeur met à jour puis insère chaque ligne par clé primaire et remplace les collections filles des
lignes issues du jeu ; il ne touche jamais aux feuilles émises. `emettreFeuilleDeSoins` verrouille la ligne de
l'assuré (`SELECT … FOR UPDATE`) puis relit la référence émetteur : rejeux et imputations d'un même assuré sont
sérialisés (*Idempotent Receiver*). Les numéros BS viennent d'une séquence (`cnam.nextCareSheetSequence` + `nextval`
− 1), au format `BS-<année d'émission>-<6 chiffres>`.

### Conséquences

* Bon : redémarrer le service ne perd ni ne double aucune consommation ; un test d'intégration PostgreSQL (phase
  conteneur) lance 8 feuilles concurrentes et vérifie que l'imputation totale égale exactement le reliquat.
* Neutre : une séquence ne revient pas en arrière lors d'un rollback (trous possibles dans la numérotation, admis).
* Neutre : le plafond d'un nouvel exercice repart de zéro (aucun solde d'ouverture hors 2026 dans le jeu).
