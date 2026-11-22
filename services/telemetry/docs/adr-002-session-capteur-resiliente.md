---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd
---

# ADR 002 — Session de capteur résiliente sur le flux gRPC bidirectionnel

## Contexte et problème

`DeviceGateway.Connect` est un flux bidirectionnel de longue durée. Les connexions des capteurs à domicile tombent
(Wi-Fi, redémarrage) ; un capteur peut renvoyer des mesures déjà reçues ; deux connexions du même capteur peuvent se
chevaucher (connexion à demi ouverte). Exigences : jamais de panique serveur, état repris à la reconnexion, aucune
alerte en double.

## Options envisagées

1. État des règles attaché au flux (perdu à chaque déconnexion).
2. État par patient dans un registre applicatif, flux réduit à un transport.

## Décision

Option 2.

- Le registre (`app.Ingestor`) détient un **moniteur par patient** (moteur de règles, automate de chute, marques de
  séquence, sur-échantillonnage) qui survit aux flux ; une nouvelle session du même capteur **remplace** la
  précédente (fermée avec `ABORTED` / `SESSION_SUPERSEDED`).
- **Idempotent Receiver** : une mesure de séquence ≤ dernière séquence traitée est acquittée mais jamais retraitée.
  Le simulateur amorce ses séquences sur l'horloge (strictement croissantes même après redémarrage).
- **Accusé cumulatif** : `Ack.sequence` ne couvre que les mesures persistées ; le tick en cours n'est pas acquitté,
  il est traité à la fermeture puis dédoublonné au renvoi.
- Une goroutine lit le flux, la goroutine du gestionnaire est la seule à écrire (`Send` jamais concurrent) ;
  un minuteur d'une seconde complète les ticks incomplets, réessaie les alertes non persistées et acquitte.
- Intercepteur de récupération de panique, *keepalive* serveur (détection des connexions mortes), arrêt gracieux :
  les sessions se terminent en `UNAVAILABLE` pour que les capteurs se reconnectent.

## Conséquences

- Bon : tests `TestDisconnectAndReconnectResumeWithoutPanicOrDuplicateAlert` et
  `TestManyAbruptDisconnectionsNeverCrashTheServer` ; un test par mutation (déduplication désactivée) échoue.
- Mauvais : l'état est en mémoire d'une instance (pas de répartition horizontale des capteurs sans affinité) ;
  après redémarrage, seul l'épisode est reconstruit depuis la base (les compteurs de persistance repartent de zéro).
