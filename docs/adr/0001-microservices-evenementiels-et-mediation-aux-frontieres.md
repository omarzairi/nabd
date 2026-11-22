---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0001 — Microservices orientés événements avec médiation aux frontières (approche B)

## Contexte et problème

Le cahier des charges impose au moins quatre services sur quatre protocoles (SOAP, REST, GraphQL, gRPC), un service
qui orchestre un processus métier, une API Gateway et un client Web unique. Il faut décider **comment ces mondes
hétérogènes communiquent** : par un hub central, par des événements seuls, ou par une combinaison maîtrisée.

## Facteurs de décision

- Chaque service garde son protocole natif (c'est l'objet même du sujet).
- Pas de point de défaillance unique ni de « bus intelligent » (anti-objectif de la spécification §1.4).
- Le processus métier doit être explicite, modélisé et observable.
- La pile doit tenir sur un portable de 16 Go.

## Options envisagées

| Option | Principe | Verdict |
|---|---|---|
| A. Hub-and-spoke (ESB) | Tout appel inter-services traverse un hub qui traduit vers le modèle canonique | Rejetée : goulot d'étranglement, point de défaillance unique, logique métier aspirée dans le bus — contraire à « smart endpoints, dumb pipes » [FOWLER-MS] |
| **B. Microservices orientés événements + médiation aux frontières** | Protocoles natifs ; saga orchestrée durable ; Kafka pour les faits métier ; un service de médiation **seulement** là où une traduction est nécessaire | **Retenue** |
| C. Chorégraphie pure | Aucun orchestrateur, les services réagissent aux événements | Rejetée : le sujet exige un service qui modélise et orchestre le processus ; un processus chorégraphié est difficile à suivre et à compenser [MS-SAGA] |

## Décision

Approche **B**. Concrètement :

- la **saga orchestrée** `EmergencyCareWorkflow` (care-orchestrator, Temporal) pilote la prise en charge d'urgence
  [MS-SAGA], [EIP-PM] ;
- les **événements de domaine** (alertes, rendez-vous, étapes d'intervention) circulent sur Kafka [MS-DOMEVT],
  [FOWLER-EDA] ; le tableau de bord en dérive un modèle de lecture [MS-CQRS] ;
- `integration-hub` est une **couche anti-corruption** autour du legacy CNAM et un traducteur de messages
  [MS-ACL], [EIP-MT] : il n'est **pas** sur le chemin des autres échanges (le portail, la télémétrie et le tableau
  de bord ne passent pas par lui pour se parler) ;
- la passerelle ne fait que du routage et du délestage transverse (JWT, CORS, débit, gRPC-Web) [AZ-GWROUTE],
  [AZ-GWOFF].

## Conséquences

- Positif : chaque service est remplaçable et testable isolément (adaptateurs hexagonaux [HEX-COCKBURN]) ; une panne
  du hub ne touche que les échanges avec la CNAM ; le processus métier est lisible (BPMN) et durable.
- Négatif : cohérence **à terme** entre services (modèle de lecture du tableau de bord) ; plus de pièces
  d'infrastructure (Kafka, Temporal) qu'une application monolithique ; besoin de discipline sur les contrats
  (ADR-0003) et sur l'idempotence (ADR-0013).
- Limite assumée : dans la saga, l'ordre de la spécification place le contexte patient et la couverture avant
  l'orientation ; une panne du hub retarde donc l'envoi d'environ 1,5 min (dette listée dans arc42 §11).

## Sources

[FOWLER-MS], [MS-ARCH], [MS-SAGA], [EIP-PM], [MS-DOMEVT], [FOWLER-EDA], [MS-CQRS], [MS-ACL], [EIP-MT],
[AZ-GWROUTE], [AZ-GWOFF], [HEX-COCKBURN] — `docs/research/04-architecture-references.md` ; spécification §2.
