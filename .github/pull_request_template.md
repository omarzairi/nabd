## Quoi et pourquoi

<!-- Une seule préoccupation par pull request. Lier l'issue : elle se ferme à la fusion. -->
Closes #

## Comment c'est vérifié

<!-- Commandes lancées, jobs CI, captures (Grafana, rapport ZAP, URL OpenShift). -->

## Liste de contrôle

- [ ] Commits au format Conventional Commits (`feat(k8s): …`, `ci: …`), un sujet par commit
- [ ] CI verte (tests, images, scans de sécurité)
- [ ] Aucun secret dans le diff (Gitleaks passe)
- [ ] Documentation à jour si le comportement ou le déploiement change
- [ ] Relecture demandée à un pair
