# Runbook : événements Kafka en file de rejet (DLQ)

**Alerte** : « Événements Kafka envoyés en file de rejet » (avertissement). Le libellé
`messaging_destination_name` vaut `<topic>.dlq.<consommateur>`, par exemple
`nabd.telemetry.alerts.v1.dlq.care-orchestrator`.

**Impact** : un consommateur a reçu un événement, a échoué à le traiter après ses tentatives, et l'a mis de côté pour
ne pas bloquer la partition. L'événement n'a donc **pas produit son effet** : une alerte vitale sans intervention, un
rendez-vous absent du tableau de bord. Le budget de cet objectif est nul : chaque message est examiné.

## 1. Lire le message

Console Kafka : `https://<hôte public>/ops/kafka/` (identifiant `ops`, mot de passe `OPS_UI_PASSWORD` du secret
`nabd-secrets`). Topics → le topic `.dlq.` de l'alerte → Messages. Chaque message garde :

- la **valeur** d'origine (CloudEvent) et ses en-têtes, dont `traceparent` ;
- `dlq_original_topic` : le topic d'où il vient ;
- `dlq_reason` : l'erreur du dernier essai ;
- `dlq_attempts` : le nombre d'essais.

## 2. Comprendre

- Le `traceparent` donne le `trace_id` : Grafana → Explore → Tempo → la trace montre l'étape qui a échoué dans le
  consommateur.
- Logs du consommateur : `oc logs deployment/<consommateur> | grep <identifiant de l'événement>`.

| `dlq_reason` | Cause probable | Action |
|---|---|---|
| Erreur de désérialisation, champ manquant | Producteur et consommateur sur deux versions du contrat AsyncAPI | Corriger le producteur ou rendre le consommateur tolérant (PR) ; le contrat fait foi |
| Ressource introuvable (patient, alerte) | Événement arrivé avant la donnée qu'il référence | Rejouer le message une fois la donnée présente |
| Dépendance indisponible (Temporal, base) | Panne passagère qui a duré plus que les tentatives | Vérifier que la dépendance est revenue, puis rejouer |

## 3. Rejouer

Une fois la cause corrigée, republier la valeur et les en-têtes d'origine sur `dlq_original_topic` (console Kafka →
topic d'origine → *Produce message*). Les consommateurs sont idempotents : un message déjà traité en partie n'a pas
d'effet en double.

## 4. Clore

Le compteur sur 10 min retombe à zéro et l'alerte se résout. Les messages rejoués restent dans la DLQ (rétention
14 jours) comme trace de l'incident.
