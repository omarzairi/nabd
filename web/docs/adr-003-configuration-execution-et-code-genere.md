# ADR-003 (web) — Configuration à l'exécution et code généré versionné

- Statut : acceptée
- Date : 2026-11-22
- Décideurs : équipe Nabd

## Contexte et problème

Une application monopage est un ensemble de fichiers statiques : les variables d'environnement lues au build y sont
figées. Or l'URL de la passerelle et les liens vers Grafana, Temporal UI et Kafka UI dépendent de l'environnement.
Par ailleurs, les types des API viennent des contrats (`contracts/`) ; faut-il les générer à chaque build d'image ?

## Facteurs de décision

- Une seule image pour tous les environnements (configuration dans l'environnement, « twelve-factor »).
- Politique de sécurité de contenu stricte : pas de script en ligne.
- Build d'image reproductible, sans accès réseau au registre de schémas Buf.
- Les contrats restent la source de vérité.

## Options envisagées

1. **`/config.js` généré au démarrage du conteneur + code généré versionné** (retenue).
2. Variables `VITE_*` figées au build, une image par environnement.
3. Substitution de texte dans le bundle au démarrage (`sed` sur les fichiers JavaScript).

## Décision

- **Configuration** : `index.html` charge `/config.js`, qui définit `window.__NABD_CONFIG__`. Dans le conteneur,
  le script `nginx/40-nabd-config.sh` écrit ce fichier à partir des variables `NABD_*` avant le démarrage de nginx ;
  le même mécanisme (`envsubst`) insère l'origine de la passerelle dans `connect-src` de la CSP. Le fichier étant
  servi depuis la même origine, la CSP reste `script-src 'self'`.
- **Code généré** : les sorties d'`openapi-typescript`, de GraphQL Code Generator et de `protoc-gen-es` sont
  versionnées sous `src/api/*/generated/` et régénérées par `npm run codegen`. Elles sont exclues d'ESLint et ne
  sont jamais modifiées à la main.

## Conséquences

- Positives : la même image sert le développement, la démonstration et un éventuel déploiement Kubernetes ; le
  build d'image n'a besoin que de npm ; une dérive entre contrat et client se voit dans la revue de code (diff du
  code généré) puis à la compilation TypeScript.
- Négatives : il faut penser à relancer `npm run codegen` quand un contrat change — une vérification
  d'intégration continue (`npm run codegen && git diff --exit-code`) est le garde-fou recommandé.
- `/config.js` n'est jamais mis en cache (`Cache-Control: no-store`).

## Options écartées

- **Variables `VITE_*`** : une image par environnement, contraire à l'objectif.
- **Substitution dans le bundle** : fragile (fichiers empreintés, minification) et incompatible avec un système de
  fichiers en lecture seule.
