---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR 001 — Scénarios reproductibles : montée linéaire et bruit borné par les bandes NEWS2

## Contexte et problème

Le jeu de données fixe, pour chaque scénario de démonstration, le NEWS2, le type et le risque d'alerte attendus
(ex. infarctus → NEWS2 9, `SUSPECTED_CARDIAC_EVENT`, `HIGH`, ambulance). Le contrat OpenAPI impose une évolution
progressive (« quelques dizaines de secondes »). Un capteur réaliste est bruité ; un bruit naïf (± 1 bpm, ± 1 %)
autour d'une cible située près d'une limite de bande (SpO2 95 %, FR 24 /min) ferait varier le NEWS2 et pourrait
lever des alertes d'un autre type ou d'un autre risque, rendant la démonstration de bout en bout non reproductible.

## Options envisagées

1. Valeurs exactes, sans bruit.
2. Bruit libre autour de la cible.
3. Bruit borné : la valeur maintenue reste dans le segment de la cible délimité par les bandes NEWS2 (RCP 2017) et
   par les seuils d'alerte de telemetry (FC 59/100, FR 8/24, SpO2 91 ou 83, PAS 100…).

## Décision

Option 3, avec une montée **linéaire de 20 s** de toutes les constantes depuis leur valeur courante (continuité en
cas de changement de scénario), arrondi à la résolution du capteur (entiers, température au dixième), puis un bruit
uniforme borné au segment de la cible. Le contrat temporel avec telemetry (montée de 20 s, échantillonnage nominal
de 5 s, anti-rebond sur 3 échantillons) est testé des deux côtés : `TestLinearOnsetAtNominalSamplingRaisesTheExpectedAlert`
(telemetry) et `seed_scenarios_reproduce_their_expected_news2_and_alert_conditions` (simulateur, avec un calcul
NEWS2 indépendant).

## Conséquences

- Bon : chaque scénario produit exactement l'alerte attendue par le jeu de données ; les séries restent bruitées
  (réalisme) et déterministes à graine fixe (tests).
- Mauvais : le simulateur connaît les bornes NEWS2 (duplication de connaissance du domaine, limitée aux bornes) ;
  un changement des seuils d'alerte doit être reporté dans `src/scenario/bands.rs`.
