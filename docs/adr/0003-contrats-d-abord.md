---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0003 — Contrats d'abord (*contract-first*) pour toutes les interfaces

## Contexte et problème

Neuf services en sept langages sont développés en parallèle. Sans source de vérité commune, chaque équipe invente
ses noms et ses types, et l'intégration échoue tard. Le sujet exige par ailleurs la documentation technique
(WSDL, OpenAPI, SDL, `.proto`).

## Options envisagées

1. **Code d'abord** : chaque service génère son contrat à partir de son code — rapide, mais le contrat suit
   l'implémentation et les consommateurs découvrent les ruptures trop tard.
2. **Contrats d'abord** : les contrats sont écrits, validés et relus **avant** les services, qui génèrent leur code
   à partir d'eux.
3. **Tests de contrat pilotés par le consommateur** (Pact) [PACT], [FOWLER-CDC] : puissant, mais demande un
   courtier et une maturité d'équipe hors de portée du calendrier.

## Décision

Option 2. Le dossier `contracts/` est la source de vérité :

| Interface | Contrat | Outillage |
|---|---|---|
| SOAP | `wsdl/cnam.wsdl`, `cnam.xsd` (document/literal wrapped) [WSDL11], [WSI-BP20] | JAXB, validation XSD |
| REST | `openapi/*.v1.yaml` : portail, hub, ai-copilot, simulateur | Spectral, Schemathesis |
| GraphQL | `graphql/clinical-dashboard.graphql` | GraphQL Code Generator |
| gRPC | module Buf `proto/nabd/{telemetry,coverage,events}/v1` | `buf lint`, `buf breaking`, protovalidate |
| Événements | `asyncapi/nabd-events.v1.yaml` + `jsonschema/*.schema.json` [ASYNCAPI3], [JSONSCHEMA] | validation des exemples |
| Modèle canonique | `fhir/mapping-*.md` | HAPI FHIR |
| Données | `seed/seed-data.yaml` | chargé par tous les services |

Décisions associées (registre d'exécution) :

- **R7** — le principe s'étend à toute API HTTP inter-services : contrats OpenAPI ajoutés pour `integration-hub`,
  `ai-copilot` et `device-simulator`.
- **R9** — une seule orthographe par concept dans tous les contrats, corrigée avant que les services ne génèrent
  leur code (un renommage après coup coûterait environ huit fois plus cher).
- **R5** — identifiants en anglais partout (`TO_REGULARIZE`), sauf dans le monde SOAP/XSD qui garde le vocabulaire
  français de la CNAM (`A_REGULARISER`).
- **R18** — en cas de divergence entre une consigne et un contrat validé, **le contrat l'emporte**.
- **R20, R21** — une évolution passe d'abord par le contrat (événement `appointment.rescheduled`, pré-alertes IA
  dans le SDL), puis par les services.

## Conséquences

- Positif : les services ont pu être développés en parallèle sans se bloquer ; le code généré interdit les
  divergences de noms ; `contracts/scripts/validate-all.mjs` vérifie l'ensemble (8 contrôles sur 8 verts à la
  livraison des contrats).
- Négatif : un coût initial (les contrats ont demandé un tour de revue complet avant le premier service) ; toute
  évolution demande de modifier le contrat puis chaque partie.
- Limite : la politique WS-Security n'est décrite qu'en prose dans le WSDL (pas de WS-SecurityPolicy) ; pas de
  registre de schémas à l'exécution, les schémas vivent dans le dépôt.

## Sources

[MS-CDCT], [FOWLER-CDC], [PACT], [WSDL11], [WSI-BP20], [OAS32], [GQL-SPEC], [PROTOBUF-ED], [ASYNCAPI3],
[JSONSCHEMA], [AIP-180] ; `contracts/README.md` ; spécification §6.
