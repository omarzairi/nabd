---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR 001 — Moteur de règles par épisode : persistance, étiquette la plus spécifique, hystérésis

## Contexte et problème

La spécification (§5.4) impose un NEWS2 exact, une détection de chute à 3 phases, une persistance sur N
échantillons et une hystérésis. Les capteurs portés au poignet produisent beaucoup de faux positifs (recherche 03
§B.4 : 86 % des alertes NEWS2 ≥ 5 d'un dispositif porté étaient fausses). Chaque alerte `MEDIUM`/`HIGH` démarre un
workflow d'urgence (décision R10) : plusieurs alertes simultanées pour un même malaise déclencheraient plusieurs
ambulances. Les scénarios du jeu de données attendent **une** alerte d'un type précis (ex. infarctus →
`SUSPECTED_CARDIAC_EVENT`, `HIGH`).

## Options envisagées

1. Une règle indépendante par type d'alerte, chacune avec son anti-rebond.
2. Un épisode par patient : persistance par constat, alerte étiquetée par le constat le plus spécifique,
   nouvelle alerte seulement en cas d'aggravation persistante.

## Décision

Option 2.

- Les mesures d'un même instant sont regroupées en *tick* (EIP *Aggregator*) pour évaluer un instantané cohérent.
- Constats instantanés : tachycardie (FC > 100), bradycardie (FC < 60), hypoxémie (SpO2 ≤ 91 % échelle 1, ≤ 83 %
  échelle 2), détresse respiratoire (FR ≥ 25 ou ≤ 8), suspicion d'événement cardiaque (trouble de la FC +
  PAS ≤ 100 + SpO2 sous la cible de l'échelle), seuil NEWS2 (score complet de bande ≥ `LOW_MEDIUM`, ce qui couvre les
  « paramètres rouges » sans type dédié).
- **Persistance** : un constat compte s'il tient sur 3 instantanés consécutifs **mesurant** sa constante
  déclenchante (une vieille valeur relue ne compte pas ; un instantané hors d'ordre non plus).
- **Épisode** : le premier constat persistant ouvre l'épisode et lève une alerte dont le type est le constat
  **persistant** le plus spécifique (cardiaque > détresse respiratoire > hypoxémie > tachycardie > bradycardie >
  NEWS2) et dont le risque est le maximum entre un plancher par type (chute : `HIGH`, cardiaque : `MEDIUM`) et le
  **risque NEWS2 anti-rebond** : le plus faible des 3 derniers instantanés (score partiel : `LOW_MEDIUM` si un
  paramètre vaut 3, sinon `LOW`). Une valeur aberrante isolée ne change donc ni le type ni le risque.
- Si, au moment de la confirmation, un constat plus spécifique tient sans être encore persistant, ou si le risque
  instantané dépasse le risque anti-rebond, l'alerte attend au plus 2 instantanés que l'un ou l'autre se confirme
  (ou disparaisse).
- Dans un épisode, une nouvelle alerte n'est levée que pour une **aggravation stricte** du risque anti-rebond.
- **Hystérésis** (5 %) : l'épisode se clôt après 3 instantanés où tout est revenu nettement à la normale
  (FC ≤ 95 et ≥ 63, SpO2 ≥ seuil × 1,05, 8,4 ≤ FR ≤ 23,75, NEWS2 < 4,75 sans paramètre rouge) ; ses alertes passent
  `RESOLVED`.
- La commande `IncreaseSamplingRate` suit le **risque confirmé** (celui de l'épisode), pas un instantané isolé.
- Après un redémarrage, les alertes non résolues des 6 dernières heures rouvrent l'épisode (pas de doublon).

## Conséquences

- Bon : une mesure aberrante isolée ne déclenche rien ; un même malaise produit une alerte (ou une par palier
  d'aggravation) ; les scénarios du jeu de données produisent exactement l'alerte attendue (test
  `TestLinearOnsetAtNominalSamplingRaisesTheExpectedAlert` : montée linéaire de 20 s, ticks de 5 s, toutes phases).
- Bon : une valeur aberrante sur l'instantané de confirmation ne change ni le type ni le risque (test
  `TestSpikeOnTheConfirmingTickNeitherRelabelsNorRaisesTheRisk`) ; pas d'ambulance ni de sur-échantillonnage sur
  une simple pointe.
- Mauvais : l'alerte peut être retardée de 2 instantanés au plus quand un constat plus grave est en cours de
  confirmation ; un patient qui se dégrade lentement reçoit une alerte `LOW` puis une alerte d'aggravation
  (comportement voulu et visible sur le tableau de bord).
- Le contrat temporel avec le simulateur (montée en ~20 s, échantillonnage nominal 5 s) est documenté et testé.
