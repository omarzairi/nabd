# ADR-003 — Résilience de l'appel CNAM et canal des lettres mortes sans Kafka

- **Statut :** accepté
- **Date :** 2026-11-22
- **Portée :** `services/integration-hub` (routes `circuit-breaker.cnam-soap`, `dead-letter-channel.cnam-replies`)

## Contexte et problème

La spécification (§10) impose des délais explicites, des réessais limités aux opérations idempotentes et un
disjoncteur Resilience4j sur l'appel SOAP. La décision R11 impose en outre que les issues **métier** de
`CheckCoverage` ne soient jamais des erreurs. Enfin la liste des patterns du hub (§6.5) comprend le
*Dead Letter Channel*, alors que le hub n'a aucun flux Kafka : son bloc Compose ne reçoit pas de courtier.

## Décision

### Disjoncteur, réessais, délais

- **Délais** : connexion 2 s, requête 5 s (`CNAM_CONNECT_TIMEOUT`, `CNAM_REQUEST_TIMEOUT`).
- **Réessais** : uniquement pour les quatre lectures idempotentes (`verifierDroitsCNAM`, `consulterHistorique`,
  `comparerPrisesEnCharge`, `consulterDossierPatient`), 2 tentatives, attente exponentielle avec gigue.
  `emettreFeuilleDeSoins` n'est jamais réessayée par le hub : c'est l'orchestrateur (activité Temporal) qui
  réessaie avec la même clé d'idempotence.
- **Disjoncteur** : fenêtre glissante de 10 appels, 5 appels minimum, ouverture à 50 % d'échecs, 30 s à l'état
  ouvert puis un appel d'essai. Seules les pannes **techniques** sont comptées (injoignable, délai dépassé,
  HTTP 5xx non SOAP). Une faute SOAP portant un `cnamFault` est une réponse valide de la CNAM.
- **Traduction des pannes** : délai dépassé → gRPC `DEADLINE_EXCEEDED` / HTTP 504 ; injoignable ou disjoncteur
  ouvert → gRPC `UNAVAILABLE` / HTTP 503 avec `Retry-After`. `ErrorInfo.reason` distingue `CNAM_TIMEOUT`,
  `CNAM_UNAVAILABLE` et `CNAM_CIRCUIT_OPEN`.

Le disjoncteur utilise le cœur de Resilience4j dans une étape Camel nommée plutôt que l'EIP `circuitBreaker()`
de Camel : les trois règles ci-dessus (ce qui compte comme échec, ce qui est réessayé, la distinction
délai/ouvert) s'expriment directement et se testent de façon déterministe (ADR-001).

### Canal des lettres mortes

Une réponse de la CNAM que la couche anti-corruption ne sait pas traduire (XML mal formé, non conforme à
`cnam.xsd`, faute SOAP technique) est un message « poison » : la réessayer ne sert à rien, la perdre empêche le
diagnostic. Elle est donc déplacée, de façon asynchrone, vers `seda:dead-letter-channel.cnam-replies` (route
`dead-letter-channel.cnam-replies`), qui la conserve dans un magasin borné en mémoire (50 derniers messages) et
journalise ses métadonnées — jamais son contenu, qui peut porter des données de patient. L'appelant reçoit une
erreur de protocole (gRPC `INTERNAL`, HTTP 500).

**Pourquoi pas Kafka ?** Aucun chemin asynchrone n'est dans le périmètre du hub : il est appelé en
requête/réponse (gRPC, REST) et appelle la CNAM en requête/réponse (SOAP). Lui ajouter un courtier uniquement pour
ses lettres mortes créerait une dépendance d'exécution sans bénéfice pour la démonstration. Le canal est une URI
Camel : le passer sur Kafka (`<topic>.dlq.integration-hub`, convention de la spécification §6.6) ne changerait
que cette URI.

## Conséquences

- (+) Une urgence n'est jamais bloquée par une issue métier ; une panne CNAM échoue vite et proprement, et
  l'orchestrateur réessaie sans perdre l'urgence.
- (+) Le pattern *Dead Letter Channel* est réellement exécuté et testé (`AntiCorruptionLayerRouteTest`).
- (−) Les lettres mortes ne survivent pas à un redémarrage et ne sont pas exposées par une API (le contrat OpenAPI
  n'en prévoit pas) : acceptable pour une démonstration, à remplacer par un topic Kafka en production.
- (−) L'état du disjoncteur est local à l'instance (une seule instance en local).
