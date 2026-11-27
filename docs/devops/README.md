# Projet DevOps : Nabd en livraison continue sur OpenShift

Le projet DevOps réutilise la plateforme Nabd (projet SOC) et y ajoute ce que le cours évalue : le flux GitHub
(issues, pull requests, revues), la CI/CD, les images publiées, Kubernetes dans le cloud, l'observabilité, la
sécurité (SAST et DAST) et l'exploitation (SRE). Ce document relie chaque critère de la grille à l'endroit où se
trouve sa preuve.

> Réutiliser le projet SOC et dépasser les « moins de 150 lignes » de backend : à valider avec l'enseignant avant
> la soutenance. L'argument : le travail DevOps est entièrement nouveau ; il s'applique à une plateforme réelle
> (10 services, 7 langages) plutôt qu'à une API jouet.

## Grille d'évaluation → preuves

| Critère (poids) | Ce qui est livré | Où le montrer |
|---|---|---|
| Fonctionnalité backend (10 %) | 10 services (SOAP, REST, GraphQL, gRPC, MCP), près de 1 300 tests unitaires | `README.md`, scénario d'urgence en direct sur l'URL OpenShift |
| Flux GitHub (10 %) | Une issue par tâche (`scripts/github/create-devops-backlog.sh`), une PR par tâche avec modèle, revue croisée avec un pair | Onglets Issues, Pull requests, jalon « Projet DevOps » |
| CI/CD (15 %) | `delivery.yml` : tests des 11 composants → 10 images → kind (smoke, Playwright, ZAP ; dépôt public) → promotion dans le registre du sandbox → OpenShift (smoke, ZAP, Playwright quand kind est sauté) | Onglet Actions, environnement `openshift-sandbox` |
| Conteneurisation (10 %) | 10 Dockerfiles multi-étapes non-root, Compose à profils, images GHCR avec SBOM et provenance | `services/*/Dockerfile`, `deploy/compose/`, onglet Packages |
| Observabilité (15 %) | OpenTelemetry dans chaque service : métriques (débit, latence, erreurs), logs JSON corrélés (`trace_id`), traces distribuées ; Grafana + Prometheus + Tempo + Loki | Route `grafana`, tableaux de bord « golden signals » et « métier », captures dans `docs/devops/evidence/` |
| Sécurité (10 %) | SAST : Semgrep, CodeQL (7 langages, une fois le dépôt public) ; secrets : Gitleaks ; IaC et dépendances : Trivy ; images : Trivy ; DAST : OWASP ZAP (baseline + scan d'API authentifié depuis l'OpenAPI) | Security → Code scanning (dépôt public), sinon artefacts SARIF ; artefacts `zap-*` |
| Kubernetes (10 %) | Kustomize base + overlays, sondes, requêtes/limites, NetworkPolicies, contextes de sécurité restreints ; **bonus cloud** : Red Hat OpenShift | `deploy/k8s/`, URL publique |
| Rapport et présentation (20 %) | Rapport de 1 à 2 pages, démonstration de 10 minutes | `docs/devops/rapport.md` |

## Mise en place, dans l'ordre

1. **Dépôt GitHub.** Public, il fournit des exécuteurs CI de 4 vCPU et 16 Go, gratuits et sans limite, ainsi que
   Code scanning, et il expose un portfolio. Privé (le choix actuel, `omarzairi/nabd`), le pipeline s'adapte : pas
   d'étape kind, e2e sur l'URL OpenShift, SARIF en artefacts, pas de CodeQL, et des minutes CI comptées. Aucun
   secret n'est versionné : Gitleaks le vérifie. L'enseignant et le relecteur doivent être ajoutés en
   collaborateurs tant que le dépôt est privé.
2. **Backlog.** `bash scripts/github/create-devops-backlog.sh` crée les libellés, le jalon et une issue par tâche.
3. **OpenShift.** Suivre `deploy/k8s/README.md` §2 : sandbox, `create-ci-deployer.sh`, variables et secret GitHub.
4. **Une PR par tâche.** Les branches `devops/*` découpent ce travail dans l'ordre. Chaque PR porte un
   `Closes #n` vers son issue, et chaque branche se fusionne après la précédente :

   | Branche | Issue | Contenu |
   |---|---|---|
   | `devops/01-public-url` | Overlays OpenShift et kind | Émetteur et redirections Keycloak suivent l'URL publique |
   | `devops/02-k8s-manifests` | Manifests + overlays | `deploy/k8s/base`, NetworkPolicies, overlays |
   | `devops/03-deploy-scripts` | Scripts de déploiement | `deploy.sh`, secrets, smoke test, identité CI |
   | `devops/04-delivery-pipeline` | CI puis CD | Workflows réutilisables, `delivery.yml` |
   | `devops/05-security-scans` | SAST | `security.yml`, Dependabot |
   | `devops/06-github-workflow` | Flux GitHub | Formulaires d'issue, modèle de PR, script du backlog |
   | `devops/07-docs` | Documentation, rapport | Ce dossier, guide de déploiement, README |
   | `devops/08-sandbox-fit` | Overlays OpenShift et kind | Ajustements au sandbox réel : quota mesuré, NetworkPolicies préexistantes, UID arbitraire (APISIX, Tempo) |
   | `devops/09-private-delivery` | CI puis CD | Promotion des images dans le registre du sandbox ; dépôt privé : e2e sur OpenShift, SARIF en artefacts |

5. **Revue croisée.** Relire au moins une PR d'un camarade : la note porte sur la qualité de *ses* commentaires,
   qui doivent être précis, justifiés et accompagnés d'une proposition.

## Preuves à capturer (pour le rapport et la soutenance)

Ranger les captures dans `docs/devops/evidence/` :

- [ ] Exécution verte de `delivery.yml` (vue graphe des 4 étapes)
- [ ] Onglet Packages : les 10 images, avec SBOM et provenance
- [ ] `oc get pods` sur le sandbox, et la page Topology de la console OpenShift
- [ ] Grafana : tableau « golden signals » (débit, latence p95, erreurs par service)
- [ ] Tempo : la trace d'une urgence, de la passerelle à Temporal en passant par Kafka
- [ ] Loki : les logs JSON d'une requête, retrouvés par son `trace_id`
- [ ] Code scanning : alertes CodeQL / Semgrep / Trivy triées
- [ ] Rapports ZAP (baseline et API), alertes commentées
- [ ] Une PR avec sa revue et son issue fermée
