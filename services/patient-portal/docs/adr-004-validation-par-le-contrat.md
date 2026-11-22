---
status: accepted
date: 2026-11-22
decision-makers: équipe Nabd (tâche 4, patient-portal)
---

# Validation des corps de requête par les schémas du contrat OpenAPI

## Contexte et problème

Le contrat `contracts/openapi/patient-portal.v1.yaml` est la source de vérité (*contract-first*). Les corps de requête
y sont décrits finement (`additionalProperties: false`, motifs E.164, formats `uuid`/`email`, longueurs, `oneOf` avec
`null`, `minProperties`). Recopier ces règles en C# crée un risque de dérive entre le code et le contrat.

## Facteurs de décision

* Zéro dérive entre contrat et validation.
* Messages d'erreur en français, champ par champ (`errors[{field, message}]`).
* Coût d'exécution raisonnable.

## Options envisagées

* Validation manuelle par DTO (attributs ou code).
* Génération de code depuis le contrat.
* Validation à l'exécution contre les schémas du contrat (OpenAPI 3.1 = JSON Schema 2020-12) avec JsonSchema.Net.

## Décision

Option 3 : au démarrage, le YAML du contrat est chargé ; pour chaque schéma de corps (`AppointmentCreate`,
`AppointmentUpdate`, `PatientPatch`, `EmergencyAppointmentRequest`, `AmbulanceDispatchRequest`, `CancellationRequest`)
un schéma autonome est construit (`$defs` = `components.schemas`) et évalué avec l'assertion de format activée. Les
paramètres de chemin, de requête et d'en-tête sont analysés strictement (UUID canonique, date-heure RFC 3339, énumérations,
bornes). Les règles métier supplémentaires (cohérence d'adresse, modalité du créneau…) restent dans le domaine.

### Conséquences

* Bon : modifier le contrat modifie la validation ; les mêmes schémas servent aux tests pour valider les **réponses**.
* Bon : Schemathesis (`negative_data_rejection`) ne trouve aucune donnée invalide acceptée.
* Moins bon : messages génériques par mot-clé de schéma (« format invalide », « champ non autorisé par le contrat »).

### Confirmation

`BookingTests`, `PatientUpdateTests` (corps hors contrat → 400 avec le champ en cause), `ContractVocabularyTests`
(énumérations C# = énumérations du contrat), `OpenApiConformanceTests` (routes = opérations du contrat).
