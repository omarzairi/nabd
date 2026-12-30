# Runbook : budget d'erreur consommé trop vite

**Alertes** : « Disponibilité : budget d'erreur consommé 14 fois trop vite » (critique) et « … 6 fois trop vite »
(avertissement). Le libellé `service_name` désigne le service qui renvoie des erreurs serveur.

**Impact** : des appels échouent pour les patients, les soignants ou les autres services. Selon le service, une
alerte vitale peut ne pas atteindre le tableau de bord clinique, ou un rendez-vous peut ne pas être réservé.

## 1. Mesurer (2 minutes)

1. Grafana → tableau de bord **Nabd — SLO et budget d'erreur** : quel service, depuis quand, budget restant.
2. Tableau **Nabd — Signaux d'or par service**, variable `service` sur le service en cause : panneau « Erreurs par
   code » (quel code HTTP ou gRPC) et « Trafic par route / méthode » (quelle route).
3. Le pic coïncide-t-il avec un déploiement ? GitHub → Actions → *Delivery*, ou :

   ```bash
   oc rollout history deployment/<service>
   oc get pods -l app.kubernetes.io/name=<service>
   ```

## 2. Comprendre

- **Traces** : Grafana → Explore → Tempo, recherche `{ resource.service.name = "<service>" && status = error }`.
  La trace montre l'étape qui échoue : base de données, appel gRPC vers un autre service, Kafka, CNAM.
- **Logs** : Explore → Loki, `{service_name="<service>"} |~ "(?i)error"`. Chaque ligne porte `trace_id` : le
  rechercher dans Tempo ouvre la trace complète de la requête.
- **Dépendance tombée ?** Si toutes les erreurs viennent d'un appel sortant, l'alerte « Service muet » du service
  appelé est souvent active aussi : traiter celle-là d'abord ([service-muet.md](service-muet.md)).

## 3. Rétablir

| Cause | Action |
|---|---|
| Déploiement récent | `oc rollout undo deployment/<service>`, puis revert de la PR fautive |
| Pod en mauvais état (mémoire, connexion perdue) | `oc delete pod <pod>` : le Deployment en recrée un |
| PostgreSQL saturé ou redémarré | `oc logs statefulset/postgres`, vérifier le quota : `oc describe quota` |
| Dépendance externe (CNAM, modèle de langage) | Rien à forcer : le disjoncteur s'ouvre et la réponse est dégradée ; surveiller le retour |

## 4. Clore

- Le burn rate sur 5 min retombe sous 6 : l'alerte se résout seule.
- Si plus de 20 % du budget mensuel est parti, rédiger un postmortem dans [`../postmortems/`](../postmortems/).
