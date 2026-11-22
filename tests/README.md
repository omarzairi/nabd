# Tests de bout en bout et de charge

Ces suites ciblent la plateforme complète lancée par `deploy/compose`. Elles ont été écrites et vérifiées
statiquement (liste Playwright, `tsc`, analyse syntaxique des scripts k6) ; elles s'exécutent pendant la phase
conteneurs.

## Prérequis : démarrer la plateforme

```bash
scripts/dev.sh init                                   # une seule fois : crée deploy/compose/.env
docker compose -f deploy/compose/compose.yaml --profile apps up -d --build --wait
```

Le seed (`contracts/seed/seed-data.yaml`) doit être chargé : les scénarios utilisent Ahmed Ben Salah
(`0190a000-…-000000000001`, médecin traitant dr.belhadj) et Salma Jaziri (`…-000000000006`, droits CNAM fermés,
médecin traitant dr.dridi).

## `tests/e2e/` — Playwright (TypeScript)

| Spec | Scénario |
|---|---|
| `cardiac-event.spec.ts` | admin.nabd déclenche `CARDIAC_EVENT` pour Ahmed → dr.belhadj voit la fiche d'intervention avec l'étape BPMN en surbrillance en moins de 10 s → acquittement → fin du processus → numéro de feuille de soins affiché |
| `closed-rights.spec.ts` | même chaîne pour Salma Jaziri → facturation « À régulariser » affichée |
| `portal-booking.spec.ts` | Ahmed prend un rendez-vous depuis le portail patient |

La connexion passe par la vraie page Keycloak (comptes de démonstration du realm `nabd`). Les mots de passe par
défaut sont ceux du realm de démonstration ; ils peuvent être surchargés par `NABD_ADMIN_PASSWORD`,
`NABD_DEMO_PASSWORD` et `NABD_PATIENT_PASSWORD`. L'URL de base est `NABD_BASE_URL` (défaut
`http://localhost:8000`, la passerelle).

```bash
cd tests/e2e
npm ci
npx playwright install --with-deps chromium
npx playwright test            # exécution réelle (plateforme démarrée)
npx playwright test --list     # vérification sans plateforme
npm run typecheck              # tsc --noEmit
```

Les specs s'exécutent en série (un seul worker) : elles partagent le simulateur et les interventions. Les
sélecteurs suivent les libellés de `web/src/i18n/fr.json` ; ils n'ont pas encore été confrontés à une exécution
réelle et sont le premier endroit à vérifier en cas d'échec (trace Playwright conservée sur échec).

## `tests/load/` — k6

Le gRPC natif de la télémétrie (`telemetry:9090`) n'est pas publié sur l'hôte : k6 tourne donc dans le réseau
compose `nabd`. Les scripts chargent les `.proto` depuis un export buf qui inclut la dépendance `buf/validate` :

```bash
buf export contracts/proto -o tests/load/.proto
set -a; . deploy/compose/.env; set +a                # secrets des comptes de service
```

### `telemetry-stream.js` — 200 capteurs, 2 minutes, gRPC bidirectionnel

200 VU ouvrent chacun un flux `DeviceGateway/Connect` (capteurs `NBD-DEV-1001…1200`, un patient synthétique par
capteur) et envoient fréquence cardiaque, fréquence respiratoire et SpO2 toutes les secondes. Un capteur sur 20
simule un patient qui se dégrade ; un VU abonné à `AlertService/SubscribeAlerts` mesure la latence
mesure → alerte (`ingest_to_alert`, horodatage de la dernière mesure de l'évidence jusqu'à la réception).

Seuils : `ingest_to_alert` p95 < 1 s, `ingest_to_ack` p95 < 250 ms, au moins une alerte reçue, aucune erreur de flux.

```bash
docker run --rm --network nabd -v "$PWD/tests/load:/scripts" -w /scripts \
  -e SVC_SIMULATOR_CLIENT_SECRET -e SVC_DASHBOARD_CLIENT_SECRET \
  grafana/k6 run telemetry-stream.js
```

Variables : `TELEMETRY_GRPC_ADDR` (défaut `telemetry:9090`), `DEVICES`, `STREAM_SECONDS`, `SAMPLE_INTERVAL_MS`,
`ABNORMAL_EVERY`, `DEVICE_CLIENT_ID`/`DEVICE_CLIENT_SECRET` (défaut `svc-simulator`),
`ALERT_CLIENT_ID`/`ALERT_CLIENT_SECRET` (défaut `svc-dashboard`), `KEYCLOAK_URL`.

Hypothèses à confirmer au premier run : la télémétrie accepte un capteur et un patient hors seed (sinon fournir
des identifiants enregistrés), et le compte `svc-dashboard` a le droit de s'abonner aux alertes.

### `booking-rest.js` — prise de rendez-vous REST

Montée à 50 VU en 30 s, palier d'une minute : chaque VU liste les créneaux libres d'un praticien sur les 7
prochains jours (`from`/`to` obligatoires, RFC 3339 UTC, 31 jours au plus) puis réserve un créneau libre au hasard,
avec une seconde de réflexion par itération (`THINK_TIME_SECONDS`). Un `409 Conflict` (créneau déjà pris par un
autre VU) est une réponse métier attendue : seule la réservation l'accepte (`responseCallback`), il n'entre donc
pas dans `http_req_failed`. Seuils : échecs < 1 %, créneaux p95 < 300 ms, réservation p95 < 500 ms, checks > 99 %.

**Cible.** Par défaut, le portail **dans le réseau compose** : `PORTAL_BASE_URL=http://patient-portal:8083/api/v1`
(le portail valide lui-même le jeton). La campagne mesure ainsi la capacité du service et non le limiteur de la
passerelle : le `limit-count` de la route `/api/portal/*` (600 requêtes par minute) est une protection **par
client**, et tous les VU d'un même k6 partagent un seul client (même jeton patient, même adresse source) ; à 50 VU
ils seraient rejetés en `429` après les 600 premières requêtes de chaque minute. Pour mesurer le chemin complet
passerelle comprise, pointer le script sur la passerelle (préfixe `/api/portal/v1`, réécrit en `/api/v1`) en
restant sous la limite, par exemple :
`-e PORTAL_BASE_URL=http://api-gateway:9080/api/portal/v1 -e BOOKING_VUS=4` (au plus 2 requêtes par itération
d'au moins une seconde, soit ≤ 8 requêtes/s, sous les 10 requêtes/s de la limite).

Le jeton patient vient de `PATIENT_TOKEN`, ou d'un grant mot de passe sur le client de test du realm
`KC_TEST_CLIENT=nabd-e2e` (client public, direct access grants activés, portée `nabd-api-audience` ; compte
`PATIENT_USERNAME`/`PATIENT_PASSWORD`, défaut `ahmed.bensalah`). Autres variables : `PATIENT_ID` (défaut Ahmed),
`BOOKING_VUS` (défaut 50), `KEYCLOAK_URL` (défaut `http://keycloak:8080/auth`).

```bash
docker run --rm --network nabd -v "$PWD/tests/load:/scripts" -w /scripts \
  -e KC_TEST_CLIENT=nabd-e2e grafana/k6 run booking-rest.js
```

### Vérification statique

`k6 inspect <script>` lorsque k6 est installé. Sans k6, `node --check` sur une copie `.mjs` de chaque script
valide la syntaxe (les modules `k6/*` ne sont résolus qu'à l'exécution).

## Liste de contrôle du premier lancement conteneurs

Aucun conteneur n'a été lancé pendant la réalisation (R13). La revue finale a relevé les points qu'elle ne pouvait
pas prouver sur les fichiers seuls ; les vérifier dans cet ordre au premier `up`, et consigner tout écart dans
`docs/architecture/arc42.md` §11.

- [ ] **Clé de signature CNAM** : `cnam-signing-init` se termine en `exited (0)` ; `cnam-signing.p12` (0400) et
  `cnam-signing.crt` (0444) appartiennent à l'uid 10001 ; `cnam-soap` puis `integration-hub` deviennent `healthy`.
- [ ] **JWT à la périphérie** : la passerelle découvre Keycloak par `keycloak:8080` alors que les jetons portent
  l'émetteur public ; Keycloak doit annoncer `http://localhost:8000/auth/realms/nabd` sur le canal interne aussi
  (`KC_HOSTNAME`, `KC_HOSTNAME_BACKCHANNEL_DYNAMIC`). Test : `GET /api/portal/v1/practitioners` avec un jeton valide
  répond `200` et non `401`.
- [ ] **Limitation de débit à la passerelle** : les réglages `limit-count` reposent sur des clés de fusion YAML (`<<:`)
  jamais passées par le chargeur d'APISIX ; une route limitée (ex. `GET /api/portal/v1/practitioners`) doit renvoyer
  les en-têtes `X-RateLimit-Limit` / `X-RateLimit-Remaining`, puis `429` une fois le quota épuisé.
- [ ] **Échange de jeton Keycloak (RFC 8693)** : ouvrir l'assistant patient de bout en bout. Premier saut : portée
  `delegate-mcp` et audience `svc-mcp` ; second saut : `aud: nabd-api`, rôles du patient et `patient_id`.
- [ ] **gRPC-Web depuis le serveur Vite** (`localhost:5173`) : le pré-vol CORS accepte `x-grpc-web`, `x-user-agent`
  et `grpc-timeout`, et la réponse expose `grpc-status` et `grpc-message` (seul cas de pré-vol : la démo compose est
  de même origine).
- [ ] **Réponses FHIR lues par les clients** : chemins `outcome` et `insurance[0].inforce` dans
  `services/mcp-server/app/tools/coverage.py` et dans l'adaptateur hub du tableau de bord
  (`src/datasources/hub/hub-adapter.ts`), face au JSON réellement sérialisé par HAPI.
- [ ] **Date des soins** : l'orchestrateur envoie la date UTC (`care_date`) alors que le hub date le dépôt en
  `Africa/Tunis` ; entre 23 h et minuit UTC, la date des soins est la veille à Tunis. Vérifier que `cnam-soap` ne
  rejette ni ne tarife mal la feuille.
- [ ] **k6 `telemetry-stream.js`** : la télémétrie accepte des capteurs et des patients hors seed (sinon fournir des
  identifiants enregistrés) ; l'abonnement aux alertes de `svc-dashboard` est confirmé dans le code.
- [ ] **k6 `booking-rest.js`** : seuils atteints à 50 VU sur le portail en direct (`409` hors `http_req_failed`,
  une seconde de réflexion par itération) ; sinon ajuster `BOOKING_VUS` / `THINK_TIME_SECONDS` et noter la capacité
  mesurée.
- [ ] **Comportement à l'exécution en général** : tout ce qui précède a été vérifié statiquement seulement
  (contrats, code, configuration), pas en fonctionnement.
