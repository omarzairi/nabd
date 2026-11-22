# integration-hub (S5) — médiation et traduction de protocoles

Service de médiation de la plateforme Nabd : **couche anti-corruption** autour du système legacy de la CNAM
(SOAP), **modèle canonique HL7 FHIR R5**, API moderne **gRPC** pour l'orchestrateur, façade **REST/FHIR** pour le
portail, le tableau de bord et le serveur MCP, et **laboratoire de traduction** qui montre un même message dans
tous les protocoles.

- **Langage / socle :** Kotlin 2.3 sur JDK 25, Spring Boot 4.1, Apache Camel 4.22 (LTS), HAPI FHIR R5 —
  voir [`docs/adr-001-framework.md`](docs/adr-001-framework.md).
- **Décisions :** [`adr-002`](docs/adr-002-modele-canonique.md) (modèle canonique et traducteurs),
  [`adr-003`](docs/adr-003-resilience-et-lettres-mortes.md) (disjoncteur, lettres mortes).
- **Plan détaillé :** `docs/plans/2026-11-17-integration-hub.md` (racine du dépôt).

## Protocoles

| Sens | Protocole | Port | Contrat |
|---|---|---|---|
| Entrant | gRPC `nabd.coverage.v1.CoverageService` (+ `grpc.health.v1`, réflexion) | 9082 | `contracts/proto/nabd/coverage/v1/coverage.proto` |
| Entrant | REST/FHIR R5 (`/fhir/...`), `POST /translate`, `/health/live`, `/health/ready` | 8082 | `contracts/openapi/integration-hub.v1.yaml` |
| Sortant | SOAP 1.1 vers `cnam-soap`, WS-Security `UsernameToken` (PasswordDigest) + `Timestamp` | — | `contracts/wsdl/cnam.wsdl`, `cnam.xsd` |

| Opération SOAP | RPC gRPC | Point d'accès REST/FHIR |
|---|---|---|
| `verifierDroitsCNAM` | `CheckCoverage` | `POST /fhir/CoverageEligibilityRequest/$check` |
| `emettreFeuilleDeSoins` | `IssueCareSheet` | `POST /fhir/Claim/$submit` |
| `consulterHistorique` | `GetCertifiedHistory` | `GET /fhir/ExplanationOfBenefit?patient=…` |
| `comparerPrisesEnCharge` | `ComparePrestations` | — (gRPC et `/translate`) |
| `consulterDossierPatient` | `GetPatientRecord` | `GET /fhir/Patient/{patientId}` |

## Patterns d'intégration (nommés dans le code)

Chaque route Camel porte le nom du pattern qu'elle réalise.

| Pattern | Route / étape Camel | Rôle |
|---|---|---|
| *Anti-Corruption Layer* | `anti-corruption-layer.cnam-soap` | Seul chemin vers la CNAM ; le vocabulaire français reste confiné à `CnamJaxbTranslator` |
| *Message Translator* | `message-translator.canonical-to-cnam-soap`, `message-translator.cnam-soap-to-canonical`, `message-translator.canonical-to-all-representations` | Canonique ↔ SOAP, Protobuf, JSON, XML |
| *Canonical Data Model* | `canonical-data-model.pivot`, `canonical-data-model.validate` | Pivot FHIR R5 entre les routes |
| *Content Enricher* | `content-enricher.cnam-identity` (`enrich()`) | Identifiant plateforme ↔ identifiant unique CNAM, mode de paiement, carte de soins |
| *Circuit Breaker* | `circuit-breaker.cnam-soap` | Délais, réessai des lectures idempotentes, disjoncteur Resilience4j |
| *Normalizer* | `normalizer.to-canonical-fhir` + `normalizer.<format>` | Tout format source → modèle canonique |
| *Content-Based Router* | `content-based-router.source-content-type` (`choice()`) | Aiguillage selon le type de contenu source |
| *Dead Letter Channel* | `dead-letter-channel.cnam-replies` (`seda:`) | Réponses CNAM intraduisibles mises de côté (en mémoire : pas de Kafka dans le périmètre du hub) |

```
gRPC / REST ─► CoverageMediator ─► anti-corruption-layer.cnam-soap
                (règle R11)          ├─ content-enricher.cnam-identity      (patientId → identifiantUnique)
                                     ├─ message-translator …-to-cnam-soap   (FHIR → SOAP + WS-Security)
                                     ├─ circuit-breaker.cnam-soap ────────► cnam-soap
                                     ├─ message-translator …-to-canonical   (SOAP / faute → FHIR)
                                     └─ content-enricher.cnam-identity      (identifiantUnique → patientId)
POST /translate ─► normalizer.to-canonical-fhir ─► content-enricher ─► message-translator …-to-all-representations
```

## Règles métier portées par le hub

- **Une urgence n'est jamais refusée** (spécification §7, décision R11). `CheckCoverage` / `$check` : droits fermés
  → `CLOSED` (`inforce = false`) ; carte expirée → `CLOSED` + `CLOSURE_REASON_CARD_EXPIRED` ; assuré inconnu →
  `UNKNOWN` (`outcome = error`) ; jamais d'erreur gRPC ni HTTP. Seules les pannes techniques sont des erreurs :
  `UNAVAILABLE` / 503 (injoignable, disjoncteur ouvert) et `DEADLINE_EXCEEDED` / 504 (délai dépassé).
- **Feuille de soins en urgence** : si la CNAM ne peut pas l'émettre (assuré inconnu, droits fermés, carte expirée),
  le hub renvoie une feuille `TO_REGULARIZE` sans numéro ni document signé. L'idempotence (`idempotency_key`,
  `Claim.identifier`) est assurée par la CNAM sur `referenceEmetteur`.
- **Autres RPC** : table d'erreurs de `coverage.proto` (`ErrorInfo.domain = cnam.nabd.tn`, `reason` = code CNAM).
- **Montants** : entiers en millimes partout ; `Money` FHIR en TND décimal à 3 décimales (décision R8).

## Lancer les tests en local (sans conteneur)

Prérequis : JDK 25. Depuis `services/integration-hub` :

```bash
export JAVA_HOME="<chemin du JDK 25>"   # le java du PATH peut être plus ancien
./gradlew test          # tests unitaires et en processus (bouchon SOAP = OkHttp MockWebServer)
./gradlew bootJar       # build/libs/integration-hub.jar
./gradlew --stop        # libérer la mémoire du démon Gradle
```

Le code est généré à la compilation à partir des contrats (rien n'est versionné) : classes JAXB depuis
`contracts/wsdl/cnam.xsd` (`generateJaxb`), Protobuf/gRPC depuis `contracts/proto/nabd/coverage/v1` (`generateProto`).
Les versions sont verrouillées dans `gradle.lockfile` (`./gradlew dependencies --write-locks` pour le régénérer).

Ce que couvrent les tests locaux :

| Suite | Vérifie |
|---|---|
| `AntiCorruptionLayerRouteTest` | Routes Camel de bout en bout contre un bouchon SOAP rejouant `contracts/wsdl/examples/*` : traduction, WS-Security, fautes, réessais, disjoncteur, lettres mortes |
| `CoverageGrpcServiceTest` | Service gRPC en processus : statuts `COVERED` / `CLOSED` / `UNKNOWN`, délai → `DEADLINE_EXCEEDED` puis disjoncteur ouvert → `UNAVAILABLE`, table d'erreurs, validation protovalidate, jetons |
| `HttpApiTest` | Service assemblé (Spring Boot, ports aléatoires) : façade REST/FHIR, `OperationOutcome`, `/translate`, problem+json, sondes |
| `TranslationLabTest` | Aller-retour SOAP XML ↔ XML ↔ JSON ↔ FHIR JSON ↔ Protobuf des dix messages |
| `CanonicalFhirCodecTest`, `CanonicalFhirValidatorTest` | Correspondances FHIR sans perte ; ressources valides (validateur HAPI, paquet R5 embarqué, hors ligne) |
| `CnamJaxbTranslatorTest`, `CoverageProtoTranslatorTest` | Traducteurs sur les exemples du contrat ; alignement des énumérations |
| `CoverageMediatorTest` | Règles « une urgence n'est jamais refusée » |
| `SoapSecurityTest`, `JwtTokenVerifierTest`, `SeedPatientDirectoryTest` | Empreinte WS-Security, signature XMLDSig, validation des JWT avec une clé de test, annuaire, format des logs |

Lancement local du service (CNAM et Keycloak absents : `/health/ready` répond 503, les appels protégés 401) :

```bash
SERVER_PORT=8082 GRPC_PORT=9082 java -jar build/libs/integration-hub.jar
```

## Ce qui ne s'exécute qu'en phase conteneur

- `CnamSoapContainerPhaseTest` (`@Tag("integration")`, `./gradlew test -Pintegration`) : couche anti-corruption contre
  le **vrai** `cnam-soap` — validation WS-Security par WSS4J, signature XMLDSig réelle, idempotence de l'émission.
  Variables : `CNAM_SOAP_URL`, `CNAM_WS_PASSWORD_HUB`.
- Construction de l'image (`Dockerfile`, contexte = racine du dépôt) et démarrage dans Compose : non exécutés ici.
- Validation des jetons contre le vrai Keycloak (JWKS), export OpenTelemetry vers le collecteur.

## Variables d'environnement

Celles du bloc `integration-hub` de `deploy/compose/compose.yaml` :

| Variable | Défaut local | Rôle |
|---|---|---|
| `SERVER_PORT` | `8082` | Port HTTP (REST/FHIR, `/translate`, sondes) |
| `GRPC_PORT` | `9082` | Port gRPC |
| `CNAM_SOAP_URL` | `http://localhost:8081/ws/cnam` | Point d'accès SOAP 1.1 de `cnam-soap` |
| `CNAM_WS_USERNAME` | `svc-hub` | Utilisateur WS-Security |
| `CNAM_WS_PASSWORD` | — | Mot de passe WS-Security (Compose l'alimente depuis `CNAM_WS_PASSWORD_HUB` ; cette dernière est lue en repli). Jamais journalisé |
| `KEYCLOAK_ISSUER` | `http://localhost:8000/auth/realms/nabd` | Émetteur attendu des JWT |
| `KEYCLOAK_JWKS_URL` | `…/protocol/openid-connect/certs` | Clés publiques du realm (chargées à la première requête) |
| `KEYCLOAK_AUDIENCE` | `nabd-api` | Audience attendue |
| `OTEL_*` | — | Configuration standard de l'agent OpenTelemetry (image uniquement) ; `OTEL_SERVICE_NAME` nomme aussi le champ `service` des logs |
| `JAVA_TOOL_OPTIONS` | — | `-XX:MaxRAMPercentage=75` dans Compose |
| `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_TOKEN_URL` | — | Non utilisées : le hub n'appelle aucun service protégé par OIDC (la CNAM est en WS-Security) |

Variables **supplémentaires** (absentes du bloc Compose, toutes facultatives) :

| Variable | Défaut | Rôle |
|---|---|---|
| `SEED_DATA_PATH` | `/app/seed/seed-data.yaml` (copié dans l'image) | Jeu de données de référence : annuaire patient ↔ assuré |
| `CNAM_SIGNING_CERT_PATH` | — | Certificat (X.509) de signature de la CNAM. Sans lui, `signature_verified` atteste l'intégrité avec la clé embarquée dans `ds:KeyInfo`, pas l'identité du signataire |
| `FHIR_VALIDATION_ENABLED` | `false` | Valide chaque ressource produite avec le validateur HAPI (journalise les écarts) |
| `CNAM_CONNECT_TIMEOUT`, `CNAM_REQUEST_TIMEOUT` | `2s`, `5s` | Délais de l'appel SOAP |
| `CNAM_READ_ATTEMPTS`, `CNAM_RETRY_BACKOFF` | `2`, `200ms` | Réessais des lectures idempotentes |
| `CNAM_CIRCUIT_WINDOW`, `CNAM_CIRCUIT_MINIMUM_CALLS`, `CNAM_CIRCUIT_FAILURE_RATE`, `CNAM_CIRCUIT_OPEN_DURATION` | `10`, `5`, `50`, `30s` | Réglage du disjoncteur (`Retry-After` = durée d'ouverture) |

## Sécurité

- Chaque requête HTTP (hors `/health/*`) et chaque RPC métier exige un JWT Keycloak valide (signature RS256,
  émetteur, audience, expiration), revalidé localement. Rôles admis : ceux de `x-required-roles` du contrat OpenAPI ;
  API gRPC : `service` ou `admin`. Un patient n'accède qu'à ses propres données (`patient_id`).
- Les jetons, mots de passe et corps de messages (données de patient) ne sont jamais journalisés.
- Analyse XML durcie (DTD et entités externes interdites) ; tout message SOAP est validé contre `cnam.xsd`.

## Observabilité

- Logs JSON sur la sortie standard : `timestamp, level, service, trace_id, span_id, correlation_id, logger, message`.
- `X-Correlation-Id` (HTTP) / `x-correlation-id` (gRPC) et `traceparent` sont propagés jusqu'à l'appel SOAP.
- L'image embarque l'agent Java OpenTelemetry (`OTEL_*`) ; sans collecteur, le service continue de fonctionner.
- Sondes : `GET /health/live`, `GET /health/ready` (CNAM joignable et disjoncteur fermé), `grpc.health.v1`.

## Limites connues

- Les extensions FHIR `cnam-*` ne sont pas publiées comme `StructureDefinition` (ADR-002).
- Une feuille « à régulariser » fabriquée par le hub ne valorise pas les médicaments (tarif connu de la CNAM seule)
  et n'a pas de représentation SOAP/XML dans le laboratoire.
- Le magasin des lettres mortes est en mémoire et n'est pas exposé par une API (ADR-003).

## Compléments (revue de la tâche 5)

- **Chemin d'urgence** : sur `CheckCoverage` / `$check`, toute panne technique de la CNAM est réessayable — y
  compris une faute SOAP sans `cnamFault` (faute `Server`, rejet WS-Security), une réponse non conforme au schéma
  ou une page d'erreur : gRPC `UNAVAILABLE` (`ErrorInfo.reason = CNAM_PROTOCOL_ERROR`), HTTP `503` + `Retry-After`.
  `$check` répond aussi `503` en cas de délai dépassé (gRPC : `DEADLINE_EXCEEDED`). Les erreurs HTTP sans faute
  métier comptent pour le disjoncteur, qui repasse seul à l'état semi-ouvert (la disponibilité se rétablit sans trafic).
- **Patient inconnu de la plateforme** : une seule raison sur tous les protocoles, `PATIENT_NOT_FOUND`
  (`ErrorInfo.reason`, `Problem.code`, `OperationOutcome.issue.details`, système
  `https://nabd.tn/fhir/CodeSystem/hub-code-erreur`). `ASSURE_INCONNU` reste le code de la CNAM (assuré inconnu d'elle).
- **Taille des requêtes** : corps limité à 1 Mio (après authentification), y compris en transfert par blocs → `413`.
- **Délai gRPC** : l'appel SOAP ne dépasse jamais le délai restant de l'appelant ; chaque appel gRPC est servi
  sur un fil virtuel. Chaque tentative de réessai porte un nouvel en-tête WS-Security (nonce, horodatage).
- Les points d'accès FHIR acceptent aussi `Accept: application/json` (réponse en `application/fhir+json`).

Écarts connus, non traités ici :

- `GET /fhir/Patient/{patientId}` ne renvoie pas l'identifiant plateforme dans `Patient.identifier`
  (système `https://nabd.tn/fhir/sid/patient-id`, `mapping-portal.md` §2) : seul l'identifiant unique CNAM y figure.
- Le certificat de signature de la CNAM (`CNAM_SIGNING_CERT_PATH`) n'est pas câblé dans Compose (tâches 11/12).
- L'en-tête WS-Security n'a pas été validé par WSS4J hors conteneur (test non écrit) : voir la phase conteneur.
