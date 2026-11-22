---
status: accepté
date: 2026-11-17
decision-makers: équipe Nabd
---

# ADR-0007 — HL7 FHIR R5 comme modèle canonique de la médiation

## Contexte et problème

Le même fait métier (droits d'un assuré, feuille de soins, dossier patient) existe en XML SOAP au vocabulaire
français de la CNAM, en Protobuf pour l'orchestrateur et en JSON pour le Web. Traduire chaque format vers chaque
autre donne N×(N−1) traducteurs. Il faut un pivot.

## Options envisagées

1. **Traducteurs point à point** : simple à deux formats, ingérable à cinq.
2. **Modèle canonique maison** : libre, mais à concevoir, documenter et défendre seuls.
3. **Standard du domaine, HL7 FHIR R5** : ressources déjà définies pour la couverture
   (`CoverageEligibilityRequest/Response`), la facturation (`Claim`, `ClaimResponse`, `ExplanationOfBenefit`) et le
   patient (`Patient`), avec une bibliothèque de référence (HAPI FHIR).

## Décision

**FHIR R5 est le modèle canonique** [EIP-CDM], et il est **confiné à `integration-hub`** :

- chaque format a un **normaliseur** vers le pivot [EIP-NORM] et un **traducteur** depuis le pivot [EIP-MT] : 2×N
  traducteurs au lieu de N×(N−1) ;
- le hub est la **couche anti-corruption** du legacy [MS-ACL], [DDD-EVANS] : le vocabulaire français de la CNAM ne
  sort pas du traducteur JAXB ;
- les correspondances sont des contrats relus : `contracts/fhir/mapping-cnam.md`, `mapping-portal.md`,
  `mapping-telemetry.md` ;
- les autres services **ne dépendent pas de FHIR** : ils consomment le gRPC `nabd.coverage.v1` ou la façade
  REST/FHIR. Le modèle canonique n'est pas imposé à tout le système (ce serait reconstruire un ESB, ADR-0001).

Décision associée **R8** : les points d'accès FHIR portent les montants en `Money` décimal (TND, 3 décimales),
conformément à la sémantique FHIR ; **tous les autres contrats gardent des entiers en millimes**. Exception
unique, documentée.

Le laboratoire de traduction (`POST /translate`) rend ce pivot visible : un message soumis dans un format est
renvoyé dans toutes les représentations (SOAP, XML, JSON, FHIR JSON, Protobuf).

## Conséquences

- Positif : ajout d'un format = un normaliseur et un traducteur ; alignement sur un standard international
  reconnu dans le domaine de la santé ; validation FHIR disponible (`FHIR_VALIDATION_ENABLED`).
- Négatif : FHIR est verbeux et HAPI pèse sur la mémoire de la JVM (limite du conteneur : 512 Mo) ; les profils
  restent des correspondances documentées, pas des profils FHIR formels publiés.
- Dette connue : `GET /fhir/Patient` n'expose pas encore l'identifiant plateforme prévu par `mapping-portal` §2.

## Sources

[EIP-CDM], [EIP-NORM], [EIP-MT], [EIP-CBR], [EIP-CE], [MS-ACL], [AZ-ACL], [DDD-EVANS] ;
`services/integration-hub/docs/adr-002-modele-canonique.md` ; `docs/research/03-healthcare-domain.md` ;
spécification §6.5.
