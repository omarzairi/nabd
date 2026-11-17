# Correspondance portail patient (REST) ↔ modèle canonique FHIR R5

> Référence pour `integration-hub` (S5) et pour la ressource MCP `nabd://patients/{id}/fhir`.
> Source du contrat : `contracts/openapi/patient-portal.v1.yaml`. Modèle canonique : **HL7 FHIR R5 (5.0.0)**.
> Les systèmes de codage CNAM sont définis dans `mapping-cnam.md` (§2). Données fictives.

## 1. Vue d'ensemble

| Schéma REST | Ressource FHIR R5 | Maturité R5 | Remarque |
|---|---|---|---|
| `Patient` | `Patient` | normative | |
| `Practitioner` | `Practitioner` + `PractitionerRole` | trial-use | la spécialité est portée par `PractitionerRole.specialty` |
| `Slot` | `Slot` (rattaché à un `Schedule` par praticien) | trial-use | |
| `Appointment` | `Appointment` | trial-use | |
| `Prescription` | une `MedicationRequest` par ligne, liées par `groupIdentifier` | trial-use | |
| `AmbulanceDispatch` | `ServiceRequest` (transport sanitaire) | trial-use | pas de ressource dédiée mûre en R5 |

## 2. Patient

| Champ REST | Élément FHIR `Patient` |
|---|---|
| `id` | `id` et `identifier` (système `https://nabd.tn/fhir/sid/patient-id`) |
| `cnamIdentifier` | `identifier` (système `https://nabd.tn/fhir/sid/cnam-identifiant-unique`, `use = official`) |
| `givenName` / `familyName` | `name[0].given[0]` / `name[0].family` |
| `birthDate` | `birthDate` |
| `sex` | `gender` : `MALE` → `male`, `FEMALE` → `female` |
| `phone` / `email` | `telecom` (`system = phone` / `email`) |
| `address.line`, `city`, `postalCode`, `governorate` | `address[0].line[0]`, `city`, `postalCode`, `state` (`country = TN`) |
| `emergencyContact` | `contact[0]` : `name.text`, `telecom`, `relationship` (code `C`, *Emergency Contact*) + texte du lien |
| `preferredLanguage` | `communication[0].language` (BCP 47), `preferred = true` |
| `attendingPractitionerId` | `generalPractitioner[0]` (référence `Practitioner`) |
| `service` | extension `https://nabd.tn/fhir/StructureDefinition/clinical-service` |
| `updatedAt` | `meta.lastUpdated` ; l'`ETag` HTTP correspond à `meta.versionId` |

Le `PATCH` (JSON Merge Patch, RFC 7396) du portail correspond au `PATCH` FHIR limité à `telecom`, `address`,
`contact` et `communication`.

## 3. Practitioner

| Champ REST | Élément FHIR |
|---|---|
| `id` | `Practitioner.id` |
| `title`, `givenName`, `familyName` | `Practitioner.name[0]` : `prefix`, `given`, `family` |
| `conventionCode` | `Practitioner.identifier` (système `https://nabd.tn/fhir/sid/cnam-code-conventionnel`) |
| `role` (`PHYSICIAN`, `NURSE`) | `PractitionerRole.code` (`doctor`, `nurse`) |
| `specialty` | `PractitionerRole.specialty` (système `https://nabd.tn/fhir/CodeSystem/specialty`) |
| `acceptsTeleconsultation` | `PractitionerRole.characteristic` (téléconsultation) |

## 4. Slot

| Champ REST | Élément FHIR `Slot` |
|---|---|
| `id` | `id` |
| `practitionerId` | `schedule` → `Schedule.actor` (référence `Practitioner`) |
| `start` / `end` | `start` / `end` |
| `status` | `status` : `FREE` → `free`, `BOOKED` → `busy`, `BLOCKED` → `busy-unavailable` |
| `mode` | `serviceType` (`IN_PERSON` → consultation, `TELECONSULTATION` → téléconsultation) |
| `emergencyReserved` | `appointmentType` = `EMERGENCY` (système `v2-0276`) |

## 5. Appointment

| Champ REST | Élément FHIR `Appointment` |
|---|---|
| `id` | `id` |
| `patientId` | `subject` et `participant` (acteur `Patient`, `status = accepted`) |
| `practitionerId` | `participant` (acteur `Practitioner`, `status = accepted`) |
| `slotId` | `slot[0]` |
| `start` / `end` | `start` / `end` |
| `status` | `status` : `BOOKED` → `booked`, `CANCELLED` → `cancelled`, `COMPLETED` → `fulfilled` |
| `type` | `appointmentType` : `ROUTINE` → `ROUTINE`, `EMERGENCY` → `EMERGENCY` (système `v2-0276`) ; `priority` élevée si urgence |
| `mode` | `virtualService` présent si `TELECONSULTATION` |
| `reason` | `reason[0].concept.text` |
| `alertId`, `interventionId` | `basedOn` / `identifier` (système `https://nabd.tn/fhir/sid/intervention-id`) |
| `createdAt` | `created` |
| `cancelledAt`, `cancellationReason` | `cancellationDate`, `cancellationReason.text` |

## 6. Prescription → MedicationRequest

Une ordonnance du portail devient **une `MedicationRequest` par ligne**, toutes portant le même
`groupIdentifier` (identifiant de l'ordonnance).

| Champ REST | Élément FHIR `MedicationRequest` |
|---|---|
| `id` | `groupIdentifier.value` |
| `lines[].lineNumber` | `identifier` (ordonnance + rang de la ligne) |
| `patientId` | `subject` |
| `prescriberId`, `prescriberConventionCode` | `requester` (référence `Practitioner` + `identifier`) |
| `issuedAt` | `authoredOn` |
| `validUntil` | `dispenseRequest.validityPeriod.end` |
| `status` | `status` : `ACTIVE` → `active`, `COMPLETED` → `completed`, `CANCELLED` → `cancelled` ; `intent = order` |
| `apciRelated` | `insurance` (référence `Coverage`) + `reason` (référence `Condition` de l'APCI) |
| `lines[].codePct` | `medication.concept.coding` (système `urn:tn:pct` — codes **fictifs**) |
| `lines[].atcCode` | `medication.concept.coding` (système `http://www.whocc.no/atc`) |
| `lines[].dci`, `brandName` | `medication.concept.text` (DCI) ; nom commercial dans `coding.display` |
| `lines[].category` | extension `https://nabd.tn/fhir/StructureDefinition/cnam-categorie-medicament` (V / E / I) |
| `lines[].dosage` | `dosageInstruction[0].text` |
| `lines[].durationDays` | `dispenseRequest.expectedSupplyDuration` (unité `d`) |
| `lines[].quantity` | `dispenseRequest.quantity` (boîtes) |
| `lines[].priorApprovalRequired` | extension `https://nabd.tn/fhir/StructureDefinition/cnam-accord-prealable` |

## 7. AmbulanceDispatch → ServiceRequest

| Champ REST | Élément FHIR `ServiceRequest` |
|---|---|
| `id` | `id` |
| `patientId` | `subject` |
| `alertId`, `interventionId` | `identifier` / `basedOn` |
| `priority` | `priority` : `P1` → `stat`, `P2` → `urgent` |
| `status` | `status` : `DISPATCHED`, `ARRIVED` → `active` ; `COMPLETED` → `completed` ; `CANCELLED` → `revoked` |
| `reason` | `reason[0].concept.text` |
| `pickupAddress` | `location[0]` (lieu de prise en charge) |
| `destination` | `note` / `locationReference` de destination |
| `ambulanceId` | `performer[0]` (référence `Device` ou `Organization` du véhicule) |
| `etaMinutes` | extension `https://nabd.tn/fhir/StructureDefinition/eta-minutes` |
| `dispatchedAt` | `authoredOn` |
| — | `category` = transport sanitaire, `intent = order` |

## 8. Erreurs

Un problème RFC 9457 du portail est traduit en `OperationOutcome` : `status` 400 → `invalid`, 401 → `login`,
403 → `forbidden`, 404 → `not-found`, 409 → `conflict`, 412 → `conflict` (version), 422 → `business-rule`,
429 → `throttled`, 5xx → `exception`. `Problem.code` est repris dans `issue.details.coding` et `Problem.detail`
dans `issue.diagnostics`.

## 9. Exemple — Ahmed Ben Salah (extrait)

```json
{
  "resourceType": "Patient",
  "id": "0190a000-0000-7000-8000-000000000001",
  "identifier": [
    {
      "use": "official",
      "system": "https://nabd.tn/fhir/sid/cnam-identifiant-unique",
      "value": "1987654301"
    }
  ],
  "name": [{ "family": "Ben Salah", "given": ["Ahmed"] }],
  "gender": "male",
  "birthDate": "1959-03-14",
  "telecom": [{ "system": "phone", "value": "+21620000001" }],
  "address": [
    { "line": ["12 rue de la Liberté"], "city": "Tunis", "postalCode": "1002", "state": "Tunis", "country": "TN" }
  ],
  "generalPractitioner": [{ "reference": "Practitioner/0190a000-0000-7000-8001-000000000001" }]
}
```
