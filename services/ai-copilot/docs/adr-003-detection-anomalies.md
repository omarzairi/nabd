---
status: accepté
date: 2026-11-22
decision-makers: équipe Nabd (Task 9)
---

# ADR-003 — Détecteur d'anomalies en flux : Half-Space Trees + z-score robuste

## Contexte et problème

Il faut signaler des **dérives inhabituelles** des constantes d'un patient (signal faible, jamais décisionnel)
sans données étiquetées, en ligne, avec une mémoire bornée, sur Python 3.14 (Windows et Linux), et sans
multiplier les fausses pré-alertes (pics isolés de capteur).

## Options étudiées

1. **River `HalfSpaceTrees` seul** — non supervisé, en ligne, roues abi3 pour 3.14. Mesuré sur nos séries
   synthétiques : maximum ≈ 0,44 sur un patient stable, 0,78–0,82 en fin de dérive lente, car la fenêtre de
   référence glisse et « apprend » la dérive : seuil difficile à fixer, dérives lentes détectées tardivement.
2. **z-score robuste / EWMA seul** — simple et explicable, mais univarié (aucune vue combinée).
3. **Combinaison** (retenue) : HST pour le caractère inhabituel de la *combinaison* de constantes, z-score robuste
   (médiane/MAD, référence qui n'absorbe pas les valeurs anormales) pour nommer les constantes en cause.

## Décision

Option 3 (`app/anomaly/detector.py`, détecteur `half-space-trees+robust-z/1`) :
- caractéristiques = moyenne par constante de chaque lot, normalisées par des bornes physiologiques fixes ;
  arbres créés après 60 lots d'apprentissage (rejoués), 10 arbres, hauteur 6, fenêtre 50, graine fixe
  (≈ 0,25 Mio par patient, contre ≈ 2,4 Mio avec 25 arbres de hauteur 8, à qualité de détection égale sur nos
  séries) ;
- candidat si |z| ≥ 5, ou |z| ≥ 3,5 avec un score HST ≥ 0,6 ; émission après 3 candidats consécutifs (anti-rebond),
  puis 30 lots de silence sauf passage d'`INFO` à `WATCH` ; score = max(HST, |z|/10) borné à [0, 1] ;
  `WATCH` si score ≥ 0,8.

## Validation

`tests/test_anomaly_detector.py` sur 10 graines : aucune pré-alerte sur un patient stable ni sur un pic isolé ;
dérive (glycémie +1,5 mg/dL et FC +0,25/min par lot) signalée dans les 60 lots, glycémie nommée, escalade vers
`WATCH`, nombre d'émissions borné par la période de silence.

## Conséquences

- Positif : explicable (constantes et sens de la dérive dans `explanation`), robuste aux pics, mémoire bornée
  (fenêtres fixes, LRU de `ANOMALY_MAX_PATIENTS` = 100 détecteurs).
- Négatif : importer River coûte ≈ 75 Mio (paquet `river.tree` requis par Half-Space Trees) ; le service tient
  dans la limite de 256 Mio mais avec peu de marge (mesure locale : ≈ 225 Mio après démarrage).
- Négatif : seuils calibrés sur données synthétiques — à recalibrer sur les scénarios du simulateur ; la
  normalisation par bornes fixes suppose des unités UCUM conformes au contrat.
