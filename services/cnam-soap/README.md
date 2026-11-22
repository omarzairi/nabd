# cnam-soap (S1) — CNAM legacy simulé et Dossier Patient Informatisé certifié

Service **SOAP 1.1 / 1.2** de la plateforme Nabd : il simule le système d'information historique de la **CNAM**
(Caisse Nationale d'Assurance Maladie, Tunisie) — droits des assurés, liquidation des feuilles de soins selon les
filières, taux, APCI et plafonds annuels — et le **Dossier Patient Informatisé (DPI)** certifié. C'est le « legacy »
que le service de médiation `integration-hub` (S5) encapsule derrière sa couche anti-corruption.

* Java 25, Spring Boot 4.1.3, Spring-WS 5.0.4, WSS4J 4.0.3, PostgreSQL 18 (Flyway), Maven 3.10.1 (wrapper).
* Contrat : [`contracts/wsdl/cnam.wsdl`](../../contracts/wsdl/cnam.wsdl) et [`cnam.xsd`](../../contracts/wsdl/cnam.xsd)
  (document/literal *wrapped*, WS-I BP), exemples dans [`contracts/wsdl/examples/`](../../contracts/wsdl/examples/).
* Données : jeu fictif partagé [`contracts/seed/seed-data.yaml`](../../contracts/seed/seed-data.yaml).
* Décisions : [`docs/adr-001`](docs/adr-001-contrat-wsdl-jaxb-et-publication-a-l-identique.md) (contrat d'abord),
  [`adr-002`](docs/adr-002-ws-security-passwordtext-pour-la-passerelle.md) (WS-Security),
  [`adr-003`](docs/adr-003-signature-xmldsig-et-cle-de-demonstration.md) (signature),
  [`adr-004`](docs/adr-004-regles-de-liquidation-et-fautes.md) (règles métier),
  [`adr-005`](docs/adr-005-persistance-plafond-derive-et-jeu-de-donnees.md) (persistance).

## Points d'accès (port 8081)

| Chemin | Rôle |
|---|---|
| `POST /ws/cnam` | SOAP 1.1 (`text/xml`) — liaison `CnamSoap11Binding` |
| `POST /ws/cnam/soap12` | SOAP 1.2 (`application/soap+xml`) — liaison `CnamSoap12Binding` |
| `GET /ws/cnam.wsdl`, `GET /ws/cnam.xsd` | le contrat, servi **octet pour octet** |
| `GET /health/live`, `GET /health/ready` | sondes (prêt = jeu de données chargé + base joignable) |

Le service n'est pas exposé au navigateur : la passerelle publie `/soap/cnam*` (explorateur SOAP, rôle `admin`) et
la route de traduction JSON → SOAP `/api/cnam-json/droits` (rôles soignants).

## Opérations

| Opération | Résultat | Fautes (`detail/cnamFault/codeErreur`) |
|---|---|---|
| `verifierDroitsCNAM` | droits à la date des soins : ouverts **ou fermés** (`droitsOuverts=false` + `motifFermeture`, réponse normale), filière, carte, plafond/consommé/reliquat de l'exercice, APCI actives, taux, hors-plafond | `ASSURE_INCONNU`, `CARTE_EXPIREE`, `PRESTATAIRE_NON_CONVENTIONNE` |
| `emettreFeuilleDeSoins` | feuille **certifiée et signée** (XMLDSig enveloppée) : numéro BS, décomptes, part CNAM, ticket modérateur, reliquat après ; idempotente sur `referenceEmetteur` ; urgence avec droits non valides → `A_REGULARISER` | les 9 codes du contrat, dont `DROITS_FERMES` hors urgence |
| `consulterHistorique` | historique certifié : actes, diagnostics CIM-10, bulletins, décisions APCI, consommation du plafond | `ASSURE_INCONNU` |
| `comparerPrisesEnCharge` | deux garanties côte à côte (taux, base, part CNAM, reste à charge, hors-plafond, la plus avantageuse), sans effet sur le plafond | `ASSURE_INCONNU`, `MEDICAMENT_NON_REMBOURSABLE` |
| `consulterDossierPatient` | résumé DPI certifié : identité, antécédents, allergies, traitements en cours, APCI | `ASSURE_INCONNU` |

Faute métier : `Client` (SOAP 1.1) / `Sender` (SOAP 1.2), `faultstring` courte en français, détail `cnamFault`
(code, message, identifiant, horodatage). Requête non conforme au XSD ou incohérente (ex. dépôt avant les soins) :
faute `Client`/`Sender` sans `cnamFault`. Erreur inattendue : `Server`/`Receiver` générique (cause journalisée).

### Règles de calcul (recherche 03 §A et §D.2, valeurs du jeu de données)

Taux : consultation 70 %, acte médical 80 %, paramédical 70 %, radiologie/biologie 75 %, dentaire 50 %, médicaments
V/E/I 100/85/40 % **du tarif de référence**, transport sanitaire 100 % hors plafond, **APCI 100 % hors plafond**.
Tarif d'un acte = coefficient × valeur de la lettre-clé (valeurs 2021 : C 30, Cs 45, KE 3… ; KE 41–90 au forfait ;
KE > 90 à 1,800 TND ; FORFAIT = tarif du catalogue) ; base = min(honoraires, tarif). Plafond annuel 2024 de 450 à
1 350 TND selon les ayants droit (filières PRIVEE et REMBOURSEMENT), imputé ligne par ligne dans l'ordre de la feuille.
Délais : 60 jours (remboursement), 90 jours (note d'honoraires en tiers payant). Médecin de famille obligatoire en
filière PRIVEE (sauf urgence, orientation, APCI, dentaire, spécialités en accès direct). Montants en **millimes**.
Le détail et les cas limites retenus sont dans l'[ADR-004](docs/adr-004-regles-de-liquidation-et-fautes.md) ; les
9 bulletins du jeu de données se recalculent exactement (`SeedCareSheetsRecomputationTest`).

## Sécurité

* **WS-Security** sur toutes les opérations : `wsu:Timestamp` (≤ 5 min) **et** `wsse:UsernameToken` obligatoires,
  nonces non rejouables. Utilisateurs : `svc-hub` (`CNAM_WS_PASSWORD_HUB`, *PasswordDigest*) et `svc-gateway`
  (`CNAM_WS_PASSWORD_GATEWAY`, *PasswordDigest* ou *PasswordText* avec `wsse:Nonce` obligatoire — route APISIX,
  décision R3 — et limité à `verifierDroitsCNAM`). Échec →
  faute `wsse:FailedAuthentication`. Un utilisateur sans mot de passe est désactivé (aucune valeur par défaut).
* **Signature** des feuilles certifiées : XMLDSig enveloppée, RSA-SHA256, C14N exclusive, `KeyInfo` = nom de clé +
  certificat X.509. Clé : keystore PKCS#12 `CNAM_SIGNING_KEYSTORE` s'il est fourni, sinon clé RSA-3072 de
  démonstration générée en mémoire au démarrage (jamais écrite ni versionnée).
* Pas de JWT (le service n'accepte que WS-Security) ; les mots de passe, les charges SOAP et les noms des patients ne
  sont jamais journalisés.

## Architecture (hexagonale)

```
domain        Java pur : modèle CNAM, référentiel, TarifConventionnel, Liquidateur, VerificateurDroits, Comparateur
application   cas d'utilisation (VerifierDroitsCnam, EmettreFeuilleDeSoins, ConsulterHistorique, ComparerPrisesEnCharge,
              ConsulterDossierPatient) + ports sortants (AssureRepository, FeuilleDeSoinsRepository, …)
adapter.soap  endpoint Spring-WS, Message Translator JAXB ↔ domaine, fautes, WS-Security (WSS4J), XMLDSig
adapter.persistence  JDBC (JdbcClient) sur le schéma Flyway, chargeur idempotent du jeu de données
config        horloge, journaux JSON, identifiant de corrélation
```

Patterns nommés dans le code : *Message Translator* (`SoapMapper`, `SeedMapper`), *Idempotent Receiver*
(`EmettreFeuilleDeSoins`, clé `referenceEmetteur`), *Correlation Identifier* (`CorrelationIdFilter`), ports et
adaptateurs. Les types JAXB `tn.nabd.cnam.v1.*` sont **générés au build** depuis `contracts/wsdl/cnam.xsd`.

## Variables d'environnement

| Variable | Défaut (exécution locale) | Rôle |
|---|---|---|
| `SERVER_PORT` | `8081` | port HTTP |
| `SPRING_DATASOURCE_URL` / `_USERNAME` / `_PASSWORD` | `jdbc:postgresql://localhost:5432/cnam` / `cnam` / vide | base PostgreSQL |
| `CNAM_WS_PASSWORD_HUB` | vide (utilisateur désactivé) | mot de passe WS-Security de `svc-hub` |
| `CNAM_WS_PASSWORD_GATEWAY` | vide (utilisateur désactivé) | mot de passe WS-Security de `svc-gateway` |
| `SEED_DATA_PATH` | `../../contracts/seed/seed-data.yaml` (image : `/app/seed/seed-data.yaml`) | jeu de données partagé |
| `CNAM_SIGNING_KEYSTORE` | vide (clé de démonstration en mémoire) | keystore PKCS#12 de signature (facultatif) |
| `CNAM_SIGNING_KEYSTORE_PASSWORD` | vide | mot de passe du keystore |
| `CNAM_SIGNING_KEY_ALIAS` | `cnam-nabd-demo` | alias de la clé (publié dans `ds:KeyName`) |
| `OTEL_*` | — | agent OpenTelemetry Java (image) : `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SDK_DISABLED`… ; un collecteur absent n'empêche pas le démarrage |
| `JAVA_TOOL_OPTIONS` | — | options JVM (compose : `-XX:MaxRAMPercentage=75`, limite 512 Mo) |

Variables ajoutées par rapport au bloc `cnam-soap` de `deploy/compose/compose.yaml` : `SEED_DATA_PATH` (fixée dans
l'image) et `CNAM_SIGNING_*` (facultatives).

## Tests

Prérequis : JDK 25 (`JAVA_HOME`), aucun conteneur.

```bash
cd services/cnam-soap
JAVA_HOME=C:/Users/zairi/.jdks/jdk-25.0.5.1+2 ./mvnw verify     # Windows : .\mvnw.cmd verify
```

* Domaine (tests unitaires purs) : tarifs conventionnels, liquidation (tous les cas et fautes), droits, comparaison,
  recalcul des bulletins du jeu de données.
* Application : cas d'utilisation sur adaptateurs en mémoire (idempotence, imputation du plafond, historique, DPI).
* Persistance : schéma Flyway + adaptateurs JDBC + chargeur idempotent sur **H2 en mode PostgreSQL**.
* SOAP (`MockWebServiceClient`) : les cinq opérations avec les patients du jeu de données, réponses validées contre
  le XSD, fautes, SOAP 1.2, WS-Security (absence d'en-tête, de jeton ou d'horodatage, mauvais mot de passe,
  horodatage expiré, nonce rejoué, *PasswordText* réservé à `svc-gateway`, enveloppe exacte de la route APISIX),
  signature XMLDSig vérifiée avec le certificat embarqué.
* HTTP réel (Tomcat embarqué) : URL SOAP 1.1 / 1.2, WSDL et XSD identiques au contrat, sondes, corrélation,
  signature valide après transport.

**Phase conteneur uniquement** (Docker requis, exclu de l'exécution locale) : `./mvnw verify -Pintegration` lance
les tests marqués `@Tag("integration")` — `PostgresIntegrationTest` (Testcontainers `postgres:18.7-alpine3.24` :
schéma Flyway, chargement du jeu, verrou de plafond sous 8 émissions concurrentes). L'image se construit depuis la
racine du dépôt : `docker build -f services/cnam-soap/Dockerfile .` (l'étape de build exécute `./mvnw verify`).

## Exemple d'appel (SOAP 1.1, *PasswordText* de la passerelle)

```xml
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
    xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"
    xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">
  <soapenv:Header>
    <wsse:Security soapenv:mustUnderstand="1">
      <wsu:Timestamp><wsu:Created>…maintenant…</wsu:Created><wsu:Expires>…+5 min…</wsu:Expires></wsu:Timestamp>
      <wsse:UsernameToken>
        <wsse:Username>svc-gateway</wsse:Username>
        <wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">…</wsse:Password>
      </wsse:UsernameToken>
    </wsse:Security>
  </soapenv:Header>
  <soapenv:Body>
    <verifierDroitsCNAM xmlns="http://nabd.tn/cnam/v1">
      <identifiantUnique>1987654306</identifiantUnique><qualite>ASSURE_SOCIAL</qualite><rang>0</rang>
      <dateSoins>2026-11-17</dateSoins><codeConventionnel>CNV-ETB-0001</codeConventionnel>
      <typePrestation>CONSULTATION</typePrestation>
    </verifierDroitsCNAM>
  </soapenv:Body>
</soapenv:Envelope>
```

Réponse : `droitsOuverts = false`, `motifFermeture = COTISATIONS_INSUFFISANTES` (Salma Jaziri, patiente fictive n°6).
