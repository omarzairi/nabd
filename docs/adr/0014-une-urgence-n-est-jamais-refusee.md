---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR-0014 — Une urgence n'est jamais refusée : sémantique de la vérification de couverture

## Contexte et problème

Le processus vérifie les droits CNAM du patient avant d'organiser les secours. Dans un système de facturation
classique, « droits fermés », « carte expirée » ou « assuré inconnu » sont des **erreurs** qui arrêtent le
traitement. Ici, la règle éthique de la spécification (§7) est inverse : **une urgence n'est jamais refusée pour
une raison administrative**. Si ces situations remontent sous forme d'erreurs techniques (faute SOAP, erreur gRPC),
une politique de réessai ou un `catch` générique peut bloquer l'intervention. La première revue des contrats a
relevé ce risque : un `FAILED_PRECONDITION` sur `CheckCoverage` pouvait faire échouer une urgence.

## Options envisagées

1. **Erreurs partout** : chaque cas administratif est une faute ou un statut d'erreur — l'appelant doit connaître
   et trier tous les codes pour ne pas bloquer.
2. **Sauter la vérification en urgence** : simple, mais on perd l'information utile au médecin et à la
   facturation.
3. **Un résultat métier n'est pas une erreur** : les cas administratifs sont des **valeurs de réponse** ; seules
   les pannes techniques sont des erreurs.

## Décision

Option 3, à chaque couche :

- **R18 — SOAP.** `verifierDroitsCNAM` répond `droitsOuverts = false` avec un motif (par exemple
  `COTISATIONS_INSUFFISANTES`) : **pas de faute**. La faute `DROITS_FERMES` est réservée à
  `emettreFeuilleDeSoins` **non urgente** ; une feuille de soins urgente est émise avec le statut `A_REGULARISER`.
- **R11 — gRPC et REST/FHIR.** `CheckCoverage` / `$check` ne renvoient jamais une erreur pour un résultat
  métier : droits fermés → `CLOSED` ; carte expirée → `CLOSED` + motif `CARD_EXPIRED` ; assuré inconnu →
  `UNKNOWN`. Seules les pannes sont des erreurs, et elles sont réessayables : `UNAVAILABLE` / 503 (CNAM
  injoignable, disjoncteur ouvert), `DEADLINE_EXCEEDED` / 504.
- **Orchestrateur.** Les pannes sont réessayées (4 tentatives), puis la couverture est considérée `UNKNOWN` et le
  processus **continue**. `CLOSED` ou `UNKNOWN` → facturation `TO_REGULARIZE` ; l'orientation et les secours ne
  dépendent jamais de la couverture.
- **R5 — vocabulaire.** `TO_REGULARIZE` dans Protobuf, JSON et GraphQL ; `A_REGULARISER` uniquement en SOAP/XSD.

Cas de démonstration : la patiente fictive n°6 (Salma Jaziri, droits fermés) est prise en charge normalement ; sa
fiche affiche la facturation « à régulariser ».

## Conséquences

- Positif : la règle éthique est portée par les **types** des contrats, pas par la vigilance de chaque appelant ;
  la couche anti-corruption absorbe la différence entre la logique de facturation du legacy et la logique de soins.
- Négatif : la CNAM simulée s'écarte d'un système de facturation réel, qui refuserait ; un appelant non urgent doit
  lire le statut de couverture et ne pas se fier à l'absence d'erreur.
- Dette connue : dans le hub, le délai dépassé de `/translate` renvoie encore 504 sans distinction, et la
  classification « panne technique » repose en partie sur une heuristique de texte (arc42 §11).

## Sources

[MS-ACL], [AZ-ACL], [DDD-EVANS], [GRPC-ERR], [AIP-193], [RFC9457], [AZ-RETRY], [MS-CB] ;
`services/cnam-soap/docs/adr-004-regles-de-liquidation-et-fautes.md` ; `services/integration-hub/README.md`
(« Règles métier ») ; registre R5, R11, R18 ; spécification §7.
