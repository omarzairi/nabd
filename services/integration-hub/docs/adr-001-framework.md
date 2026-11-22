# ADR-001 — Socle d'exécution de `integration-hub` : Spring Boot 4.1 + Apache Camel 4.22 (LTS)

- **Statut :** accepté
- **Date :** 2026-11-22
- **Décideurs :** équipe Nabd (tâche 5, service S5)
- **Portée :** `services/integration-hub`

## Contexte et problème

La spécification de conception (§4, §16) prévoit pour le service de médiation : Kotlin sur JVM 25, Apache Camel 4
et HAPI FHIR R5, avec la réserve suivante : « si Apache Camel ne supporte pas encore Spring Boot 4.1, basculer
`integration-hub` sur Quarkus + Camel Quarkus (ADR à rédiger) ». Il faut donc vérifier, sur des sources
officielles, si la version courante de Camel fonctionne avec Spring Boot 4.1, puis figer le socle et ses versions.

## Critères de décision

- Compatibilité **officiellement annoncée** entre Camel et la version de Spring Boot visée.
- Cohérence avec le reste de la plateforme (S1 `cnam-soap` est en Spring Boot 4.1 sur JDK 25).
- Version à support long (LTS) plutôt que la toute dernière version mineure.
- Empreinte mémoire compatible avec la limite de 512 Mo du conteneur.

## Options envisagées

1. **Spring Boot 4.1 + Apache Camel 4.x (`camel-spring-boot`)** — option nominale de la spécification.
2. **Quarkus + Camel Quarkus** — option de repli de la spécification.
3. Spring Boot 3.5 + Camel 4.18 LTS — écartée d'emblée : la plateforme est en Spring Boot 4 / Jakarta EE 11.

## Vérification (sources officielles, consultées le 2026-11-22)

| Fait vérifié | Source |
|---|---|
| Camel **4.19** est « our first release that supports Spring Boot v4. Spring Boot v3 is no longer supported. » | Guide de migration 4.18 → 4.19 : <https://camel.apache.org/manual/camel-4x-upgrade-guide-4_19.html> |
| Camel **4.22** : « Camel is already on Spring Boot 4.1 and Spring Framework 7 ». | Guide de migration 4.21 → 4.22 : <https://camel.apache.org/manual/camel-4x-upgrade-guide-4_22.html> ; billet « Apache Camel 4.22 What's New » : <https://camel.apache.org/blog/2026/08/camel422-whatsnew/> |
| `camel-dependencies` **4.22.2** déclare `spring-boot-version = 4.1.1`, `resilience4j-version = 2.4.0`, `hapi-fhir-version = 8.10.1`. | POM publié sur Maven Central : <https://repo1.maven.org/maven2/org/apache/camel/camel-dependencies/4.22.2/camel-dependencies-4.22.2.pom> |
| Les lignes maintenues de Camel Spring Boot sont **4.22.x (LTS)** et 4.18.x (LTS) ; 4.23.0 (2026-10) est une version non LTS. | Sélecteur de versions de la documentation : <https://camel.apache.org/camel-spring-boot/4.22.x/index.html> ; notes de version 4.23.0 : <https://camel.apache.org/releases/release-4.23.0/> |
| Dernier correctif Spring Boot de la ligne 4.1 : **4.1.3** ; il gère Kotlin 2.3.21, gRPC 1.84.1, Protobuf 4.36.2. | `spring-boot-dependencies-4.1.3.pom` sur Maven Central |
| HAPI FHIR **9.0.0** (2026-11-19) est une version majeure avec rupture (passage à Spring Boot 4 / Hibernate 7). | Journal des modifications : <https://hapifhir.io/hapi-fhir/docs/introduction/changelog.html> |

Conclusion : **oui**, la version courante de Camel supporte Spring Boot 4.1 — c'est même son socle de référence
depuis 4.22.

## Décision

Option 1 : **Kotlin 2.3.21 sur JDK 25, Spring Boot 4.1.3, Apache Camel 4.22.2 (LTS)** via les *starters*
`camel-spring-boot`. Le repli Quarkus n'est pas nécessaire.

Versions figées (fichier `gradle.lockfile`, verrouillage de dépendances Gradle) :

| Composant | Version | Justification |
|---|---|---|
| Gradle (wrapper) | 9.9.2 | dernière version stable, exécutable sur JDK 25 |
| Kotlin | 2.3.21 | version gérée par Spring Boot 4.1.3 (recherche 01) |
| Spring Boot | 4.1.3 | dernier correctif de la ligne 4.1 demandée |
| Apache Camel | 4.22.2 | ligne LTS courante, construite sur Spring Boot 4.1 |
| HAPI FHIR | 8.12.1 | dernière version de la ligne 8 ; la 9.0.0, sortie trois jours avant cette décision, est une rupture majeure non encore éprouvée |
| grpc-java / Protobuf | 1.85.1 / 4.36.2 | dernières versions stables |
| protovalidate-java | 1.3.0 | validation déclarative des messages `nabd.coverage.v1` |
| Resilience4j | 2.4.0 | disjoncteur et réessais (spécification §10) |
| Nimbus JOSE + JWT | 10.10 | validation locale des JWT Keycloak |

Choix d'architecture associés :

- **Camel porte les patterns de médiation** (routes nommées d'après le pattern : *Content-Based Router*,
  *Normalizer*, *Content Enricher*, *Message Translator*, *Anti-Corruption Layer*, *Dead Letter Channel*).
  Le **disjoncteur** est l'étape `circuit-breaker.cnam-soap` de la route de la couche anti-corruption ; il est
  implémenté avec le cœur de **Resilience4j** (disjoncteur + réessais) plutôt qu'avec l'EIP `circuitBreaker()` de
  Camel, pour maîtriser exactement trois règles de la spécification : les fautes **métier** SOAP ne comptent pas
  comme des échecs, seules les lectures idempotentes sont réessayées, et un délai dépassé se distingue d'un
  disjoncteur ouvert (`DEADLINE_EXCEEDED` contre `UNAVAILABLE`).
- **Serveur gRPC** : `grpc-java` (Netty) démarré par le service lui-même (`GrpcServerLifecycle`), pour contrôler
  l'ordre des intercepteurs (authentification JWT → validation protovalidate → traduction des erreurs).
- **Sécurité** : validation JWT directe avec Nimbus (un seul port `TokenVerifier` partagé par HTTP et gRPC) —
  pas de Spring Security, ce qui économise de la mémoire dans la limite de 512 Mo.
- **Observabilité** : agent Java OpenTelemetry ajouté par le `Dockerfile` (configuration standard `OTEL_*`) ;
  sans collecteur, l'export échoue silencieusement et le service continue.

## Conséquences

- (+) Même socle que `cnam-soap` (Spring Boot 4.1, JDK 25) : une seule famille de configuration à présenter.
- (+) Camel 4.22 est LTS : correctifs sans migration de version mineure pendant le projet.
- (+) Les patterns EIP sont lisibles dans les identifiants de routes Camel et dans `/translate`.
- (−) Spring Boot + Camel + HAPI FHIR consomment plus de mémoire qu'un binaire natif Quarkus ; atténué par
  l'absence de Spring Security, le validateur FHIR désactivé par défaut à l'exécution
  (`FHIR_VALIDATION_ENABLED=false`) et `-XX:MaxRAMPercentage=75`.
- (−) HAPI FHIR reste en 8.x (Jackson 2) alors que Spring Boot 4 utilise Jackson 3 : les deux coexistent
  (paquets distincts) ; les ressources FHIR sont sérialisées par HAPI, jamais par Spring.
- À réévaluer : passage à HAPI FHIR 9.x une fois stabilisée ; Camel 4.24 abandonnera Java 17 (sans effet ici).
