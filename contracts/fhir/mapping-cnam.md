# Correspondance CNAM (SOAP) ↔ modèle canonique FHIR R5 ↔ API de couverture (gRPC)

> Référence pour le service de médiation `integration-hub` (S5) : *Canonical Data Model*, *Message Translator*,
> *Anti-Corruption Layer*. Le modèle canonique est **HL7 FHIR R5 (5.0.0)**. Sources des contrats :
> `contracts/wsdl/cnam.xsd`, `contracts/proto/nabd/coverage/v1/coverage.proto`. Données fictives.

## 1. Vue d'ensemble

| Opération SOAP (`cnam-soap`) | RPC gRPC (`nabd.coverage.v1.CoverageService`) | Point d'accès REST/FHIR du hub | Ressources FHIR R5 |
|---|---|---|---|
| `verifierDroitsCNAM` | `CheckCoverage` | `POST /fhir/CoverageEligibilityRequest/$check` | `CoverageEligibilityRequest` → `CoverageEligibilityResponse` (+ `Coverage` contenue) |
| `emettreFeuilleDeSoins` | `IssueCareSheet` | `POST /fhir/Claim/$submit` | `Claim` → `ClaimResponse` |
| `consulterHistorique` | `GetCertifiedHistory` | `GET /fhir/ExplanationOfBenefit?patient={patientId}` | `Bundle` de `ExplanationOfBenefit` (+ `Condition`) |
| `comparerPrisesEnCharge` | `ComparePrestations` | — (gRPC et laboratoire `/translate`) | deux `ClaimResponse` simulées (`Claim.use = predetermination`) |
| `consulterDossierPatient` | `GetPatientRecord` | `GET /fhir/Patient/{patientId}` | `Patient` (lecture simple). Les `Condition`, `AllergyIntolerance` et `MedicationRequest` du dossier sont produites par le même traducteur mais ne sont renvoyées que par gRPC `GetPatientRecord` et par `/translate` (`Bundle`) |

Le hub reçoit un `patientId` de la plateforme (UUID) et le traduit en `identifiantUnique` CNAM grâce au jeu de
données de référence (`contracts/seed/seed-data.yaml`, section `cnam.insured`).

## 2. Systèmes de codage et identifiants

| Concept | `system` FHIR | Remarque |
|---|---|---|
| Identifiant plateforme du patient | `https://nabd.tn/fhir/sid/patient-id` | UUIDv7 |
| Identifiant unique CNAM | `https://nabd.tn/fhir/sid/cnam-identifiant-unique` | hypothèse : 10 caractères |
| Code conventionnel du prestataire | `https://nabd.tn/fhir/sid/cnam-code-conventionnel` | hypothèse de format |
| Numéro de bulletin de soins | `https://nabd.tn/fhir/sid/cnam-numero-bs` | hypothèse de format |
| Numéro de décision APCI | `https://nabd.tn/fhir/sid/cnam-decision-apci` | hypothèse de format |
| Filière | `https://nabd.tn/fhir/CodeSystem/cnam-filiere` | `PUBLIQUE`, `PRIVEE`, `REMBOURSEMENT` |
| Type de prestation | `https://nabd.tn/fhir/CodeSystem/cnam-type-prestation` | valeurs de `TypePrestation` |
| Lettre-clé | `https://nabd.tn/fhir/CodeSystem/cnam-lettre-cle` | valeurs de `LettreCle` |
| Code APCI (1–24) | `https://nabd.tn/fhir/CodeSystem/cnam-apci` | liste officielle des 24 affections |
| Catégorie V/E/I | `https://nabd.tn/fhir/CodeSystem/cnam-categorie-medicament` | |
| Code d'erreur CNAM | `https://nabd.tn/fhir/CodeSystem/cnam-code-erreur` | valeurs de `CodeErreur` |
| Médicament (CODE_PCT) | `urn:tn:pct` | codes **fictifs** `PCTF…` |
| Médicament (ATC) | `http://www.whocc.no/atc` | |
| Diagnostic | `http://hl7.org/fhir/sid/icd-10` | CIM-10 (utilisée par la CNAM) |

**Montants.** SOAP et gRPC transportent des entiers en **millimes** ; FHIR utilise `Money` :
`{ "value": millimes / 1000, "currency": "TND" }` (3 décimales). Exemple : `45000` ↔ `{"value": 45.000, "currency": "TND"}`.

**Énumérations français ↔ anglais.** Les valeurs du XSD (français) et de `coverage.proto` (anglais) se
correspondent une à une, dans l'ordre de déclaration ; chaque valeur Protobuf cite son équivalent SOAP en commentaire.

## 3. `verifierDroitsCNAM` ↔ CoverageEligibilityRequest / Response

| SOAP (requête) | gRPC `CheckCoverageRequest` | FHIR `CoverageEligibilityRequest` |
|---|---|---|
| `identifiantUnique` | `patient_id` (traduit par le hub) | `patient.identifier` (système identifiant unique CNAM) |
| `qualite`, `rang` | `beneficiary_role`, `beneficiary_rank` | `insurance.coverage` → `Coverage.relationship` + `Coverage.dependent` |
| `dateSoins` | `care_date` | `servicedDate` |
| `codeConventionnel` | `provider_code` | `provider.identifier` |
| `typePrestation` | `prestation_type` | `item.category` |
| — | — | `purpose = ["validation", "benefits"]`, `insurer` = Organization CNAM, `status = active` |

| SOAP `DroitsAssurance` | gRPC `Coverage` | FHIR `CoverageEligibilityResponse` |
|---|---|---|
| `droitsOuverts` | `status` (`COVERED` / `CLOSED`) | `insurance.inforce` |
| `motifFermeture` | `closure_reason` | `disposition` (texte) + `error.code` si fermé |
| faute `ASSURE_INCONNU` | `status = UNKNOWN` | `outcome = error`, `error.code = ASSURE_INCONNU` |
| faute `CARTE_EXPIREE` | `status = CLOSED`, `closure_reason = CARD_EXPIRED` | `insurance.inforce = false`, `disposition`, `error.code = CARTE_EXPIREE` |
| `filiere` | `pathway` | `Coverage.class` (type `plan`) |
| `caisseAffiliation` | — | `Coverage.class` (type `group`) |
| `codeMedecinFamille` | `family_doctor_code` | extension `…/StructureDefinition/cnam-medecin-famille` sur `Coverage` |
| `carteSoins.dateValidite` | `card_valid_until` | `Coverage.period.end` ; `carteSoins.numero` → `Coverage.identifier` |
| `exerciceAnnuel` | `fiscal_year` | `insurance.benefitPeriod` (1ᵉʳ janvier – 31 décembre) |
| `plafond.plafondAnnuel` | `ceiling.ceiling_millimes` | `insurance.item.benefit.allowedMoney` (type `benefit`, terme `annual`) |
| `plafond.montantConsomme` | `ceiling.consumed_millimes` | `insurance.item.benefit.usedMoney` |
| `plafond.reliquat` | `ceiling.remaining_millimes` | calculé (`allowedMoney − usedMoney`) |
| `apciActives` | `active_apci` | `Condition` (CIM-10) référencées + `insurance.item` hors plafond à 100 % |
| `tauxApplicable` | `applicable_rate_percent` | `insurance.item.benefit` de type `copay-percent` = `100 − taux` |
| `horsPlafond` | `outside_ceiling` | `insurance.item.excluded = false`, extension `…/cnam-hors-plafond` |
| `dateVerification` | `checked_at` | `created` |

**Une urgence n'est jamais refusée.** Pour la vérification de couverture, aucune issue métier n'est une erreur :
`DROITS_FERMES` et `CARTE_EXPIREE` donnent `CLOSED`, `ASSURE_INCONNU` donne `UNKNOWN` (HTTP 200 côté FHIR, réponse
normale côté gRPC). Seule une panne technique (CNAM injoignable, délai dépassé) est une erreur réessayable :
gRPC `UNAVAILABLE` / `DEADLINE_EXCEEDED`, HTTP 503. L'orchestrateur, tentatives épuisées, retient `UNKNOWN` et
poursuit l'intervention. `FAILED_PRECONDITION` n'est jamais utilisé par `CheckCoverage`.

## 4. `emettreFeuilleDeSoins` ↔ Claim / ClaimResponse

| SOAP `FeuilleDeSoins` | gRPC `IssueCareSheetRequest` | FHIR `Claim` |
|---|---|---|
| `referenceEmetteur` | `idempotency_key` | `identifier` (clé d'idempotence) |
| `identifiantUnique`, `beneficiaire` | `patient_id` | `patient`, `insurance.coverage` |
| `codeConventionnelPrestataire` | `provider_code` | `provider` |
| `modePaiement` | déduit de la filière | `payee.type` (`provider` = tiers payant, `subscriber` = remboursement) |
| `dateSoins` / `dateDepot` | `care_date` / date d'émission | `billablePeriod` / `created` |
| `urgence` | `emergency` | `priority = stat` (sinon `normal`) |
| `numeroDecisionAPCI` | `apci_decision_number` | `supportingInfo` (catégorie `apci`) + `diagnosis` |
| `actes/acte` | `acts` | `item` : `productOrService` (code d'acte + lettre-clé), `quantity` = coefficient, `net` = honoraires |
| `medicaments/medicament` | `medicines` | `item` : `productOrService` (CODE_PCT), `quantity`, `category` = V/E/I |
| — | — | `use = claim`, `type = professional` ou `pharmacy`, `status = active` |

| SOAP `FeuilleDeSoinsCertifiee` | gRPC `CareSheet` | FHIR `ClaimResponse` |
|---|---|---|
| `numeroBS` | `care_sheet_number` | `identifier` |
| `statut` `ACCEPTEE` / `REJETEE` / `A_REGULARISER` | `billing_status` `ACCEPTED` / `REJECTED` / `TO_REGULARIZE` | `outcome` `complete` / `error` / `queued` (+ `disposition`) |
| `montantTotal` | `total_millimes` | `total` (catégorie `submitted`) |
| `partCNAM` | `cnam_share_millimes` | `total` (catégorie `benefit`), `payment.amount` |
| `ticketModerateur` | `copayment_millimes` | `total` (catégorie `copay`) |
| `reliquatApres` | `remaining_after_millimes` | extension `…/cnam-reliquat-apres` |
| `decomptes/decompte` | `lines` (`Adjudication`) | `item.adjudication` : `eligible` (base), `eligpercent` (taux), `benefit` (part CNAM), `copay` (reste à charge) |
| `motifRejet` | faute gRPC (voir §7) | `error.code` |
| `ds:Signature` (XMLDSig enveloppée) | `signed_document`, `signature_verified` | `Provenance.signature` (type `1.2.840.10065.1.12.1.1` « Author's Signature » du système `urn:iso-astm:E1762-95:2013` — la CNAM signe le document qu'elle émet ; `sigFormat = application/signature+xml`, données = document XML signé) |

## 5. `consulterHistorique` ↔ ExplanationOfBenefit

| SOAP `HistoriqueMedical` | gRPC `GetCertifiedHistoryResponse` | FHIR |
|---|---|---|
| `bulletins/bulletin` | `care_sheets` | un `ExplanationOfBenefit` par bulletin (`identifier` = numéro BS, `outcome`, `total`, `payment`) |
| `actes/acte` | `acts` | `ExplanationOfBenefit.item` du bulletin correspondant (`servicedDate`, `productOrService`, `diagnosisSequence`) |
| `diagnostics/diagnostic` | `diagnoses` | `Condition` (`code` CIM-10, `onsetDateTime`) ; APCI → `Condition.category = apci` |
| `decisionsAPCI` | `apci_decisions` | `Condition` + `Coverage.costToBeneficiary.exception` (exonération APCI, période = durée de la décision) |
| `consommationPlafond` | `ceiling` | `ExplanationOfBenefit.benefitBalance.financial` (`allowedMoney`, `usedMoney`) |
| `certification` | `certification` | `Provenance` (`agent` = CNAM, `recorded`, `entity` = référence de certification) |

## 6. `consulterDossierPatient` ↔ Patient et ressources cliniques

| SOAP `DossierPatient` | gRPC `PatientRecord` | FHIR |
|---|---|---|
| `identifiantUnique` | `cnam_identifier` | `Patient.identifier` |
| `identite` (`nom`, `prenom`, `dateNaissance`, `sexe`) | `family_name`, `given_name`, `birth_date`, `sex` | `Patient.name`, `birthDate`, `gender` (`M` → `male`, `F` → `female`) |
| `groupeSanguin` | `blood_group` | `Observation` (LOINC `882-1` « ABO and Rh group [Type] in Blood ») |
| `antecedents/antecedent` | `history` | `Condition` (`clinicalStatus` = `active` / `resolved`) |
| `allergies/allergie` | `allergies` | `AllergyIntolerance` (`code`, `reaction.manifestation`, `criticality` : `LEGERE` → `low`, `MODEREE` → `low`, `SEVERE` → `high`) |
| `traitementsEnCours/traitement` | `treatments` | `MedicationRequest` (`medication` : CODE_PCT + ATC + DCI, `dosageInstruction.text`, `authoredOn`) |
| `apci` | `apci_decisions` | `Condition` + exonération sur `Coverage` (voir §5) |
| `certification` | `certification` | `Provenance` |

## 7. Erreurs

Le tableau vaut pour `IssueCareSheet`, `GetCertifiedHistory`, `ComparePrestations`, `GetPatientRecord` et leurs
équivalents REST. **Il ne s'applique pas à `CheckCoverage` / `$check`** (voir §3 : statuts `CLOSED` / `UNKNOWN`).

| `codeErreur` SOAP | Code gRPC (`ErrorInfo.reason` = code SOAP, `domain` = `cnam.nabd.tn`) | HTTP du hub + `OperationOutcome.issue.code` |
|---|---|---|
| `ASSURE_INCONNU` | `NOT_FOUND` | 404 `not-found` |
| `DROITS_FERMES` | `FAILED_PRECONDITION` (`IssueCareSheet` en urgence : feuille `TO_REGULARIZE`, pas d'erreur) | 422 `business-rule` |
| `CARTE_EXPIREE` | `FAILED_PRECONDITION` | 422 `business-rule` |
| `PLAFOND_ATTEINT` | `FAILED_PRECONDITION` | 422 `business-rule` |
| `DELAI_DEPOT_DEPASSE` | `FAILED_PRECONDITION` | 422 `business-rule` |
| `MEDECIN_FAMILLE_REQUIS` | `FAILED_PRECONDITION` | 422 `business-rule` |
| `ACCORD_PREALABLE_REQUIS` | `FAILED_PRECONDITION` | 422 `business-rule` |
| `PRESTATAIRE_NON_CONVENTIONNE` | `PERMISSION_DENIED` | 403 `forbidden` |
| `MEDICAMENT_NON_REMBOURSABLE` | `FAILED_PRECONDITION` | 422 `business-rule` |
| CNAM injoignable, disjoncteur ouvert | `UNAVAILABLE` | 503 `transient` |
| Délai dépassé | `DEADLINE_EXCEEDED` | 504 `timeout` |

`OperationOutcome.issue.details.coding` porte le code d'erreur CNAM (système `cnam-code-erreur`) et
`issue.diagnostics` le message français de la faute SOAP.

## 8. Codes externes vérifiés

Vérifiés en ligne le 2026-11-17 :

| Code | Libellé officiel | Source |
|---|---|---|
| LOINC `882-1` | ABO and Rh group [Type] in Blood | Serveur de terminologie HL7, LOINC 2.83 : <https://tx.fhir.org/r4/CodeSystem/$lookup?system=http://loinc.org&code=882-1> (la page <https://loinc.org/882-1/> est protégée contre les robots) |
| `urn:iso-astm:E1762-95:2013` `1.2.840.10065.1.12.1.1` | Author's Signature | Jeu de valeurs FHIR R5 *Signature Type Codes* : <https://hl7.org/fhir/R5/valueset-signature-type.html> |

## 9. Exemple — réponse d'éligibilité de Fatma Trabelsi (extrait)

Traduction de `contracts/wsdl/examples/verifierDroitsCNAM-response.xml`.

```json
{
  "resourceType": "CoverageEligibilityResponse",
  "status": "active",
  "purpose": ["validation", "benefits"],
  "patient": {
    "identifier": {
      "system": "https://nabd.tn/fhir/sid/cnam-identifiant-unique",
      "value": "1987654302"
    }
  },
  "created": "2026-11-17T09:15:02Z",
  "insurer": { "display": "CNAM (simulation Nabd)" },
  "outcome": "complete",
  "insurance": [
    {
      "inforce": true,
      "benefitPeriod": { "start": "2026-01-01", "end": "2026-12-31" },
      "item": [
        {
          "category": {
            "coding": [
              {
                "system": "https://nabd.tn/fhir/CodeSystem/cnam-type-prestation",
                "code": "CONSULTATION"
              }
            ]
          },
          "benefit": [
            {
              "type": { "coding": [{ "code": "benefit" }] },
              "allowedMoney": { "value": 450.000, "currency": "TND" },
              "usedMoney": { "value": 180.000, "currency": "TND" }
            },
            {
              "type": { "coding": [{ "code": "copay-percent" }] },
              "allowedUnsignedInt": 30
            }
          ]
        }
      ]
    }
  ]
}
```
