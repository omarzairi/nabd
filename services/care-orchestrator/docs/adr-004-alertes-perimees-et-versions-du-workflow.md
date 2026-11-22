---
status: accepté
date: 2026-11-22
---

# ADR-004 — Alertes périmées après la rétention, et stratégie de version du workflow

## Contexte et problème

1. **Rejeu tardif.** La garantie « une alerte, un processus » repose sur l'identifiant du workflow (`alertId`,
   politique `REJECT_DUPLICATE`). Temporal n'applique cette politique que tant que l'exécution close est conservée :
   passé la **rétention de l'espace de noms**, l'identifiant redevient libre. Or un nouveau groupe de
   consommateurs (ou un groupe dont les offsets ont expiré) relit `nabd.telemetry.alerts.v1` **depuis le début**.
   Une alerte de la semaine dernière pourrait donc démarrer un nouveau processus et dépêcher une ambulance.
2. **Évolution du code.** Un workflow Temporal est rejoué à partir de son historique : modifier l'ordre ou la
   nature de ses commandes casse les exécutions en cours (erreur de non-déterminisme). Des interventions restent
   ouvertes longtemps (attente d'acquittement sans limite).

## Décision

### Alertes périmées

Le consommateur ignore — sans effet, sans DLQ, avec un journal `WARN` — toute alerte dont `raisedAt` est plus
ancien que `ALERT_MAX_AGE` (**24 h par défaut**). Une alerte périmée n'est pas un message empoisonné : elle était
valide, elle n'est simplement plus une urgence. Elle reste visible sur le tableau de bord, qui la consomme lui-même.

Contraintes d'exploitation qui en découlent :

- la rétention de l'espace de noms Temporal doit être **supérieure ou égale** à `ALERT_MAX_AGE` (le serveur de
  développement utilise 24 h ou plus) ; sinon une fenêtre subsiste où un rejeu redémarrerait un processus ;
- le rejeu manuel d'une alerte rangée en DLQ (décision R15) doit avoir lieu dans cette fenêtre ; au-delà,
  l'opérateur traite l'alerte hors plateforme.

### Versions du workflow

- **Changement compatible** (texte d'un événement, valeur d'un délai lue à l'exécution, nouvel attribut) : déployé
  directement.
- **Changement de logique** (étape ajoutée, retirée ou déplacée, activité différente) : gardé derrière
  `workflow.GetVersion(ctx, "<changement>", workflow.DefaultVersion, 1)`, l'ancienne branche étant conservée tant
  que des exécutions antérieures existent, puis supprimée une fois la rétention écoulée. Chaque changement de ce
  type est accompagné d'un test de rejeu (`worker.WorkflowReplayer`) sur un historique exporté de l'ancienne version.
- **Refonte** : nouveau type de workflow (`EmergencyCareWorkflowV2`) ou *Worker Versioning* (Build ID) pour
  épingler les exécutions en cours sur l'ancien binaire ; les nouvelles alertes démarrent sur le nouveau.
- Les charges utiles (entrée, signaux, résultats d'activité) n'évoluent que par **ajout de champs facultatifs**.

## Conséquences

- Positif : un rejeu depuis le début du topic ne peut plus déclencher de soins pour une alerte ancienne.
- Négatif : une alerte restée plus de 24 h en DLQ n'est plus rejouable automatiquement — choix assumé.
- Négatif : aucune exécution de production n'existant encore, aucun `GetVersion` n'est présent dans le code et le
  test de rejeu sur historique n'est pas encore écrit ; la règle s'applique à partir du premier déploiement.
