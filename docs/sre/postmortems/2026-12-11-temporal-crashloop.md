# Postmortem : Temporal en boucle de redémarrage sous un UID arbitraire

*Analyse sans reproche : on cherche ce qui a permis l'incident, pas qui l'a causé.*

| | |
|---|---|
| Date | 11 au 12 décembre 2026 |
| Durée | environ 15 h sans livraison possible (11 déc. 19 h 33 UTC → 12 déc. 10 h 03 UTC) |
| Impact | Pipeline *Delivery* bloqué à l'étape kind ; aucun déploiement vers OpenShift. L'environnement en ligne n'a pas été touché : le pipeline s'arrête avant lui. |
| Détection | Échec du job « kind — deploy, e2e, DAST » (exécution 48859401602 et sa relance) |
| Correctif | PR #59 |

## Ce qui s'est passé

Le script de déploiement attendait la disponibilité de chaque StatefulSet et a expiré sur `temporal`. Le log du job
montrait l'expiration, et les événements Kubernetes seulement des redémarrages : `Back-off restarting failed
container`. La raison du crash n'apparaissait nulle part dans la sortie du job.

Elle était dans l'artefact `kind-evidence` que l'étape « Cluster diagnostics » publie en cas d'échec. Le log du pod
`temporal-0` se terminait par :

```
error detecting resource: user: Current requires cgo or $USER set in environment
Error: failed starting server
```

Le pod était en `CrashLoopBackOff` après 7 redémarrages.

## Cause

L'overlay kind reproduit volontairement le modèle de sécurité d'OpenShift : chaque conteneur tourne sous un UID
arbitraire, sans entrée dans `/etc/passwd`. L'image `temporalio/temporal` est le serveur de développement de la CLI
Temporal, écrit en Go et compilé sans cgo. Au démarrage, sa détection de ressources OpenTelemetry appelle
`os/user.Current()`. Sans cgo et sans entrée passwd, cette fonction n'a qu'une source : la variable `$USER`. Le
manifest ne définissait que `HOME`.

La configuration n'avait pas changé depuis la dernière exécution verte (2 décembre). L'hypothèse la plus probable,
non confirmée, est une reconstruction de l'image en amont sous la même étiquette `1.10.1`, avec une version de la
détection de ressources qui appelle désormais `os/user`.

## Ce qui a bien marché

- **kind avant OpenShift.** Le cluster jetable de la CI tourne avec les mêmes UID arbitraires que le bac à sable : la
  panne a été arrêtée avant l'environnement en ligne.
- **L'artefact de diagnostic** contenait la réponse ; il a suffi de le télécharger.

## Ce qui a coûté du temps

Le log du job ne montrait pas la sortie du conteneur précédent. Pour un pod en boucle de redémarrage, c'est
précisément là que se trouve la cause : `kubectl logs --previous`.

## Actions

| Action | État |
|---|---|
| Définir `USER=temporal` dans `deploy/k8s/base/infra/temporal.yaml` (vaut pour kind et OpenShift) | Fait, PR #59 |
| `deploy.sh` affiche la sortie du conteneur précédent de chaque pod qui a redémarré quand un déploiement échoue | Fait, PR #59 |
| L'artefact `kind-evidence` garde aussi `*.previous.log` | Fait, PR #59 |
| Épingler les images tierces par empreinte (`@sha256:`) dans le miroir, pour qu'une reconstruction en amont ne change pas le déploiement sans PR | À faire |
| Alerte « Service muet » : un service qui se tait en production est signalé en 5 minutes | Fait (`docs/sre/README.md`) |
