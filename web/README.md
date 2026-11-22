# web — client Web de Nabd

Client Web **unique** de la plateforme (React 19, TypeScript strict). Il consomme **tous** les protocoles de Nabd à
travers la passerelle (`http://localhost:8000`) et sert de vitrine à l'interopérabilité pendant la démonstration.
Interface en français, responsive, utilisable au clavier.

| Espace | Rôle(s) Keycloak | Écrans | Protocoles |
|---|---|---|---|
| **Patient** `/patient` | `patient` | Dossier et coordonnées, rendez-vous (prise, déplacement, annulation), ordonnances, couverture CNAM, assistant | REST (portail), REST/FHIR (médiation), REST (IA) |
| **Soignant** `/soignant` | `medecin`, `infirmier` | Liste filtrée et paginée, vue 360°, constantes en direct, score NEWS2, fil d'alertes, fiches d'intervention avec BPMN en direct, acquittement / fausse alerte | GraphQL + SSE, gRPC-Web (flux serveur et unaire) |
| **Administration** `/admin` | `admin` | État de la plateforme, simulateur, laboratoire de protocoles, explorateur SOAP, traduction en bordure, liens d'exploitation | REST, SOAP brut, JSON→SOAP en bordure |

## Ce que chaque protocole apporte à l'écran

| Protocole | Route de la passerelle | Usage |
|---|---|---|
| OIDC Authorization Code + PKCE | `/auth/realms/nabd` | Connexion (`oidc-client-ts`, client public `nabd-web`), rôles lus dans `realm_access.roles` |
| REST (OpenAPI 3.1) | `/api/portal/v1` | Dossier (`PATCH` *merge-patch* + `If-Match`), rendez-vous (`Idempotency-Key` à la création, `If-Match` au déplacement), ordonnances |
| REST / FHIR R5 | `/api/hub` | `CoverageEligibilityRequest/$check`, `ExplanationOfBenefit`, `/translate` (laboratoire) |
| GraphQL | `/api/graphql` | Liste des patients (filtres + pagination Relay), vue 360° en **une** requête, interventions, mutations médicales |
| GraphQL sur SSE | `/api/graphql` | `alertRaised`, `interventionUpdated` (étape active du BPMN) |
| gRPC-Web | `/api/telemetry` | `MonitoringService.WatchVitals` (flux serveur → moniteur), `GetVitalsWindow` (NEWS2), `AlertService.ListAlerts` |
| REST | `/api/ai`, `/api/simulator` | Assistant patient, déclenchement des scénarios |
| SOAP 1.1 / 1.2 | `/soap/cnam`, `/soap/cnam/soap12`, `/soap/cnam.wsdl` | Explorateur SOAP (enveloppe complète, WS-Security assemblé dans le navigateur) |
| JSON → SOAP → JSON | `/api/cnam-json/droits` | Démonstration du *Message Translator* en bordure |

Les erreurs de tous ces protocoles passent par un seul modèle (`src/api/problem.ts`) : RFC 9457 `problem+json`,
`OperationOutcome` FHIR, `extensions.code` GraphQL et statuts gRPC sont affichés en français par `ErrorNotice`.

## Organisation du code

```
src/
  api/        problem.ts (modèle d'erreur) · rest/ (openapi-fetch) · graphql/ (urql + graphql-sse) · grpc/ (Connect gRPC-Web)
              */generated/ : types générés depuis contracts/ (ne pas modifier à la main)
  auth/       session OIDC, rôles, garde d'espace, écran de connexion
  components/ ui/ (primitives façon shadcn/ui) · bpmn/ (diagramme en direct) · vitals/ (moniteur, NEWS2)
  routes/     patient/ · clinician/ · admin/
  i18n/       fr.json (toutes les chaînes), clés vérifiées à la compilation
  router.tsx  arbre de routes typé (TanStack Router) et gardes par rôle
nginx/        gabarits nginx et script de génération de /config.js
scripts/      sync-bpmn.mjs · codegen-rest.mjs
docs/         décisions d'architecture propres au client (ADR)
```

## Commandes

Node 22 ou plus récent. Depuis `web/` :

| Commande | Effet |
|---|---|
| `npm ci` | Installe les dépendances (versions exactes, `package-lock.json`) |
| `npm run dev` | Serveur de développement sur `http://localhost:5173` (origine autorisée par Keycloak et par le CORS de la passerelle) |
| `npm test` | Tests unitaires et de composants (Vitest, Testing Library, MSW) — aucune infrastructure requise |
| `npm run lint` | ESLint (règles strictes typées, hooks React, accessibilité JSX) |
| `npm run build` | Synchronisation du BPMN, vérification de types (`tsc -b`), build de production dans `dist/` |
| `npm run codegen` | Régénère les types REST (openapi-typescript), GraphQL (GraphQL Code Generator) et gRPC (Buf + protobuf-es) depuis `../contracts` |
| `npm run test:int` | Tests d'intégration contre la plateforme démarrée (**phase conteneurs uniquement**) |

### Tests locaux

`npm test` exécute 20 fichiers / 135 tests sans réseau ni conteneur : gardes par rôle, rendu des erreurs
(problem+json, GraphQL, gRPC), parcours couverture CNAM, rendez-vous (clé d'idempotence, `If-Match`), dossier
(*merge-patch*), surlignage BPMN, tampon des constantes, enveloppes SOAP et WS-Security.

### Tests reportés à la phase conteneurs

`src/api/gateway.int.test.ts` (suffixe `.int.test.ts`, exclu de `npm test`) pilote les vrais clients REST, FHIR,
GraphQL et gRPC-Web à travers la passerelle, avec des jetons obtenus par le client Keycloak `nabd-e2e`
(réservé au développement). À lancer avec `npm run test:int` une fois `docker compose --profile apps up` démarré.

## Diagramme BPMN

Le modèle `docs/architecture/diagrams/emergency-care.bpmn` (identifiants d'éléments = valeurs de
`InterventionStep`) est copié dans `public/` par `scripts/sync-bpmn.mjs` avant `dev` et `build`. Tant qu'il n'existe
pas, le client affiche un diagramme de remplacement construit à partir des mêmes identifiants : le surlignage
fonctionne à l'identique.

## Configuration à l'exécution

Rien n'est figé au build : `/config.js` définit `window.__NABD_CONFIG__`. En développement, c'est
`public/config.js` ; dans le conteneur, le fichier est généré au démarrage par `nginx/40-nabd-config.sh`.

| Variable d'environnement (conteneur) | Défaut | Rôle |
|---|---|---|
| `NABD_GATEWAY_URL` | `http://localhost:8000` | Origine de la passerelle ; ajoutée à `connect-src` de la CSP |
| `NABD_OIDC_AUTHORITY` | `<passerelle>/auth/realms/nabd` | Émetteur OIDC |
| `NABD_OIDC_CLIENT_ID` | `nabd-web` | Client OIDC public |
| `NABD_GRAFANA_URL` | `http://localhost:3000` | Lien « Outils d'exploitation » |
| `NABD_TEMPORAL_UI_URL` | `http://localhost:8233` | Lien « Outils d'exploitation » |
| `NABD_KAFKA_UI_URL` | `http://localhost:8090` | Lien « Outils d'exploitation » |
| `NABD_DEMO_MODE` | `false` | `true` : l'écran de connexion liste les comptes fictifs de démonstration (identifiants et mots de passe du realm de développement). Ces valeurs sont écrites dans `/config.js` au démarrage ; elles ne figurent jamais dans le bundle compilé |

Le bloc `web` de `deploy/compose/compose.yaml` ne déclare aucune de ces variables : les valeurs par défaut de
l'image correspondent au déploiement local. Elles ne sont à définir que pour un autre environnement.

Pour la démonstration devant le jury, ajouter au bloc `web` de `compose.yaml` (fichier hors du périmètre de ce
dossier) :

```yaml
    environment:
      NABD_DEMO_MODE: "true"
```

Sans cette variable, l'écran de connexion n'affiche aucun compte. En développement (`npm run dev`), la liste vient
de `public/config.js`.

## Image

`web/Dockerfile` (contexte = racine du dépôt) : build avec `node:24.22.3-alpine3.24`, exécution avec
`nginxinc/nginx-unprivileged:1.30.6-alpine3.24` (utilisateur 101, port 8080). nginx sert l'application avec repli
d'historique, gzip, cache immuable des fichiers empreintés, en-têtes de sécurité (CSP sans script en ligne,
`frame-ancestors 'none'`) et journaux JSON. Sondes : `/`, `/health/live`, `/health/ready`.

## Sécurité côté client

- Jetons en `sessionStorage` (jamais `localStorage`), renouvellement par jeton de rafraîchissement, aucun secret
  ni mot de passe de démonstration dans le bundle. Le mot de passe WS-Security de l'explorateur SOAP reste en mémoire.
- Un refus d'authentification (HTTP 401 en REST, GraphQL ou SSE, statut gRPC `UNAUTHENTICATED`) supprime la
  session stockée ; au rechargement, un jeton d'accès expiré est d'abord renouvelé en silence.
- Moindre privilège : la connexion ne demande que `openid profile email`. La portée `delegate-ai`, qui autorise
  le copilote à agir au nom du patient, n'est demandée que lorsque le patient active l'assistant.
- Les gardes par rôle relèvent de l'ergonomie : la passerelle et chaque service revalident le jeton.
- La destination après connexion est limitée aux chemins relatifs de l'application (pas de redirection ouverte).
- GraphQL toujours en `POST` : ni requête ni variables dans les URL.

## Point d'attention en développement

En `npm run dev`, l'application (`:5173`) et la passerelle (`:8000`) n'ont pas la même origine. L'en-tête
`SOAPAction` de l'explorateur SOAP 1.1 n'étant pas dans la liste CORS de la passerelle, cet écran se teste via
`http://localhost:8000` (application servie par la passerelle, même origine) ou avec le port SOAP 1.2.
