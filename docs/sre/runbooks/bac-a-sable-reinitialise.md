# Runbook : remettre la plateforme en route après une réinitialisation du bac à sable

**Symptôme** : l'URL publique ne répond plus, `oc get pods` ne renvoie rien, et le job *OpenShift Sandbox* du
pipeline échoue à l'authentification.

**Cause** : l'essai Developer Sandbox dure 30 jours. À son renouvellement, le namespace `<utilisateur>-dev` est
recréé vide : Deployments, volumes, secrets et compte de service `github-deployer` disparaissent. Le jeton
`OPENSHIFT_TOKEN` de GitHub pointe alors vers un compte qui n'existe plus. (Le recyclage des pods toutes les 12 h est
différent : les objets restent, les pods sont recréés seuls.)

## 1. Vérifier le diagnostic

```bash
oc login ...                     # jeton personnel copié depuis la console (valable 24 h)
oc get all,pvc,secret            # namespace vide, hormis les comptes builder/default/deployer/pipeline
oc whoami --show-server          # comparer avec la variable OPENSHIFT_SERVER du dépôt
```

## 2. Recréer l'identité de déploiement

```bash
bash deploy/k8s/scripts/create-ci-deployer.sh
```

Le script crée le compte `github-deployer`, son rôle `edit` limité au namespace et un jeton longue durée. Mettre ce
jeton dans le secret GitHub `OPENSHIFT_TOKEN` (Settings → Secrets and variables → Actions) sans l'afficher, par
exemple :

```bash
oc get secret github-deployer-token -o jsonpath='{.data.token}' | base64 -d | gh secret set OPENSHIFT_TOKEN
```

Si le serveur ou le namespace ont changé, mettre aussi à jour les variables `OPENSHIFT_SERVER` et
`OPENSHIFT_NAMESPACE`.

## 3. Redéployer

GitHub → Actions → *Delivery* → *Run workflow* sur `main` (ou `gh workflow run delivery.yml --ref main`). Le
pipeline reconstruit et promeut les images dans le registre interne, régénère les secrets de la plateforme dans le
cluster (`bootstrap-secrets.sh`), applique les manifests, attend chaque déploiement puis lance le smoke test et le
scan ZAP. Compter environ 30 minutes.

La clé du modèle de langage n'est pas dans le pipeline : sans elle, l'assistant répond avec son moteur de règles. La
remettre avec `ANTHROPIC_API_KEY=… bash deploy/k8s/scripts/bootstrap-secrets.sh` depuis le poste.

## 4. Vérifier

- `oc get pods` : tous `Running` et prêts.
- Grafana → **Nabd — SLO et budget d'erreur** : les services réapparaissent en quelques minutes.
- Les données de démonstration (patients, créneaux) sont rechargées par les jobs d'initialisation ; l'historique
  des mesures repart de zéro.
