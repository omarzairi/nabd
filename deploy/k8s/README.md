# Nabd sur Kubernetes et OpenShift

La plateforme de `deploy/compose`, traduite en objets Kubernetes et déployée sur le **Red Hat Developer Sandbox for
OpenShift**, gratuit. La CI la déploie d'abord sur un cluster **kind** jetable pour les tests de bout en bout et le
DAST. Rien ne tourne sur le poste de développement.

```
deploy/k8s/
├── base/                       la plateforme : 8 composants d'infrastructure, 10 services, NetworkPolicies
│   ├── infra/                  PostgreSQL, Kafka (+ Job des topics), Kafka UI, Temporal, Keycloak, APISIX, otel-lgtm
│   ├── apps/                   cnam-soap … web (Deployment + Service chacun)
│   └── kustomization.yaml      ConfigMaps générées depuis platform/ (source unique partagée avec Compose)
├── overlays/
│   ├── openshift-sandbox/      Routes TLS (passerelle, Grafana)
│   └── kind/                   UID arbitraires comme OpenShift (CI)
└── scripts/
    ├── deploy.sh               déploiement complet et idempotent
    ├── bootstrap-secrets.sh    Secrets aléatoires, créés une seule fois
    ├── smoke-test.sh           contrôles de bout en bout par l'URL publique
    └── create-ci-deployer.sh   identité de déploiement de GitHub Actions (une fois)
```

## 1. Ce qu'OpenShift change, et comment c'est traité

| Contrainte du Developer Sandbox | Réponse |
|---|---|
| Conteneurs sous un **UID aléatoire**, groupe 0 (SCC `restricted-v2`) | Aucun `runAsUser` figé. Kafka démarre sans le lanceur de l'image, qui réécrit sa configuration ; APISIX s'exécute depuis une copie inscriptible (emptyDir) ; PostgreSQL reçoit un répertoire de socket inscriptible. L'overlay kind impose un UID arbitraire à chaque pod : ces problèmes apparaissent en CI, pas sur le sandbox. |
| **Pods supprimés après 12 h** de fonctionnement | Tout est piloté par un contrôleur (Deployment, StatefulSet) qui recrée le pod ; l'état vit sur des PVC (PostgreSQL, Kafka, Temporal). C'est un chaos test permanent, présenté comme tel dans la partie SRE. |
| **Quota** de 3 cœurs demandés, un seul namespace (mesuré, §4) | Requêtes CPU ≈ 2,0 cœurs au pic, mémoire ≈ 8,2 Gio (tableau §4). Mises à jour `maxSurge: 0` : jamais de pod en double. Ollama (4 Go) n'est pas déployé. |
| **NetworkPolicies fournies** par le sandbox dans chaque namespace (routeurs, console, supervision, même namespace…) | Les politiques s'additionnent : sur le sandbox, ces autorisations s'ajoutent au refus par défaut de Nabd. Nos noms sont préfixés quand ils pourraient entrer en collision (`nabd-allow-same-namespace`). Le modèle seul est testé sur kind, où aucune politique ne préexiste. |
| **Quotas par nombre d'objets** (ClusterResourceQuota, invisibles dans `oc describe quota` ; `oc describe appliedclusterresourcequota`) : 30 ReplicaSets, 30 Deployments, 50 pods, 30 Services, 100 ConfigMaps, 100 Secrets | Aucun historique de ReplicaSet (`revisionHistoryLimit: 0`) : avec 14 Deployments (Kafka UI compris), 14 ReplicaSets en régime établi, 28 pendant un déploiement complet, à deux du plafond ; un Deployment de plus impose de revoir ce budget. 17 Services sur 30. Avec l'historique par défaut, le troisième déploiement était refusé. Un retour arrière est un redéploiement d'un commit antérieur par le pipeline. |
| **Pas d'opérateur** installable | Kafka en StatefulSet KRaft mono-nœud (pas de Strimzi), pas d'Argo CD : le déploiement est poussé par GitHub Actions. |
| Accès public par **Route** | Route `nabd` (TLS edge, redirection HTTP→HTTPS, HSTS, délai de 1 h pour SSE et flux gRPC-Web) vers la passerelle ; Route `grafana`. Le reste n'est joignable que dans le namespace. Kafka UI et l'interface Temporal, sans authentification propre, n'ont pas de Route : la passerelle les sert sous `/ops/`, derrière une authentification basique (§5). |
| Limites de pull **Docker Hub** partagées par tous les locataires | Les images Docker Hub sont copiées sur GHCR (`nabd-mirror`) par la CI, puis, avec les dix images Nabd, **promues dans le registre intégré du sandbox**. Les pods tirent `image-registry.openshift-image-registry.svc:5000/<namespace>/…` : ni jeton de pull, ni limite Docker Hub côté cluster. |
| **Accès de 30 jours**, renouvelable, cluster effacé à l'expiration | Tout est reconstruit depuis Git : un nouveau sandbox, c'est `create-ci-deployer.sh` puis une exécution du pipeline. |

L'URL publique ne figure dans aucun fichier : `deploy.sh` lit l'hôte que génère la Route, puis le publie dans la
ConfigMap `nabd-public`. Keycloak l'utilise pour l'émetteur des jetons et les URL de redirection du client web, la
passerelle pour l'émetteur accepté et le CORS, les services pour valider les jetons.

## 2. Déployer depuis GitHub Actions (cible)

1. Créer le sandbox sur <https://developers.redhat.com/developer-sandbox>, puis copier la commande `oc login` depuis la
   console (menu utilisateur → *Copy login command*).
2. Une seule fois, connecté avec `oc login` :
   ```bash
   bash deploy/k8s/scripts/create-ci-deployer.sh
   ```
   Le script crée un ServiceAccount `github-deployer` limité au rôle `edit` du namespace, avec un jeton longue durée,
   et affiche les valeurs à reporter dans GitHub (*Settings → Secrets and variables → Actions*) :
   variables `OPENSHIFT_SERVER` et `OPENSHIFT_NAMESPACE`, secret `OPENSHIFT_TOKEN`.
3. Facultatif : secret `ANTHROPIC_API_KEY` pour l'IA générative. Sans lui, le copilote utilise ses règles.
4. Pousser sur `main`. Le workflow `delivery` teste, publie les images sur GHCR, déploie sur kind, les promeut
   dans le registre du sandbox, y déploie, et affiche l'URL publique dans l'environnement GitHub
   `openshift-sandbox`. Les paquets GHCR peuvent rester privés.
5. Dépôt privé : les exécuteurs de 2 vCPU ne peuvent pas accueillir la plateforme sur kind. Cette étape est
   sautée, et les scénarios Playwright tournent sur l'URL publique du sandbox. Rendre le dépôt public rétablit
   l'étape kind, CodeQL et l'envoi des résultats dans *Security → Code scanning*.

## 3. Déployer à la main

Avec `oc` (ou `kubectl`) connecté au namespace du sandbox, les images étant promues par une exécution du
pipeline :

```bash
export KUBECTL=oc
export IMAGE_REGISTRY=image-registry.openshift-image-registry.svc:5000/$(oc project -q) IMAGE_TAG=<sha du commit>
export MIRROR_REGISTRY=$IMAGE_REGISTRY
bash deploy/k8s/scripts/deploy.sh openshift-sandbox
bash deploy/k8s/scripts/smoke-test.sh "https://$(oc get route nabd -o jsonpath='{.spec.host}')"
```

Pour inspecter le rendu sans rien déployer, puis le faire valider par l'API du cluster sans rien enregistrer :

```bash
kubectl kustomize --load-restrictor LoadRestrictionsNone deploy/k8s/overlays/openshift-sandbox > /tmp/nabd.yaml
oc apply --dry-run=server -f /tmp/nabd.yaml
```

L'option `--load-restrictor` est nécessaire : les fichiers de configuration restent dans `platform/` pour ne pas
dupliquer ce que Compose utilise. Les ConfigMaps générées portent un hachage de leur contenu : modifier un fichier de
`platform/` redémarre les pods qui l'utilisent.

## 4. Budget de ressources

| Composant | CPU demandé | Mémoire (= limite) | Stockage |
|---|---|---|---|
| PostgreSQL | 100m | 384 Mi | PVC 2 Gi |
| Kafka | 150m | 640 Mi | PVC 5 Gi |
| Kafka UI (JVM, lecture seule) | 50m | 384 Mi | emptyDir 64 Mi |
| Temporal | 100m | 384 Mi | PVC 1 Gi |
| Keycloak | 300m | 1 Gi | — |
| APISIX | 100m | 256 Mi | emptyDir |
| otel-lgtm (Grafana, Prometheus, Tempo, Loki) | 200m | 2 Gi | emptyDir 4 Gi |
| cnam-soap, integration-hub (JVM) | 150m + 200m | 512 Mi chacun | — |
| patient-portal, clinical-dashboard, ai-copilot | 100m chacun | 256 / 256 / 320 Mi | — |
| telemetry, care-orchestrator, mcp-server, device-simulator, web | 50m, 50m, 50m, 50m, 20m | 128 / 128 / 256 / 64 / 64 Mi | — |
| **Total** | **≈ 1,9 cœur** | **≈ 7,4 Gio** | **8 Gi de PVC** |

Plus le Job `kafka-init` (100m, 768 Mi, quelques secondes) : au pic, ≈ 2,0 cœurs et ≈ 8,2 Gio. Les limites
totalisent ≈ 14 cœurs et ≈ 8,2 Gio. Kafka UI ne demande que 50m : la JVM démarre lentement (une à deux minutes),
puis ne sert qu'un seul utilisateur ; son tas est plafonné à la moitié de la limite (`-XX:MaxRAMPercentage=50`).

Quota mesuré sur le sandbox le 27/11/2026 (`oc describe quota`, `oc get limitrange`) :

| Quota | Requêtes | Limites | Marge de Nabd |
|---|---|---|---|
| `compute-deploy` (pods sans échéance : tout Nabd) | 3 cœurs, 30 Gio | 30 cœurs, 30 Gio | CPU : 1,0 cœur ; mémoire : 22 Gio |
| `compute-build` (pods à échéance, builds) | 3 cœurs, 14 Gio | 20 cœurs, 14 Gio | non utilisé |
| `storage` | 80 Gi, 10 PVC ; éphémère 15 Gi | éphémère 15 Gi | 3 PVC, 8 Gi |
| LimitRange (conteneur sans valeurs) | 10m, 64 Mi | 1 cœur, 1000 Mi | tous les conteneurs fixent les leurs |

Le CPU est la vraie contrainte. La mémoire a de la marge : un service tué pour `OOMKilled` peut recevoir plus sans
risque pour le quota.

## 5. Exploitation

```bash
oc get pods                                    # état ; les pods ont au plus 12 h d'âge sur le sandbox
oc logs deploy/care-orchestrator -f            # logs JSON (aussi dans Grafana → Loki)
oc get secret nabd-secrets -o jsonpath='{.data.OPS_UI_PASSWORD}' | base64 -d   # mot de passe de l'utilisateur ops
oc rollout restart deploy/<service>            # redémarrage propre
```

**Outils d'exploitation.** Kafka UI (topics, messages, en lecture seule) et l'interface Temporal (workflows) n'ont
pas d'authentification propre, et Kafka transporte les constantes vitales des patients : ils n'ont pas de Route et
passent par la passerelle, qui exige une authentification basique (utilisateur `ops`, mot de passe
`OPS_UI_PASSWORD` du Secret `nabd-secrets`, lu par la commande ci-dessus) :

- `https://<hôte de la Route nabd>/ops/kafka/` : Kafka UI ;
- `https://<hôte de la Route nabd>/ops/temporal/` : interface Temporal, namespace `nabd`.

Le client web y renvoie depuis sa page d'outils (ConfigMap `nabd-public`). Le navigateur demande le mot de passe une
fois, puis le joint à chaque requête de la console. Sans passer par la passerelle :
`oc port-forward svc/temporal 8233`, puis `http://localhost:8233/ops/temporal/`.

**Thème de connexion.** La page de connexion de Keycloak utilise le thème `nabd` (`platform/keycloak/themes/nabd`,
parent `keycloak.v2`) : couleurs, polices et tracé du client web, textes en français. Il est monté dans
`/opt/keycloak/themes/nabd` depuis la ConfigMap générée `keycloak-theme` (police et photo en `binaryData`, environ
400 Kio pour un plafond de 1 Mio). Le realm n'étant importé qu'une fois, `deploy.sh` applique à chaque déploiement
`loginTheme` et les langues (`fr` par défaut, `en`, `ar`) avec `kcadm.sh`, exécuté dans le pod Keycloak avec ses
propres identifiants d'administration. Les navigateurs réglés en anglais voient la même page, en anglais.

Repartir de zéro (efface les données de démonstration) : `oc delete secret nabd-secrets cnam-signing` et
`oc delete pvc --all`, puis relancer `deploy.sh`. Les mots de passe des bases sont fixés à leur première
initialisation : ne jamais supprimer `nabd-secrets` en gardant les PVC.

## 6. À vérifier au premier déploiement

Le 27/11/2026, l'API du sandbox a accepté les 47 objets en dry run côté serveur, puis l'infrastructure (sans les
dix services, dont les images n'étaient pas encore publiées) y a été déployée. Points observés, et ceux qui restent :

- [x] **otel-lgtm sous UID arbitraire** : Tempo 3 écrit aussi dans `/var/tempo` (emptyDir ajouté). Grafana répond
      sur sa Route avec les tableaux de bord Nabd.
- [x] **APISIX sous UID arbitraire** : la copie du répertoire de l'image ne doit modifier ni le point de montage
      (propriété de root) ni les liens `logs/*.log` vers `/dev/stdout`.
- [x] **APISIX et noms courts** : `keycloak:8080` se résout (découverte OIDC servie par la Route).
- [x] **Premier démarrage de Keycloak** : prêt en moins de 6 minutes avec 300m de CPU.
- [x] **PostgreSQL** : `initdb` sous UID arbitraire, les bases créées.
- [x] **Quota** : 1,9 cœur demandé sur 3, 7,8 Gio sur 30 (§4).
- [x] **NetworkPolicy des routeurs** : la politique `allow-from-openshift-ingress` du sandbox laisse déjà passer
      les routeurs. Un 503 « Application is not available » viendrait alors d'un pod non prêt, pas du réseau.
- [x] **Émetteur des jetons** : l'`issuer` OIDC est l'URL publique de la Route.
- [x] **Connexion derrière le routeur** : le routeur termine TLS, et Keycloak publiait un point de jeton en
      `http://`, refusé par la CSP du client web. APISIX garde désormais les en-têtes `X-Forwarded-*` venant du
      réseau du cluster, et Keycloak les applique (`KC_PROXY_HEADERS=xforwarded`).
- [x] **Les dix services** : premier démarrage sous UID arbitraire réussi (pipeline du 27/11), sans redémarrage.
- [ ] **Outils d'exploitation** (ajoutés après ce déploiement) : `bootstrap-secrets.sh` complète le `nabd-secrets`
      existant avec `OPS_UI_PASSWORD` ; Kafka UI démarre sous UID arbitraire dans ses 384 Mi (sinon, `OOMKilled` :
      relever la limite) ; `/ops/kafka/` et `/ops/temporal/` répondent 401 sans mot de passe (smoke test), puis
      affichent les topics et les workflows avec ; les messages défilent en direct dans Kafka UI (flux SSE).
