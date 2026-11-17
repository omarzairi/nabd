// Valide les événements de domaine de Nabd :
//   1. chaque schéma JSON (draft-07) de contracts/jsonschema se compile ;
//   2. chaque exemple contracts/jsonschema/examples/<nom>.example.json est valide pour <nom>.schema.json,
//      et devient invalide si l'on retire une propriété obligatoire (auto-test négatif du validateur) ;
//   3. chaque message JSON de l'AsyncAPI référence un schéma existant, porte le même type CloudEvents que lui,
//      et ses exemples (en-têtes + charge utile) sont valides et identiques à l'exemple de référence ;
//   4. chaque schéma d'événement est référencé par un message AsyncAPI (aucun schéma orphelin).
// Usage : node contracts/scripts/validate-events.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = resolve(root, 'jsonschema');
const exampleDir = resolve(schemaDir, 'examples');
const asyncapiFile = resolve(root, 'asyncapi/nabd-events.v1.yaml');
const errors = [];
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const ajv = new Ajv({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);

const schemas = new Map();
for (const file of readdirSync(schemaDir).filter((f) => f.endsWith('.schema.json')).sort()) {
  const schema = readJson(resolve(schemaDir, file));
  if (!schema.$id?.endsWith(`/${file}`)) errors.push(`${file} : $id doit se terminer par le nom du fichier`);
  schemas.set(file, schema);
  ajv.addSchema(schema);
}
const validators = new Map();
for (const [file, schema] of schemas) {
  try {
    validators.set(file, ajv.getSchema(schema.$id));
  } catch (e) {
    errors.push(`${file} : schéma invalide — ${e.message}`);
  }
}

const describe = (validate) => ajv.errorsText(validate.errors, { separator: ' ; ' });
const eventSchemas = [...schemas.keys()].filter((f) => f !== 'common.schema.json');

// 2. Exemples de référence.
const fixtures = new Map();
for (const file of eventSchemas) {
  const name = basename(file, '.schema.json');
  const validate = validators.get(file);
  if (!validate) continue; // schéma invalide, déjà signalé
  let example;
  try {
    example = readJson(resolve(exampleDir, `${name}.example.json`));
  } catch {
    errors.push(`${name} : exemple manquant (jsonschema/examples/${name}.example.json)`);
    continue;
  }
  fixtures.set(file, example);
  if (!validate(example)) {
    errors.push(`${name}.example.json invalide : ${describe(validate)}`);
    continue;
  }
  const required = schemas.get(file).required ?? [];
  const broken = { ...example };
  delete broken[required[0]];
  if (required.length === 0 || validate(broken)) {
    errors.push(`${name} : l'auto-test négatif n'a pas échoué (propriétés obligatoires manquantes ?)`);
  }
  console.log(`OK    ${name}.example.json valide`);
}

// 3. Messages AsyncAPI.
const asyncapi = parse(readFileSync(asyncapiFile, 'utf8'));
const referenced = new Set();
let messageExamples = 0;
const traits = asyncapi.components?.messageTraits ?? {};
for (const [messageName, message] of Object.entries(asyncapi.components?.messages ?? {})) {
  const ref = message.payload?.$ref;
  if (!ref) continue; // message Protobuf (constantes) ou DLQ : pas de schéma JSON.
  const file = basename(ref);
  if (!schemas.has(file)) {
    errors.push(`AsyncAPI ${messageName} : schéma ${ref} introuvable`);
    continue;
  }
  referenced.add(file);
  const ceType = schemas.get(file).$comment?.replace('ce_type=', '');
  if (message.name !== ceType) {
    errors.push(`AsyncAPI ${messageName} : name « ${message.name} » ≠ type CloudEvents du schéma « ${ceType} »`);
  }
  // Schéma d'en-têtes effectif = traits fusionnés puis en-têtes propres au message.
  const headerProps = {};
  const headerRequired = new Set();
  for (const traitRef of message.traits ?? []) {
    const trait = traits[basename(traitRef.$ref)];
    Object.assign(headerProps, trait?.headers?.properties);
    for (const r of trait?.headers?.required ?? []) headerRequired.add(r);
  }
  Object.assign(headerProps, message.headers?.properties);
  const validateHeaders = ajv.compile({ type: 'object', required: [...headerRequired], properties: headerProps });
  const validate = validators.get(file);
  if (!validate) continue;
  if (!message.examples?.length) errors.push(`AsyncAPI ${messageName} : aucun exemple`);
  for (const example of message.examples ?? []) {
    messageExamples += 1;
    if (!validate(example.payload)) {
      errors.push(`AsyncAPI ${messageName} / ${example.name} : charge utile invalide — ${describe(validate)}`);
    }
    if (!validateHeaders(example.headers ?? {})) {
      errors.push(`AsyncAPI ${messageName} / ${example.name} : en-têtes invalides — ${describe(validateHeaders)}`);
    }
    // Règle de corrélation : chaîne d'une alerte -> alertId ; événement racine hors alerte -> ce_id.
    const expectedCorrelation = example.payload.alertId ?? example.payload.interventionId ?? example.headers?.ce_id;
    if (example.headers?.correlationid !== expectedCorrelation) {
      errors.push(`AsyncAPI ${messageName} / ${example.name} : correlationid ≠ ${expectedCorrelation} (règle de corrélation)`);
    }
    if (example.headers?.ce_type !== ceType) {
      errors.push(`AsyncAPI ${messageName} / ${example.name} : ce_type ≠ ${ceType}`);
    }
  }
  if (!isDeepStrictEqual(message.examples?.[0]?.payload, fixtures.get(file))) {
    errors.push(`AsyncAPI ${messageName} : le premier exemple diffère de jsonschema/examples/${basename(file, '.schema.json')}.example.json`);
  }
}

// 4. Aucun schéma orphelin.
for (const file of eventSchemas) {
  if (!referenced.has(file)) errors.push(`${file} : schéma non référencé par l'AsyncAPI`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
console.log(
  `OK    ${eventSchemas.length} schémas d'événements, ${fixtures.size} exemples de référence et ` +
    `${messageExamples} exemples AsyncAPI valides.`,
);
