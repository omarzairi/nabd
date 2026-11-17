# Validation des contrats

Outillage reproductible de vérification des contrats de `contracts/`. Aucun Docker n'est requis.

## Prérequis

| Outil | Version testée | Rôle |
|---|---|---|
| Node.js + npm | 22 | exécute Spectral, Buf, la CLI AsyncAPI et les scripts `.mjs` |
| JDK | 21 | valide XSD / WSDL (`javax.xml.validation`, lancement « fichier unique ») |

```bash
cd contracts
npm ci            # installe les validateurs épinglés (package-lock.json) ; node_modules/ n'est pas versionné
npm run validate  # lance toutes les validations et affiche un bilan
```

`buf lint` / `buf build` téléchargent la dépendance `buf.build/bufbuild/protovalidate` (épinglée dans
`proto/buf.lock`) depuis le Buf Schema Registry au premier lancement : un accès réseau est nécessaire.

## Commandes

| Script npm | Commande équivalente (depuis `contracts/`) | Ce qui est vérifié |
|---|---|---|
| `validate:xsd` | `java scripts/ValidateXsd.java wsdl/cnam.xsd wsdl/cnam.wsdl wsdl/examples` | Le XSD compile ; le WSDL est bien formé, chaque `wsdl:part` référence un élément du XSD, chaque opération a une faute et est liée en SOAP 1.1 et 1.2 (`literal`) ; chaque exemple de `wsdl/examples/` (charge utile, enveloppe SOAP ou faute) est valide. Remplace `xmllint --noout --schema`. |
| `validate:openapi` | `npx spectral lint "openapi/*.v1.yaml" --ruleset openapi/.spectral.yaml --fail-severity warn` puis `node scripts/check-openapi-conventions.mjs` | Les quatre contrats OpenAPI (portail, hub, copilote IA, simulateur). Règles `spectral:oas` + règles Nabd (`Idempotency-Key` sur les POST créateurs, `If-Match` sur PUT/PATCH, erreurs en `application/problem+json` — `OperationOutcome` en `application/fhir+json` sous `/fhir/` —, exemples, rôles). Le script revérifie ces conventions sans Spectral et la présence de toutes les opérations attendues de chaque contrat. |
| `validate:proto` | `cd proto && npx buf lint && npx buf build` | Règles Buf `STANDARD`, compilation, validité des règles protovalidate. Remplace `docker run bufbuild/buf`. |
| `validate:graphql` | `node scripts/validate-graphql.mjs` | Construction du schéma, opérations et arguments de la spécification, forme *Relay Cursor Connections* de `patients`, documentation des types. |
| `validate:asyncapi` | `node scripts/validate-asyncapi.mjs` (enveloppe de `npx asyncapi validate asyncapi/nabd-events.v1.yaml --fail-severity warn`) | Conformité AsyncAPI 3 (références vers `jsonschema/` comprises). L'enveloppe désactive la télémétrie anonyme de la CLI pour cet appel, sans modifier la configuration de l'utilisateur, et masque les diagnostics d'information (avis de version) ; erreurs et avertissements font échouer la commande. |
| `validate:events` | `node scripts/validate-events.mjs` | Chaque schéma JSON compile ; chaque exemple de `jsonschema/examples/` est valide (et invalide sans propriété obligatoire) ; les exemples de l'AsyncAPI (en-têtes CloudEvents + charge utile) sont valides et identiques aux exemples de référence. |
| `validate:seed` | `node scripts/validate-seed.mjs` | Intégrité du jeu de données : identifiants de la spécification, références croisées, règles CNAM (plafonds, taux, bulletins), NEWS2 des scénarios recalculé. |
| `validate:consistency` | `node scripts/check-consistency.mjs` | Énumérations identiques entre Protobuf, GraphQL, JSON Schema, OpenAPI et XSD ; liste canonique des étapes ; codes d'erreur SOAP ; topics et types CloudEvents ; tout identifiant de démonstration cité dans un contrat existe dans le jeu de données. |

Chaque commande renvoie un code de sortie non nul en cas d'erreur : elles s'enchaînent telles quelles dans la CI
prévue au jalon M7 (tâche 11), où s'ajoutera `buf breaking` contre la branche principale — cette CI n'existe pas
encore.

## Fichiers

| Fichier | Rôle |
|---|---|
| `ValidateXsd.java` | Validateur XSD / WSDL / exemples (JDK seul). |
| `check-openapi-conventions.mjs` | Conventions REST de la spécification §6.2. |
| `validate-graphql.mjs` | Validation du SDL. |
| `validate-asyncapi.mjs` | Validation AsyncAPI sans télémétrie ni bruit. |
| `validate-events.mjs` | Schémas JSON, exemples et exemples AsyncAPI. |
| `validate-seed.mjs` | Intégrité du jeu de données. |
| `check-consistency.mjs` | Cohérence entre contrats. |
| `validate-all.mjs` | Enchaîne tous les scripts `validate:*`. |
