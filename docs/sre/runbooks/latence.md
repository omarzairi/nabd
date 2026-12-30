# Runbook : requêtes HTTP lentes

**Alerte** : « Latence : plus d'une requête HTTP sur quatre au-delà de 500 ms » (avertissement), sur 30 min et 5 min.

**Impact** : pages lentes pour les patients et les soignants ; côté clinique, un tableau de bord qui tarde à afficher
une alerte vitale. L'objectif est 95 % des requêtes HTTP sous 500 ms.

## 1. Mesurer

1. Tableau **Nabd — Signaux d'or par service** → service en cause → « Latence HTTP (p50 / p95 / p99) » et « Trafic
   par route / méthode ». Toutes les routes ou une seule ?
2. « Saturation — mémoire du runtime » et « requêtes en cours » : le service est-il à court de ressources ?
3. Limites atteintes ?

   ```bash
   oc adm top pods          # consommation réelle
   oc describe quota        # le bac à sable plafonne les requêtes CPU/mémoire du namespace
   ```

## 2. Comprendre

Explore → Tempo, recherche `{ resource.service.name = "<service>" && duration > 500ms }`. Dans la trace, le span le
plus long désigne la cause : requête SQL, appel gRPC aval, attente Kafka, appel CNAM.

## 3. Rétablir

| Cause | Action |
|---|---|
| CPU limité (throttling) | Relever `resources.limits.cpu` du Deployment dans `deploy/k8s/base/apps/<service>.yaml` (PR), dans la limite du quota |
| Démarrage à froid d'une JVM ou d'un pod recréé | Attendre la fin du préchauffage ; si cela se répète, vérifier les redémarrages : `oc get pods` |
| Requête SQL lente | Identifier la requête dans la trace, ajouter l'index par une migration (PR) |
| Service aval lent | Suivre la latence du service appelé : c'est lui qu'il faut traiter |

## 4. Clore

L'alerte retombe quand la part de requêtes lentes repasse sous 25 % sur 5 min. Noter la cause dans l'issue de suivi.
