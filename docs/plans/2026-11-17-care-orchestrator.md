# Plan détaillé — `care-orchestrator` (S6, Go 1.27 + Temporal)

> Tâche 7 de la feuille de route `2026-11-17-nabd-roadmap.md`. Autorité : `docs/architecture/design-spec.md` §7
> (processus métier), §6.5/§6.6 (contrats consommés), §10 (résilience). Décisions R10 (déclenchement) et R11
> (couverture) reprises du jeu de données de référence et du contrat `coverage.proto`.

## Objectif

Exécuter de façon **durable** le processus « prise en charge automatisée d'une urgence à domicile », modélisé en
BPMN 2.0 (`docs/architecture/diagrams/emergency-care.bpmn`) : une saga orchestrée qui relie gRPC (couverture via le
hub → SOAP), REST (portail : ambulance / créneau d'urgence), REST IA (fiche), GraphQL (tableau de bord) et Kafka
(alertes, commandes, événements d'étape).

## Architecture (hexagonale)

```
services/care-orchestrator/
  cmd/care-orchestrator/        binaire unique : worker Temporal + consommateurs Kafka + sondes HTTP (:8085)
  internal/domain/              pur : alerte, règles R10 (déclenchement) et d'orientation, facturation, fiche de repli,
                                pseudonyme, clés d'idempotence, étapes canoniques (= identifiants BPMN)
  internal/workflow/            EmergencyCareWorkflow (déterministe) + requête currentStep + signaux
  internal/activities/          activités Temporal = cas d'usage ; ports sortants (interfaces)
  internal/clients/{auth,coverage,portal,dashboard,ai}   adaptateurs sortants (gRPC, REST, GraphQL, OAuth2)
  internal/events/              éditeur CloudEvents (mode binaire) vers nabd.care.interventions.v1
  internal/consumer/            consommateur idempotent + Dead Letter Channel (alertes, commandes)
  internal/platform/            configuration, journaux JSON, OpenTelemetry, sondes de santé, données de référence
  gen/                          code généré versionné (protoc-gen-go, oapi-codegen, genqlient)
```

## Processus (identifiants d'étape = identifiants BPMN)

| Étape | Élément BPMN | Appel | En cas d'échec |
|---|---|---|---|
| `TRIGGERED` | événement de début (message) | — | — |
| `PATIENT_CONTEXT` | tâche de service | gRPC `GetPatientRecord` | réessais, puis poursuite sans contexte (étape `FAILED`) |
| `COVERAGE_CHECK` | tâche de service | gRPC `CheckCoverage` | `UNAVAILABLE`/`DEADLINE_EXCEEDED` réessayés ; épuisés → `UNKNOWN`, poursuite ; `CLOSED` → `TO_REGULARIZE` |
| `ROUTING_DECISION` | tâche de règle + passerelle XOR | règles pures | — |
| `AMBULANCE_DISPATCH` / `EMERGENCY_APPOINTMENT` | tâches de service + compensation | REST portail, `Idempotency-Key` | réessais durables 15 min (R16), puis poursuite marquée « action manuelle requise » |
| `AI_BRIEFING` | tâche de service + événement d'erreur | REST `POST /v1/briefings` (délai court) | fiche de repli déterministe (`RULES`) |
| `SHEET_PUBLISHED` | tâche de service | GraphQL `publishInterventionSheet` | réessais, puis étape dégradée et poursuite — jamais de compensation (décision R14) |
| `AWAITING_ACK` | tâche utilisateur | signal `acknowledge` | minuterie non interruptive → `ESCALATED` ; signal `falseAlarm` → `COMPENSATING` → `FALSE_ALARM` |
| `CARE_SHEET_ISSUED` | tâche de service | gRPC `IssueCareSheet` (urgence) | réessais, puis clôture « à régulariser » (les soins ont eu lieu) |
| `COMPLETED` | événement de fin | — | — |

## Jalons (un ou plusieurs commits chacun)

1. Plan + modèle BPMN (identifiants = `InterventionStep`).
2. Squelette du module, code généré (proto, OpenAPI, GraphQL), test de cohérence BPMN ↔ contrats.
3. Domaine (TDD) : règles de déclenchement, d'orientation, de facturation, fiche de repli, pseudonyme.
4. Workflow (TDD, `testsuite` Temporal, activités simulées) : ambulance, téléconsultation, droits fermés, CNAM
   injoignable, repli IA, escalade, fausse alerte + compensation, échec après réservation.
5. Adaptateurs sortants (TDD, `httptest` / gRPC en mémoire) : jeton client-credentials, couverture, portail, IA,
   tableau de bord, éditeur d'événements.
6. Consommateur idempotent (TDD) : même alerte livrée deux fois → un seul démarrage ; commandes → signaux ; DLQ.
7. Binaire : worker, consommateurs, sondes, journaux JSON, OpenTelemetry (intercepteur Temporal).
8. Dockerfile, README, ADR.

## Tests

- Par défaut (`go test ./...`) : unitaires et en processus, aucun conteneur.
- Étiquette `integration` : démarrage exactement une fois sur un vrai serveur Temporal de développement
  (`testsuite.StartDevServer`) et scénario Kafka réel — phase conteneurs.
