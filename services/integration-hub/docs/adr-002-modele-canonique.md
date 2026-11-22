# ADR-002 — Modèle canonique FHIR R5 et topologie des traducteurs

- **Statut :** accepté
- **Date :** 2026-11-22
- **Portée :** `services/integration-hub` (paquets `domain`, `fhir`, `adapters`, `translate`)

## Contexte et problème

Le hub parle quatre vocabulaires pour le même métier : SOAP/XML de la CNAM (français, `cnam.xsd`), Protobuf
(`nabd.coverage.v1`, anglais), JSON métier et FHIR R5. Cinq opérations, donc dix messages. Traduire chaque format
vers chaque autre demanderait N² traducteurs et disperserait le vocabulaire legacy dans tout le service.

## Options envisagées

1. Traducteurs point à point (SOAP ↔ Protobuf, SOAP ↔ FHIR, Protobuf ↔ FHIR…).
2. **Modèle canonique** [EIP-CDM] : chaque format n'a qu'un traducteur vers et depuis un pivot unique.
3. Pivot = les classes JAXB de la CNAM (le plus rapide à écrire).

## Décision

Option 2. Le pivot échangé entre les routes Camel est la **ressource FHIR R5** (`CanonicalMessage`), conformément
à la spécification §6.5 et à `contracts/fhir/mapping-cnam.md`. Les traducteurs manipulent sa vue typée — les
« messages métier » du paquet `domain` (Kotlin pur, vocabulaire anglais) — de sorte que :

- `CnamJaxbTranslator` est **le seul** endroit qui connaît le vocabulaire français de la CNAM
  (couche anti-corruption [DDD-ACL]) ;
- `CoverageProtoTranslator` porte l'API moderne ; le JSON métier en est dérivé mécaniquement ;
- `CanonicalFhirCodec` (un *mapper* par opération) est le seul endroit qui connaît FHIR.

L'option 3 est rejetée : elle ferait du modèle legacy le cœur du service, exactement ce que la couche
anti-corruption doit empêcher.

### Règles du modèle canonique

- **Montants** : entiers en millimes partout ; `Money` FHIR en TND décimal à 3 décimales (décision R8).
- **Patient** : `Reference.reference = Patient/{id plateforme}` et `Reference.identifier` = identifiant unique
  CNAM. Chaque source n'en connaît qu'un ; le *Content Enricher* complète l'autre depuis l'annuaire.
- **Notions CNAM sans élément FHIR** (hors plafond, reliquat après, motif de fermeture, décision APCI…) :
  extensions `https://nabd.tn/fhir/StructureDefinition/cnam-*`, listées dans `fhir/FhirVocabulary.kt`.
- **Messages à plusieurs ressources** : `Bundle` (`searchset` pour l'historique, `collection` pour le dossier
  patient et la comparaison) ; requêtes sans ressource dédiée : `Parameters`.
- **Feuille de soins signée** : le document XML signé par la CNAM est conservé tel quel dans
  `Provenance.signature` (ressource contenue) et dans `signed_document` ; il n'est jamais régénéré.

## Validation

Les ressources produites sont validées par le validateur d'instances HAPI FHIR avec le paquet R5 embarqué
(`hapi-fhir-validation-resources-r5`) : **aucun téléchargement**, donc utilisable hors ligne. Les systèmes de
codes absents du paquet (`https://nabd.tn/fhir/CodeSystem/*`, `http://terminology.hl7.org/*`) donnent des
avertissements, pas des erreurs. La validation tourne dans les tests (dix messages + `Patient`) ; à l'exécution
elle est optionnelle (`FHIR_VALIDATION_ENABLED`, désactivée par défaut : charger les définitions R5 est coûteux
en mémoire pour un conteneur limité à 512 Mo — coût non mesuré en conteneur) et ne fait que journaliser.

## Conséquences

- (+) Ajouter un protocole = une paire de traducteurs. Le laboratoire `/translate` réutilise les mêmes traducteurs
  que le chemin nominal : ce qui est démontré est ce qui s'exécute.
- (+) Les tests d'aller-retour (message → FHIR → message, exemples du contrat → message → XML) prouvent l'absence de
  perte sur les champs mis en correspondance.
- (−) Deux traductions par appel au lieu d'une ; négligeable devant l'appel SOAP.
- (−) Les extensions `cnam-*` ne sont pas publiées sous forme de `StructureDefinition` : un consommateur FHIR
  tiers les ignore (comportement standard) ; à formaliser si l'API FHIR devait sortir de la plateforme.
