# Contrats de la plateforme Nabd

Nabd applique une approche ***contract-first*** : tous les contrats d'interface vivent ici, sont la **source de
vérité** et précèdent le code. Chaque service génère ses types et ses squelettes à partir de ces fichiers
(spécification de conception `docs/architecture/design-spec.md`, §4 à §7).

## Contenu

| Dossier | Contrat | Service | Protocole |
|---|---|---|---|
| [`wsdl/`](wsdl/) | `cnam.wsdl`, `cnam.xsd`, exemples validés | `cnam-soap` (S1) | SOAP 1.1 / 1.2, document/literal *wrapped*, WS-Security |
| [`openapi/`](openapi/) | `patient-portal.v1.yaml`, règles Spectral | `patient-portal` (S2) | REST, OpenAPI 3.1 |
| [`openapi/`](openapi/) | `integration-hub.v1.yaml` | `integration-hub` (S5) | REST / FHIR R5 (`application/fhir+json`) + laboratoire `/translate`, OpenAPI 3.1 |
| [`openapi/`](openapi/) | `ai-copilot.v1.yaml` | `ai-copilot` (S7) | REST, OpenAPI 3.1 |
| [`openapi/`](openapi/) | `device-simulator.v1.yaml` | `device-simulator` (S9) | REST (API de contrôle), OpenAPI 3.1 |
| [`graphql/`](graphql/) | `clinical-dashboard.graphql` | `clinical-dashboard` (S3) | GraphQL (SDL), abonnements SSE |
| [`proto/`](proto/) | module Buf : `nabd/telemetry/v1`, `nabd/coverage/v1`, `nabd/events/v1` | `telemetry` (S4), `integration-hub` (S5) | gRPC, Protobuf, protovalidate |
| [`asyncapi/`](asyncapi/) | `nabd-events.v1.yaml` | tous | Kafka, CloudEvents 1.0 (mode binaire), AsyncAPI 3 |
| [`jsonschema/`](jsonschema/) | un schéma et un exemple par événement JSON, `common.schema.json` | tous | JSON Schema draft-07 |
| [`fhir/`](fhir/) | correspondances CNAM, portail et télémétrie ↔ FHIR R5 | `integration-hub` (S5) | modèle canonique HL7 FHIR R5 |
| [`seed/`](seed/) | `seed-data.yaml` — jeu de données fictif partagé | tous | — |
| [`scripts/`](scripts/) | validateurs (voir [`scripts/README.md`](scripts/README.md)) | CI | — |

## Noms produits par les contrats

| Protocole | Noms |
|---|---|
| SOAP (`http://nabd.tn/cnam/v1`) | `verifierDroitsCNAM`, `emettreFeuilleDeSoins`, `consulterHistorique`, `comparerPrisesEnCharge`, `consulterDossierPatient` ; faute `cnamFault/codeErreur` |
| REST (`/api/v1`) | `/patients/{patientId}`, `/practitioners`, `/practitioners/{practitionerId}/slots`, `/patients/{patientId}/appointments`, `/appointments/{appointmentId}`, `/patients/{patientId}/prescriptions`, `/emergency/appointments`, `/emergency/ambulance-dispatches`, `/emergency/ambulance-dispatches/{dispatchId}`, `…/{dispatchId}/cancel` |
| REST/FHIR hub | `GET /fhir/Patient/{patientId}`, `POST /fhir/CoverageEligibilityRequest/$check`, `GET /fhir/ExplanationOfBenefit?patient=`, `POST /fhir/Claim/$submit`, `POST /translate` |
| REST copilote IA | `POST /v1/briefings`, `POST /v1/assistant/messages` |
| REST simulateur | `GET /devices`, `GET /scenarios`, `POST /scenarios/{patientId}` (`CARDIAC_EVENT`, `RESPIRATORY_DISTRESS`, `TACHYCARDIA`, `FALL`, `NORMAL`) |
| Sondes | `GET /health/live`, `GET /health/ready` (hub, copilote IA, simulateur) |
| GraphQL | `Query.{patient, patients, careHistory, interventions, intervention}`, `Mutation.{publishInterventionSheet, acknowledgeIntervention, markFalseAlarm}`, `Subscription.{alertRaised, interventionUpdated, vitalsUpdated, anomalyDetected}` + `Patient.aiAnomalies` (pré-alertes IA, R21) |
| gRPC | `nabd.telemetry.v1.DeviceGateway.Connect`, `MonitoringService.{WatchVitals, GetVitalsWindow}`, `AlertService.{SubscribeAlerts, AcknowledgeAlert, ListAlerts}` ; `nabd.coverage.v1.CoverageService.{CheckCoverage, IssueCareSheet, GetCertifiedHistory, ComparePrestations, GetPatientRecord}` |
| Kafka | `nabd.telemetry.vitals.v1`, `nabd.telemetry.alerts.v1`, `nabd.ai.anomalies.v1`, `nabd.portal.appointments.v1`, `nabd.portal.dispatches.v1`, `nabd.care.interventions.v1`, `nabd.care.commands.v1`, `<topic>.dlq.<consommateur>` |

Types CloudEvents (`ce_type`) :

| Topic | Types |
|---|---|
| `nabd.telemetry.vitals.v1` | `tn.nabd.telemetry.vitals.batch.v1` (Protobuf `nabd.events.v1.VitalsBatchEvent`) |
| `nabd.telemetry.alerts.v1` | `tn.nabd.telemetry.alert.raised.v1`, `tn.nabd.telemetry.alert.acknowledged.v1` |
| `nabd.ai.anomalies.v1` | `tn.nabd.ai.anomaly.detected.v1` |
| `nabd.portal.appointments.v1` | `tn.nabd.portal.appointment.booked.v1`, `tn.nabd.portal.appointment.cancelled.v1` |
| `nabd.portal.dispatches.v1` | `tn.nabd.portal.ambulance.dispatched.v1`, `tn.nabd.portal.ambulance.cancelled.v1` |
| `nabd.care.interventions.v1` | `tn.nabd.care.intervention.step.changed.v1`, `tn.nabd.care.intervention.completed.v1` |
| `nabd.care.commands.v1` | `tn.nabd.care.intervention.acknowledge.v1`, `tn.nabd.care.intervention.false-alarm.v1` |

## Conventions transversales

- **Langue.** Identifiants en anglais, **sauf le domaine CNAM / SOAP** dont les opérations et éléments sont en
  français (vocabulaire de la CNAM). Toute la documentation embarquée dans les contrats est en français.
- **Montants CNAM.** Entiers en **millimes** (TND × 1000) dans tous les contrats : `Millimes` (XSD),
  `*_millimes` (Protobuf), `*Millimes` (GraphQL, JSON). 30,000 TND = `30000`.
- **Identifiants.** UUIDv7 ; dates ISO 8601 en UTC. Schéma des identifiants de démonstration : en-tête de
  [`seed/seed-data.yaml`](seed/seed-data.yaml).
- **Vocabulaire partagé.** `AlertType`, `RiskLevel` (bandes NEWS2), `VitalType`, `CoverageStatus`
  (`COVERED`, `CLOSED`, `UNKNOWN`), `BillingStatus` (`ACCEPTED`, `REJECTED`, `TO_REGULARIZE` = « à régulariser »)
  ont les mêmes valeurs en JSON et en GraphQL ; en Protobuf elles portent le préfixe exigé par Buf
  (`ALERT_TYPE_FALL` ↔ `FALL`, `SPO2_SCALE_SCALE_1` ↔ `SCALE_1`), sans aucune exception : retirer le préfixe
  donne toujours la valeur JSON / GraphQL. `BriefingSource` (`LLM`, `RULES`), `MedicineCategory`
  (`V`, `E`, `I`, `NOT_REIMBURSABLE`), `ClosureReason`, `AppointmentStatus`, `AppointmentType` et
  `ConsultationMode` suivent la même règle. Le domaine SOAP garde ses valeurs françaises (`A_REGULARISER`, `PUBLIQUE`…),
  traduites une à une dans `coverage.proto` et dans [`fhir/mapping-cnam.md`](fhir/mapping-cnam.md).
- **Étapes du processus d'urgence.** Liste canonique unique :
  `jsonschema/common.schema.json#/definitions/InterventionStep` —
  `TRIGGERED`, `PATIENT_CONTEXT`, `COVERAGE_CHECK`, `ROUTING_DECISION`, `AMBULANCE_DISPATCH`,
  `EMERGENCY_APPOINTMENT`, `AI_BRIEFING`, `SHEET_PUBLISHED`, `AWAITING_ACK`, `ESCALATED`, `CARE_SHEET_ISSUED`,
  `COMPENSATING`, `COMPLETED`, `FALSE_ALARM`. Elle est reprise à l'identique par l'énumération GraphQL
  `InterventionStep` et sert d'identifiants aux éléments du diagramme BPMN.
- **Identité d'une intervention.** En v1, `interventionId` = `alertId` (identifiant du workflow Temporal).
- **Une urgence n'est jamais refusée.** Droits fermés : `verifierDroitsCNAM` répond `droitsOuverts = false`
  (réponse normale) ; `emettreFeuilleDeSoins` avec `urgence = true` émet une feuille au statut `A_REGULARISER`.
- **Erreurs.** SOAP : faute avec `cnamFault/codeErreur` ; REST : RFC 9457 (`application/problem+json`), sauf
  sous `/fhir/` où l'erreur est une ressource FHIR `OperationOutcome` (`application/fhir+json`) ;
  GraphQL : `extensions.code` (`ErrorCode`) ; gRPC : `google.rpc.Status` + `ErrorInfo`.
- **Hypothèses.** Les détails CNAM non publiés (format de l'identifiant unique, du numéro de bulletin, des codes
  conventionnels, contenu de la vignette) sont marqués « hypothèse » ; les `CODE_PCT` sont **fictifs** (`PCTF…`).

## Valider

```bash
cd contracts
npm ci
npm run validate
```

Détail des commandes et de ce qu'elles vérifient : [`scripts/README.md`](scripts/README.md).

## Faire évoluer un contrat

1. Modifier le contrat **avant** le code, avec ses exemples.
2. Relancer `npm run validate` (la cohérence transversale signale toute énumération ou tout identifiant divergent).
3. Changement incompatible : nouvelle version (`…v2`, paquet `nabd.<domaine>.v2`, `/api/v2`) ; `buf breaking`
   protégera les contrats Protobuf une fois la CI en place (prévu à la tâche 11, jalon M7 — pas encore actif).
