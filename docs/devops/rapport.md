# Rapport DevOps : livraison continue de Nabd sur OpenShift

*Brouillon, à compléter avec les résultats réels après les premières exécutions. Les passages entre crochets sont à
remplacer.*

## 1. Contexte et architecture

Nabd est une plateforme de santé connectée : dix services en sept langages (Java, Kotlin, C#, Go, Rust, Python,
TypeScript) qui communiquent en SOAP, REST, GraphQL, gRPC et par événements Kafka, derrière une passerelle APISIX
et Keycloak (OIDC). Le projet DevOps la conduit du commit à un déploiement public sur **Red Hat OpenShift**
(Developer Sandbox), sans jamais rien exécuter sur le poste de développement.

```
commit → tests (11 workflows) → 10 images GHCR (SBOM, Trivy) → kind : smoke, e2e, ZAP → OpenShift : smoke, ZAP
```

## 2. Outils et choix

| Besoin | Outil | Pourquoi |
|---|---|---|
| Orchestration CI/CD | GitHub Actions | Gratuit pour un dépôt public, exécuteurs de 16 Go, environnements |
| Registre | GHCR | À côté du code, SBOM et provenance attachés aux images |
| Manifests | Kustomize | Natif dans `kubectl`/`oc`, overlays par environnement, sans modèle à apprendre |
| Cluster de test | kind | Cluster complet jetable dans la CI, avec les UID arbitraires d'OpenShift |
| Cloud | OpenShift Developer Sandbox | Kubernetes d'entreprise gratuit, sécurité stricte par défaut (SCC) |
| Observabilité | OpenTelemetry + Grafana LGTM | Standard ouvert : même instrumentation dans les sept langages |
| Sécurité | CodeQL, Semgrep, Gitleaks, Trivy, OWASP ZAP | SAST, secrets, IaC, dépendances, images, DAST |

## 3. Kubernetes et OpenShift

[Résumer `deploy/k8s/README.md` §1 : UID arbitraires, recyclage des pods toutes les 12 h, quota, Routes, miroir
d'images. Insérer la capture de la Topology.]

## 4. Observabilité

Chaque service exporte en OTLP vers le collecteur : les **métriques** (débit, latence, erreurs ; règles RED), des
**logs** JSON portant `trace_id` et `span_id`, et des **traces** propagées en W3C Trace Context à travers HTTP, gRPC
et Kafka (CloudEvents). [Insérer : tableau de bord, trace d'une urgence, logs corrélés.]

## 5. Sécurité

- **SAST** : [nombre] alertes CodeQL/Semgrep, [n] corrigées, [n] justifiées.
- **Dépendances et images** : [résumé Trivy].
- **DAST** : ZAP baseline sur l'URL publique, scan de l'API du portail depuis son contrat OpenAPI, avec un jeton
  patient. [Alertes principales et traitement.]
- **En profondeur** : JWT validé à la passerelle puis dans chaque service, NetworkPolicies en refus par défaut,
  conteneurs non-root sans capacités, secrets générés dans le cluster et jamais versionnés.

## 6. Leçons apprises

[À rédiger après coup. Pistes : les écarts entre Compose et Kubernetes (UID, DNS, ordre de démarrage) ; tester le
modèle de sécurité d'OpenShift dès la CI avec kind ; un quota serré impose des requêtes réalistes ; l'URL publique
comme seule variable d'environnement.]
