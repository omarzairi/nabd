# Postmortem : `npm ci` refuse d'installer après une mise à jour groupée

*Analyse sans reproche : on cherche ce qui a permis l'incident, pas qui l'a causé.*

| | |
|---|---|
| Date | 25 au 30 décembre 2026 |
| Durée | 5 jours sans livraison possible (première exécution en échec : 25 déc. 19 h 58 UTC) |
| Impact | Pipeline *Delivery* arrêté au premier étage pour `web` et `clinical-dashboard` ; aucune image construite, aucun déploiement. Les exécutions des 25, 26, 27 et 30 décembre ont échoué. |
| Détection | Relance manuelle du pipeline le 30 décembre, après la réinitialisation du bac à sable |
| Correctif | PR #74 |

## Ce qui s'est passé

Le 25 décembre, Dependabot ouvre la PR #73 : le groupe npm hebdomadaire, 51 mises à jour dans trois dossiers, dont
sept changements de version majeure (TypeScript 7, eslint 10, jsdom 31, GraphQL Codegen 8…). Les deux contrôles
`lint-and-test` de la PR échouent. La PR est fusionnée le jour même malgré ces deux contrôles rouges : rien ne
l'empêchait, la branche `main` n'est pas protégée.

Chaque exécution suivante du pipeline s'arrête à `npm ci` :

```
npm error ERESOLVE could not resolve
npm error While resolving: openapi-typescript@7.13.0
npm error Found: typescript@7.1.2
npm error peer typescript@"^5.x" from openapi-typescript@7.13.0
```

et, pour `web`, la même erreur entre eslint 10.17 et `eslint-plugin-jsx-a11y` 6.10.2 (eslint jusqu'à ^9). Les
étapes suivantes dépendent de ces tests : aucune image, aucun déploiement.

## Cause

- **Technique** : deux nouvelles versions majeures n'avaient pas encore de dépendances compatibles.
- **Processus** : un groupe Dependabot qui mélange correctifs et versions majeures produit une PR qu'on ne peut pas
  fusionner en partie ; et sans protection de branche, un contrôle rouge n'empêche pas la fusion.

## Ce qui a bien marché

- Les tests de PR ont **vu** le problème dès l'ouverture de la PR.
- Le pipeline a refusé de construire et de déployer un état cassé : l'environnement en ligne n'a jamais reçu ces
  versions.

## Actions

| Action | État |
|---|---|
| Revenir aux versions de la dernière exécution verte (revert de la fusion de #73) | Fait, PR #74 |
| Dependabot : les versions majeures npm ne sont plus proposées dans le groupe ; elles se font à la main, une par une, quand leurs dépendances suivent | Fait, PR #74 |
| Protéger `main` : fusion par PR uniquement, contrôles `lint-and-test` et `docker` obligatoires | À faire (réglage du dépôt) |
| Monter TypeScript 7 et eslint 10 quand openapi-typescript et eslint-plugin-jsx-a11y les acceptent | À faire |
