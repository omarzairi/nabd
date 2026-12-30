# Fiabilité (SRE) : objectifs, alertes, runbooks

Ce dossier décrit comment on sait que Nabd rend le service attendu, comment on est prévenu quand ce n'est plus le cas,
et quoi faire ensuite. Tout repose sur la télémétrie OpenTelemetry déjà émise par les dix services (métriques,
traces, logs) et sur la pile `grafana/otel-lgtm` déployée avec la plateforme.

| Fichier | Rôle |
|---|---|
| [`platform/observability/grafana/dashboards/nabd-slo.json`](../../platform/observability/grafana/dashboards/nabd-slo.json) | Tableau de bord « Nabd — SLO et budget d'erreur » |
| [`platform/observability/grafana/alerting/nabd-alerts.yaml`](../../platform/observability/grafana/alerting/nabd-alerts.yaml) | Règles d'alerte Grafana, provisionnées au démarrage |
| [`runbooks/`](runbooks/) | Une procédure par alerte, plus la remise en route du bac à sable |
| [`postmortems/`](postmortems/) | Analyses sans reproche des incidents réels |

## Indicateurs (SLI) et objectifs (SLO)

Les indicateurs sont mesurés côté serveur, par chaque service, à partir des métriques sémantiques OpenTelemetry. On
mesure ce que vit l'appelant (une requête servie ou non, vite ou non), pas l'état d'un processus.

| SLI | Définition | SLO (30 jours glissants) | Budget |
|---|---|---|---|
| Disponibilité | Requêtes HTTP et gRPC servies sans erreur serveur ÷ toutes les requêtes | **99,5 %** | 0,5 % des requêtes, soit 3 h 36 d'indisponibilité totale par mois |
| Latence | Requêtes HTTP servies en moins de 500 ms ÷ toutes les requêtes HTTP | **95 %** | 5 % de requêtes lentes |
| Traitement des événements | Événements Kafka traités sans passer par une file de rejet (DLQ) | **100 %** des événements cliniques | Aucun : chaque message en DLQ est examiné |

Ce qui compte comme erreur serveur :

- **HTTP** : codes 5xx. Un 4xx (jeton absent, rendez-vous déjà pris) est une réponse correcte à une mauvaise requête.
- **gRPC** : `UNKNOWN`, `DEADLINE_EXCEEDED`, `INTERNAL`, `UNAVAILABLE`, `DATA_LOSS`. `NOT_FOUND`, `INVALID_ARGUMENT`
  ou `UNAUTHENTICATED` sont des réponses voulues.

Pourquoi 99,5 % et pas 99,9 % : la plateforme tourne sur l'OpenShift Developer Sandbox, qui supprime les pods après
12 h et n'offre aucun engagement de disponibilité. Un objectif plus strict que la plateforme qui l'héberge serait
manqué par construction. Le budget de 0,5 % absorbe les redémarrages du bac à sable et les déploiements.

Le bac à sable ne garde que 12 h de télémétrie (stockage `emptyDir`, pod recréé au moins deux fois par jour). Le
tableau de bord calcule donc les SLI sur la période affichée ; en production, la même requête tournerait sur 30 jours
avec un stockage persistant.

## Alertes

Les alertes de disponibilité suivent la méthode *multi-window, multi-burn-rate* du *SRE Workbook* de Google : on
n'alerte pas sur un taux d'erreur instantané, mais sur la **vitesse** à laquelle le budget mensuel se consomme. Une
fenêtre longue prouve que le problème est significatif, une fenêtre courte prouve qu'il dure encore, ce qui évite les
alertes sur un pic déjà résorbé et fait retomber l'alerte vite après la correction.

| Alerte | Condition | Gravité | Runbook |
|---|---|---|---|
| Disponibilité : budget consommé 14 fois trop vite | taux d'erreur > 7,2 % sur 1 h **et** sur 5 min | critique | [disponibilite.md](runbooks/disponibilite.md) |
| Disponibilité : budget consommé 6 fois trop vite | taux d'erreur > 3 % sur 6 h **et** sur 30 min | avertissement | [disponibilite.md](runbooks/disponibilite.md) |
| Latence : plus d'une requête sur quatre au-delà de 500 ms | > 25 % de requêtes lentes sur 30 min **et** sur 5 min | avertissement | [latence.md](runbooks/latence.md) |
| Service muet | un service qui exportait des métriques dans l'heure n'en envoie plus depuis 5 min | critique | [service-muet.md](runbooks/service-muet.md) |
| Événements en file de rejet | au moins un message publié sur un topic `*.dlq.*` en 10 min | avertissement | [file-de-rejet.md](runbooks/file-de-rejet.md) |

À 14,4 fois le rythme nominal, 2 % du budget mensuel part en une heure et le budget est vide en deux jours : cela
justifie d'interrompre quelqu'un. À 6 fois, 5 % part en six heures : cela se traite dans la journée. Les alertes de
taux exigent aussi un minimum de trafic (30 requêtes sur la fenêtre longue), pour qu'une erreur isolée sur un
service peu sollicité ne déclenche rien.

Chaque alerte porte un lien `runbook_url` vers sa procédure et le tableau de bord `nabd-slo`. Les règles sont
provisionnées depuis des fichiers versionnés : elles ne se modifient pas dans l'interface, elles passent par une pull
request comme le reste.

**Notification.** Le bac à sable n'a ni SMTP ni messagerie d'astreinte : les alertes s'affichent dans Grafana
(Alerting → Alert rules, et le panneau « Alertes Nabd » du tableau de bord). En production, on ajouterait un point de
contact (webhook Slack, PagerDuty) dans le même dossier de provisionnement, avec son secret dans `nabd-secrets`.

## Politique de budget d'erreur

- **Budget restant > 50 %** : on livre normalement.
- **Budget restant entre 0 et 50 %** : chaque livraison sur le service concerné doit être sûre (correctif ou
  amélioration de fiabilité en priorité) ; on vérifie le tableau de bord après le déploiement.
- **Budget épuisé** : gel des nouveautés sur ce service jusqu'au retour sous l'objectif ; le travail porte sur la
  cause, et un postmortem est rédigé si l'épuisement vient d'un incident.

## Auto-réparation déjà en place

Les alertes ne sont que le dernier filet. Avant elles, la plateforme se répare seule pour les pannes courantes :

- **Sondes Kubernetes** : `startupProbe`, `readinessProbe` et `livenessProbe` sur chaque conteneur ; un service
  bloqué est redémarré, un service pas prêt est retiré du trafic.
- **Kafka** : outbox transactionnelle à l'émission, consommateurs idempotents (identifiant d'événement), tentatives
  avec attente, puis file de rejet par consommateur au lieu de bloquer la partition.
- **Temporal** : la saga d'urgence reprend là où elle s'était arrêtée après un redémarrage, avec compensation si une
  étape échoue.
- **Disjoncteurs** : l'appel SOAP à la CNAM (integration-hub) et l'appel au modèle de langage (ai-copilot) coupent
  vite quand la dépendance ne répond plus ; la couverture est alors marquée dégradée au lieu de bloquer l'urgence.
- **Livraison** : le pipeline refuse de déployer si les tests ou le cluster kind échouent, et garde les logs du
  conteneur précédent d'un pod en boucle de redémarrage (voir
  [le postmortem Temporal](postmortems/2026-12-11-temporal-crashloop.md)).
