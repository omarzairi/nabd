# Correspondance télémétrie (gRPC / événements) ↔ modèle canonique FHIR R5

> Référence pour `integration-hub` (S5), `clinical-dashboard` (S3) et le laboratoire de protocoles.
> Sources des contrats : `contracts/proto/nabd/telemetry/v1/telemetry.proto`,
> `contracts/proto/nabd/events/v1/vitals_event.proto`, `contracts/jsonschema/telemetry.alert.*.schema.json`.
> Modèle canonique : **HL7 FHIR R5 (5.0.0)**. Données fictives.

## 1. Vue d'ensemble

| Message / événement | Ressource FHIR R5 | Remarque |
|---|---|---|
| `VitalSample` | `Observation` (profil *vital-signs*) | une observation par mesure ; pression artérielle regroupée en panel |
| `MotionSample` | — (signal brut, non conservé en FHIR) | à défaut : `Observation.valueSampledData` |
| `ConsciousnessReport` | `Observation` (échelle ACVPU) | code local (voir §4) |
| `DeviceHello` / capteur du jeu de données | `Device` + `DeviceMetric` | `DeviceMetric` dérive d'ISO/IEEE 11073-10201 |
| `News2Score` | `RiskAssessment` (+ `Observation` du score total) | bandes de risque du RCP, inchangées |
| `Alert` | `Flag` (bandeau persistant) + `DetectedIssue` (constat de règle) | |
| `AcknowledgeAlert` / envoi de la fiche | `Communication` | journal « qui a été prévenu, qui a acquitté » |
| `IncreaseSamplingRate` | `DeviceRequest` / paramètre de `DeviceMetric` | commande serveur → capteur |

Équivalents du « monde réel » de ce flux gRPC : **ISO/IEEE 11073-20601** (protocole d'échange des dispositifs de
santé personnels), **IHE PCD-01** (messages HL7 v2 `ORU^R01`) et le guide **HL7 FHIR Personal Health Device**.

## 2. `VitalSample` → Observation (vital-signs)

| Champ Protobuf | Élément FHIR `Observation` |
|---|---|
| `patient_id` | `subject` (référence `Patient`) |
| `device_id` | `device` (référence `Device`) |
| `effective_time` | `effectiveDateTime` |
| `type` + `loinc_code` | `code.coding` (système `http://loinc.org`) |
| `value` + `ucum_unit` | `valueQuantity` (`system = http://unitsofmeasure.org`, `code` = unité UCUM) |
| `on_supplemental_oxygen` | `Observation` complémentaire (oxygénothérapie) référencée par `derivedFrom` du score NEWS2 |
| `sequence` | `identifier` (capteur + numéro de séquence — déduplication) |
| — | `status = final`, `category = vital-signs` |

| `VitalType` | LOINC | Libellé LOINC | UCUM |
|---|---|---|---|
| `HEART_RATE` | `8867-4` | Heart rate | `/min` |
| `RESPIRATORY_RATE` | `9279-1` | Respiratory rate | `/min` |
| `SPO2` | `59408-5` (+ `2708-6`) | Oxygen saturation in Arterial blood by Pulse oximetry | `%` |
| `SYSTOLIC_BP` | `8480-6` | Systolic blood pressure | `mm[Hg]` |
| `DIASTOLIC_BP` | `8462-4` | Diastolic blood pressure | `mm[Hg]` |
| `TEMPERATURE` | `8310-5` | Body temperature | `Cel` |
| `BLOOD_GLUCOSE` | `41653-7` | Glucose [Mass/volume] in Capillary blood by Glucometer | `mg/dL` |

Règles du profil *vital-signs* appliquées par le hub :
- **SpO2** : le capteur émet `59408-5` ; l'observation FHIR porte **les deux codages** `2708-6` (code principal du
  profil) et `59408-5` (oxymétrie de pouls).
- **Pression artérielle** : les mesures `SYSTOLIC_BP` et `DIASTOLIC_BP` de même `effective_time` sont regroupées en
  une seule observation de code `85354-9` (*Blood pressure panel*) avec deux `component` (`8480-6`, `8462-4`).
- Une valeur absente est exprimée par `dataAbsentReason`, jamais par une valeur nulle.

## 3. Capteur → Device / DeviceMetric

| Donnée | Élément FHIR |
|---|---|
| `device_id` (`NBD-DEV-000N`) | `Device.identifier` et `Device.id` |
| modèle, `firmware_version` | `Device.name`, `Device.version` (type *firmware*) |
| patient équipé | `DeviceAssociation.subject` |
| `capabilities` | une `DeviceMetric` par constante (`type` = code LOINC, `category = measurement`) |
| `sampling_interval_ms` | `DeviceMetric.measurementFrequency` |
| `Heartbeat.battery_percent` | `Observation` de niveau de batterie rattachée au `Device` |

## 4. NEWS2 → RiskAssessment

| Champ Protobuf `News2Score` | Élément FHIR `RiskAssessment` |
|---|---|
| `total` | `Observation` du score total (`valueInteger`, code local `news2-total` du système `https://nabd.tn/fhir/CodeSystem/clinical-score`), référencée par `basis` — un score n'est pas une probabilité : `prediction.probability[x]` reste vide |
| `risk` | `prediction[0].qualitativeRisk` : `LOW` → `low`, `LOW_MEDIUM` → `moderate` (texte « faible à moyen »), `MEDIUM` → `moderate`, `HIGH` → `high` |
| `components[]` | `basis[]` : références aux `Observation` sources ; points dans `Observation.component` du score |
| `red_parameter` | `prediction[0].rationale` (« paramètre isolé à 3 points : … ») |
| `spo2_scale` | `note` + extension `https://nabd.tn/fhir/StructureDefinition/news2-spo2-scale` |
| `complete` | `status` : `final` si complet, `preliminary` sinon |
| `computed_at` | `occurrenceDateTime` |
| — | `method` = « NEWS2 (Royal College of Physicians, 2017) », `subject` = patient |

Hypothèses assumées : aucun code LOINC n'a pu être vérifié pour le **score NEWS2 total** ni pour l'échelle
**ACVPU** ; un système de codes local (`https://nabd.tn/fhir/CodeSystem/clinical-score` : `news2-total`, `acvpu`)
est utilisé en attendant. Le NEWS2 ne s'applique ni avant 16 ans ni chez la femme enceinte (RCP).

## 5. `Alert` → Flag, DetectedIssue, Communication

| Champ (`Alert` Protobuf / événement `alert.raised`) | FHIR |
|---|---|
| `alert_id` / `alertId` | `Flag.identifier`, `DetectedIssue.identifier` |
| `patient_id` / `patientId` | `Flag.subject`, `DetectedIssue.subject` |
| `type` | `Flag.code` et `DetectedIssue.code` (système `https://nabd.tn/fhir/CodeSystem/alert-type`) |
| `risk` | `DetectedIssue.severity` : `LOW` → `low`, `LOW_MEDIUM` / `MEDIUM` → `moderate`, `HIGH` → `high` |
| `status` | `Flag.status` : `ACTIVE`, `ACKNOWLEDGED` → `active` ; `RESOLVED` → `inactive` — `DetectedIssue.status` : `preliminary` → `final` après acquittement |
| `message` | `Flag.code.text`, `DetectedIssue.detail` |
| `evidence[]` | `DetectedIssue.evidence.detail` (références aux `Observation`) |
| `news2` | `DetectedIssue.evidence.detail` (référence au `RiskAssessment`) |
| `fall` (`impact_g`, `immobility_seconds`) | `Observation` de chute (`component` : impact en `g`, immobilité en `s`) |
| `raised_at` | `Flag.period.start`, `DetectedIssue.identifiedDateTime` |
| `acknowledged_by`, `acknowledged_at` | `Communication` (`sender` = praticien, `sent`, `about` = `Flag`, `status = completed`) |

Les pré-alertes IA (`tn.nabd.ai.anomaly.detected.v1`) sont des `DetectedIssue` de `status = preliminary` et de
`severity = low`, marquées par l'extension `https://nabd.tn/fhir/StructureDefinition/non-decisional` : elles ne
créent jamais de `Flag`.

## 6. Sécurité des données

Toute ressource issue de la télémétrie porte `meta.security` = `N` (confidentialité normale, système
`v3-Confidentiality`) et une `Provenance` désignant le capteur (`agent.who` = `Device`). Seuls les rôles soignants
lisent ces données (Loi organique 2004-63, art. 63).

## 7. Exemple — fréquence cardiaque d'Ahmed Ben Salah

```json
{
  "resourceType": "Observation",
  "status": "final",
  "category": [
    {
      "coding": [
        {
          "system": "http://terminology.hl7.org/CodeSystem/observation-category",
          "code": "vital-signs"
        }
      ]
    }
  ],
  "code": {
    "coding": [{ "system": "http://loinc.org", "code": "8867-4", "display": "Heart rate" }]
  },
  "subject": { "reference": "Patient/0190a000-0000-7000-8000-000000000001" },
  "device": { "reference": "Device/NBD-DEV-0001" },
  "effectiveDateTime": "2026-11-17T10:20:28Z",
  "valueQuantity": {
    "value": 132,
    "unit": "/min",
    "system": "http://unitsofmeasure.org",
    "code": "/min"
  }
}
```
