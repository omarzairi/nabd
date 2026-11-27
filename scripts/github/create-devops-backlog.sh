#!/usr/bin/env bash
# =====================================================================================================================
# Nabd — create the DevOps backlog on GitHub (labels, milestone, one issue per task)       docs/devops/README.md
# =====================================================================================================================
# Run once, after the repository exists on GitHub and `gh auth login` is done:
#   scripts/github/create-devops-backlog.sh                # repository of the current directory
#   GH_REPO=<owner>/<repo> scripts/github/create-devops-backlog.sh
# Each issue is then closed by the pull request that delivers it ("Closes #n" in the PR description).
# Optional: PROJECT=1 also creates a GitHub Project board (needs `gh auth refresh -s project`).
# =====================================================================================================================
set -euo pipefail

MILESTONE="Projet DevOps"
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)
echo "repository: $repo"

label() { gh label create "$1" --color "$2" --description "$3" --force >/dev/null; }
label devops 0E8A16 "Projet DevOps"
label ci-cd 1D76DB "Pipeline d'intégration et de livraison"
label containers 5319E7 "Images, Dockerfiles, Compose"
label kubernetes 326CE5 "Manifests, OpenShift, kind"
label observability FBCA04 "Métriques, logs, traces, tableaux de bord"
label security B60205 "SAST, DAST, secrets, dépendances"
label sre D93F0B "SLO, alertes, runbooks, résilience"
label docs 0075CA "Documentation et rapport"
label task C5DEF5 "Unité de travail livrée par une PR"

if ! gh api "repos/$repo/milestones" -q '.[].title' | grep -qx "$MILESTONE"; then
  gh api "repos/$repo/milestones" -f title="$MILESTONE" \
    -f description="Livraison continue de Nabd sur OpenShift : CI/CD, sécurité, observabilité, SRE." >/dev/null
fi

issue() { # issue <title> <labels> <body>
  gh issue create --title "$1" --label "$2" --milestone "$MILESTONE" --body "$3"
}

issue "Conteneuriser les dix services (images non-root, multi-étapes)" "devops,containers,task" "$(cat <<'EOF'
**Objectif.** Une image par service, construite depuis la racine (les Dockerfiles lisent `contracts/`), exécutée sans root.

**Critères d'acceptation**
- [ ] Dix Dockerfiles multi-étapes, utilisateur non-root, port non privilégié
- [ ] `deploy/compose/compose.yaml` démarre toute la plateforme (`--profile apps`)

**Preuve.** Dockerfiles de `services/*/` et `web/`, `deploy/compose/README.md`.
EOF
)"

issue "Manifests Kubernetes (Kustomize) de toute la plateforme" "devops,kubernetes,task" "$(cat <<'EOF'
**Objectif.** Traduire la plateforme Compose en objets Kubernetes : Deployments/StatefulSets, Services, sondes, requêtes/limites, contextes de sécurité restreints, NetworkPolicies.

**Critères d'acceptation**
- [ ] `kubectl kustomize --load-restrictor LoadRestrictionsNone deploy/k8s/overlays/<overlay>` rend sans erreur
- [ ] Aucun conteneur root, aucune capacité Linux, jeton de compte de service non monté
- [ ] Trafic entrant refusé par défaut

**Preuve.** `deploy/k8s/base/`, `deploy/k8s/README.md`.
EOF
)"

issue "Overlays OpenShift Sandbox et kind" "devops,kubernetes,task" "$(cat <<'EOF'
**Objectif.** Un overlay par environnement : Routes TLS sur le Developer Sandbox ; kind en CI avec des UID arbitraires comme OpenShift.

**Critères d'acceptation**
- [ ] Routes `nabd` (passerelle) et `grafana` en TLS edge
- [ ] kind : chaque pod tourne avec un UID élevé et le groupe 0

**Preuve.** `deploy/k8s/overlays/`.
EOF
)"

issue "Scripts de déploiement, secrets et smoke test" "devops,kubernetes,task" "$(cat <<'EOF'
**Objectif.** Un déploiement reproductible en une commande : URL publique lue sur la Route, secrets générés une fois, images épinglées, attente de chaque charge de travail, vérification de bout en bout.

**Critères d'acceptation**
- [ ] `deploy/k8s/scripts/deploy.sh openshift-sandbox` idempotent
- [ ] `deploy/k8s/scripts/smoke-test.sh <url>` vert sur la plateforme déployée

**Preuve.** Sortie du job `openshift` de `delivery.yml`.
EOF
)"

issue "Pipeline CI : tests puis images publiées sur GHCR" "devops,ci-cd,task" "$(cat <<'EOF'
**Objectif.** Sur `main`, tester chaque service puis construire et publier les dix images (SBOM, provenance), scannées par Trivy.

**Critères d'acceptation**
- [ ] Étape de tests = les workflows par service, réutilisés
- [ ] Images `ghcr.io/<owner>/nabd-<service>:<sha>` et `:latest`

**Preuve.** Onglet Packages du dépôt, job `images`.
EOF
)"

issue "Pipeline CD : kind (e2e) puis OpenShift Sandbox" "devops,ci-cd,kubernetes,task" "$(cat <<'EOF'
**Objectif.** Déployer chaque version sur un cluster kind jetable (smoke + Playwright), puis sur le Developer Sandbox si tout est vert.

**Critères d'acceptation**
- [ ] Job `kind` vert (smoke test, scénarios Playwright)
- [ ] Job `openshift` : environnement GitHub `openshift-sandbox` avec l'URL publique

**Preuve.** Exécution de `delivery.yml`, page Environments.
EOF
)"

issue "SAST, secrets, IaC et dépendances" "devops,security,task" "$(cat <<'EOF'
**Objectif.** Analyse statique du code (CodeQL, Semgrep), recherche de secrets (Gitleaks), mauvaises configurations et dépendances vulnérables (Trivy).

**Critères d'acceptation**
- [ ] `security.yml` vert, résultats dans Security → Code scanning
- [ ] Chaque alerte critique ou haute triée (corrigée ou justifiée)

**Preuve.** Captures de Code scanning, `docs/devops/README.md`.
EOF
)"

issue "DAST : OWASP ZAP sur la plateforme déployée" "devops,security,task" "$(cat <<'EOF'
**Objectif.** Scanner l'API en fonctionnement : scan de base du client web et de la passerelle, scan de l'API du portail depuis son contrat OpenAPI (avec un jeton patient).

**Critères d'acceptation**
- [ ] Rapports ZAP publiés en artefacts (kind et OpenShift)
- [ ] Alertes triées dans le rapport final

**Preuve.** Artefacts `zap-*` des exécutions de `delivery.yml`.
EOF
)"

issue "Observabilité : preuves métriques, logs, traces" "devops,observability,task" "$(cat <<'EOF'
**Objectif.** Montrer les trois signaux sur la plateforme déployée : métriques (nombre de requêtes, latence), logs JSON structurés, traces distribuées de bout en bout.

**Critères d'acceptation**
- [ ] Tableaux de bord Grafana « golden signals » et « métier » alimentés
- [ ] Une trace complète d'une urgence (passerelle → services → Kafka → Temporal) dans Tempo
- [ ] Logs corrélés à la trace (trace_id) dans Loki

**Preuve.** Captures Grafana dans `docs/devops/evidence/`.
EOF
)"

issue "SRE : SLO, alertes et runbooks" "devops,sre,task" "$(cat <<'EOF'
**Objectif.** Définir les SLO du parcours d'urgence et du portail, les alertes sur budget d'erreur, et les runbooks d'exploitation (dont le recyclage des pods toutes les 12 h du sandbox).

**Critères d'acceptation**
- [ ] SLO chiffrés avec leurs SLI (PromQL)
- [ ] Règles d'alerte burn-rate
- [ ] Runbooks pour les pannes probables (Keycloak, Kafka, quota)

**Preuve.** `docs/sre/`.
EOF
)"

issue "Documentation : README et guide de déploiement" "devops,docs,task" "$(cat <<'EOF'
**Objectif.** README avec installation, lancement local, usage Docker, exemples d'API ; guide de déploiement OpenShift pas à pas.

**Critères d'acceptation**
- [ ] Un nouveau venu déploie sur son propre sandbox en suivant `deploy/k8s/README.md`

**Preuve.** `README.md`, `deploy/k8s/README.md`, `docs/devops/README.md`.
EOF
)"

issue "Rapport final (1–2 pages) et présentation" "devops,docs,task" "$(cat <<'EOF'
**Objectif.** Architecture, outils, observabilité, sécurité, Kubernetes, leçons apprises ; présentation de 10 minutes avec démonstration.

**Preuve.** `docs/devops/rapport.md` (exporté en PDF).
EOF
)"

issue "Revue croisée avec un pair" "devops,task" "$(cat <<'EOF'
**Objectif.** Relire au moins une pull request d'un camarade (commentaires constructifs et précis) et obtenir une relecture d'une PR de ce dépôt.

**Critères d'acceptation**
- [ ] Lien vers la PR relue chez le camarade
- [ ] Une PR de ce dépôt approuvée par un pair
EOF
)"

if [ "${PROJECT:-0}" = "1" ]; then
  gh project create --owner "@me" --title "Nabd — DevOps" >/dev/null
  echo "project board created: add the issues from the board (Add item → #)"
fi
echo "backlog created in $repo (milestone \"$MILESTONE\")"
