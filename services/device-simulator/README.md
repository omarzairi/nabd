# device-simulator — S9 (Rust 2024, tokio, tonic)

**Capteurs IoT virtuels** de Nabd : pour chacun des six capteurs du jeu de données (`NBD-DEV-0001` à `0006`), le
simulateur ouvre un flux gRPC bidirectionnel `nabd.telemetry.v1.DeviceGateway/Connect` vers `telemetry` et envoie
les constantes vitales (LOINC/UCUM), l'accéléromètre (10 Hz) et des battements de cœur ; il applique les commandes
du serveur (`IncreaseSamplingRate`, `RestoreSamplingRate`, `RequestConsciousnessCheck`). Une petite API REST permet à
l'administrateur de **déclencher un scénario clinique** pendant la démonstration.

## Scénarios

| Scénario | Effet | Alerte attendue côté telemetry |
|---|---|---|
| `NORMAL` | Constantes de base du patient | — |
| `CARDIAC_EVENT` | Tachycardie, chute de la PAS et de la SpO2 | `SUSPECTED_CARDIAC_EVENT` |
| `RESPIRATORY_DISTRESS` | Polypnée et désaturation | `RESPIRATORY_DISTRESS` |
| `TACHYCARDIA` | Fréquence cardiaque durablement élevée | `TACHYCARDIA` |
| `FALL` | Chute libre (350 ms), impact 4,2 g, immobilité 30 s | `FALL` |

- Cibles : celles du jeu de données (`contracts/seed/seed-data.yaml`, section `scenarios`) quand le couple
  patient / scénario y figure, sinon le profil générique de `scenarios/*.yaml` (champs absents = valeurs de base).
- Les constantes évoluent **linéairement en 20 s** depuis leur valeur courante, puis sont maintenues avec un bruit
  de capteur qui ne franchit **jamais** une bande NEWS2 ni un seuil d'alerte de la cible : les résultats attendus du
  jeu de données (NEWS2, type et risque d'alerte) sont reproductibles ([ADR 001](docs/adr-001-scenarios-reproductibles.md)).
- `POST /scenarios/{patientId}` est idempotent : redemander le scénario en cours ne le redémarre pas.

## Robustesse du flux

- Reconnexion avec **backoff exponentiel** (0,5 s → 30 s, gigue « equal jitter », remise à zéro après une session
  saine) ; `connected` et `/health/ready` reflètent l'état des flux.
- Numéros de séquence strictement croissants, amorcés sur l'horloge (µs) : ils restent croissants après un
  redémarrage du simulateur, et telemetry dédoublonne dessus.
- Les mesures non acquittées (accusé cumulatif du serveur) sont conservées (2 000 au plus) et **renvoyées** en tête
  de la session suivante (livraison au moins une fois).
- Jeton `svc-simulator` obtenu par *client credentials* auprès de Keycloak, mis en cache jusqu'à 30 s avant
  expiration, présenté dans les métadonnées gRPC (`authorization: Bearer …`).

## API de contrôle (`:8088`, contrat `contracts/openapi/device-simulator.v1.yaml`)

| Méthode | Chemin | Rôle |
|---|---|---|
| `GET` | `/devices` | `admin` |
| `GET` | `/scenarios` | `admin` |
| `POST` | `/scenarios/{patientId}` — corps `{"scenario": "CARDIAC_EVENT"}` | `admin` |
| `GET` | `/health/live`, `/health/ready` | anonyme |

Jeton Keycloak validé localement (signature JWKS, émetteur, audience `nabd-api`, expiration, rôle `admin`) ;
erreurs RFC 9457 (`application/problem+json`, codes `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`,
`NOT_FOUND`, `NOT_READY`).

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `HTTP_PORT` | `8088` | API de contrôle |
| `TELEMETRY_GRPC_URL` | `http://localhost:9090` | Service telemetry |
| `KEYCLOAK_TOKEN_URL` / `KEYCLOAK_CLIENT_ID` / `KEYCLOAK_CLIENT_SECRET` | — / `svc-simulator` / — | Jeton du simulateur |
| `KEYCLOAK_ISSUER` / `KEYCLOAK_JWKS_URL` / `KEYCLOAK_AUDIENCE` | realm `nabd` / — / `nabd-api` | Validation des jetons administrateur |
| `SEED_DATA_PATH` | `/app/seed-data.yaml` | Jeu de données |
| `SCENARIOS_DIR` | `/app/scenarios` | Profils de scénarios *(absente du compose : défaut de l'image)* |
| `SIMULATOR_STATIC_TOKEN` | *(vide)* | Exécution locale sans Keycloak uniquement *(jamais dans le compose)* |
| `LOG_LEVEL` | `info` | Niveau des logs JSON |
| `OTEL_*` | standard | Traces OTLP gRPC ; collecteur absent sans effet |

## Tests

```bash
cd services/device-simulator
cargo test                                   # unitaires + session gRPC contre un faux serveur DeviceGateway
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

Couverts : séries physiologiquement plausibles pour chaque scénario et chaque patient ; NEWS2 attendu du jeu de
données reproduit malgré le bruit ; automate de chute (chute libre ≥ 100 ms, impact ≥ 3,5 g, immobilité) ; backoff ;
cache du jeton ; session (hello, commandes appliquées, reconnexion avec renvoi des mesures non acquittées) ;
API de contrôle (rôles, idempotence, problèmes RFC 9457) ; validation JWT par JWKS. Les clés de test sont générées à
l'exécution (aucune clé versionnée).

**Phase conteneurs** : construction de l'image (`docker build -f services/device-simulator/Dockerfile .`, cible
`test` pour les tests dans Docker) et démonstration de bout en bout avec Keycloak et telemetry.

Le code gRPC est généré à la compilation (`build.rs`, `tonic-prost-build` + `protoc-bin-vendored`) depuis
`contracts/proto` ; `third_party/buf/validate/validate.proto` est la dépendance protovalidate exportée par
`buf export` (licence Apache 2.0).
