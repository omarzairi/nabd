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

Montée à 50 VU en 30 s, palier d'une minute : liste des créneaux puis réservation d'un créneau libre au hasard
via la passerelle (`api-gateway:9080/api/portal`). Un `409 Conflict` (créneau déjà pris par un autre VU) est une
réponse métier attendue. Seuils : échecs < 1 %, créneaux p95 < 300 ms, réservation p95 < 500 ms.

Le jeton patient vient de `PATIENT_TOKEN`, ou d'un grant mot de passe sur un client de test autorisant les
direct access grants (`KC_TEST_CLIENT`, à créer dans Keycloak pour la campagne de charge).

```bash
docker run --rm --network nabd -v "$PWD/tests/load:/scripts" -w /scripts \
  -e PATIENT_TOKEN grafana/k6 run booking-rest.js
```

### Vérification statique

`k6 inspect <script>` lorsque k6 est installé. Sans k6, `node --check` sur une copie `.mjs` de chaque script
valide la syntaxe (les modules `k6/*` ne sont résolus qu'à l'exécution).
