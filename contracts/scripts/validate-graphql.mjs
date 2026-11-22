// Valide le schéma GraphQL du tableau de bord médical :
//   1. construction du schéma (graphql `buildSchema` + `assertValidSchema`) ;
//   2. présence des opérations de la spécification de conception (§6.3) et de leurs arguments ;
//   3. forme « Relay Cursor Connections » de `patients` ;
//   4. chaque type, champ racine et valeur d'énumération métier est documenté.
// Usage : node contracts/scripts/validate-graphql.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  assertValidSchema,
  buildSchema,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isNonNullType,
  isObjectType,
} from 'graphql';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] ?? resolve(root, 'graphql/clinical-dashboard.graphql');
const errors = [];
const check = (condition, message) => {
  if (!condition) errors.push(message);
};

let schema;
try {
  schema = buildSchema(readFileSync(file, 'utf8'));
  assertValidSchema(schema);
} catch (e) {
  console.error(`ERREUR schéma GraphQL invalide : ${e.message}`);
  process.exit(1);
}

const expected = {
  Query: {
    patient: ['id'],
    patients: ['filter', 'first', 'after'],
    careHistory: ['patientId', 'groupBy', 'from', 'to'],
    interventions: ['status'],
    intervention: ['id'],
  },
  Mutation: {
    publishInterventionSheet: ['input'],
    acknowledgeIntervention: ['id', 'note'],
    markFalseAlarm: ['id', 'reason'],
  },
  Subscription: {
    alertRaised: ['patientId'],
    interventionUpdated: ['id'],
    vitalsUpdated: ['patientId'],
    // Pré-alertes IA (§8.2, décision R21) : affichées, jamais décisionnelles.
    anomalyDetected: ['patientId'],
  },
};

for (const [typeName, fields] of Object.entries(expected)) {
  const type = schema.getType(typeName);
  check(isObjectType(type), `type racine ${typeName} absent`);
  if (!isObjectType(type)) continue;
  const actual = type.getFields();
  for (const [fieldName, args] of Object.entries(fields)) {
    const field = actual[fieldName];
    check(field, `${typeName}.${fieldName} absent`);
    if (!field) continue;
    check(field.description, `${typeName}.${fieldName} sans description`);
    const argNames = field.args.map((a) => a.name).sort();
    check(
      JSON.stringify(argNames) === JSON.stringify([...args].sort()),
      `${typeName}.${fieldName} : arguments ${argNames.join(', ')} ≠ ${args.join(', ')}`,
    );
  }
}

// Filtre de la spécification : {service, pathology, riskLevel, search}.
const filter = schema.getType('PatientFilter');
check(isInputObjectType(filter), 'input PatientFilter absent');
if (isInputObjectType(filter)) {
  for (const f of ['service', 'pathology', 'riskLevel', 'search']) {
    check(filter.getFields()[f], `PatientFilter.${f} absent`);
  }
}
const granularity = schema.getType('CareHistoryGranularity');
check(
  isEnumType(granularity) && ['DAY', 'WEEK', 'MONTH'].every((v) => granularity.getValue(v)),
  'CareHistoryGranularity doit contenir DAY, WEEK, MONTH',
);

// Relay Cursor Connections.
const connection = schema.getType('PatientConnection');
const edge = schema.getType('PatientEdge');
const pageInfo = schema.getType('PageInfo');
check(
  getNamedType(schema.getQueryType().getFields().patients.type) === connection,
  'Query.patients doit renvoyer PatientConnection',
);
if (isObjectType(connection) && isObjectType(edge) && isObjectType(pageInfo)) {
  check(getNamedType(connection.getFields().edges?.type) === edge, 'PatientConnection.edges doit lister PatientEdge');
  check(getNamedType(connection.getFields().pageInfo?.type) === pageInfo, 'PatientConnection.pageInfo absent');
  check(isNonNullType(connection.getFields().pageInfo?.type), 'PatientConnection.pageInfo doit être non nul');
  check(String(edge.getFields().cursor?.type) === 'String!', 'PatientEdge.cursor doit être String!');
  check(getNamedType(edge.getFields().node?.type)?.name === 'Patient', 'PatientEdge.node doit être Patient');
  check(String(pageInfo.getFields().hasNextPage?.type) === 'Boolean!', 'PageInfo.hasNextPage doit être Boolean!');
  check(String(pageInfo.getFields().hasPreviousPage?.type) === 'Boolean!', 'PageInfo.hasPreviousPage doit être Boolean!');
  check(String(pageInfo.getFields().startCursor?.type) === 'String', 'PageInfo.startCursor doit être String');
  check(String(pageInfo.getFields().endCursor?.type) === 'String', 'PageInfo.endCursor doit être String');
} else {
  errors.push('types Relay PatientConnection / PatientEdge / PageInfo incomplets');
}

// Documentation des types.
let types = 0;
for (const type of Object.values(schema.getTypeMap())) {
  if (type.name.startsWith('__') || ['String', 'Int', 'Float', 'Boolean', 'ID'].includes(type.name)) continue;
  if (['Query', 'Mutation', 'Subscription'].includes(type.name) || type.name.endsWith('Payload')) continue;
  types += 1;
  check(type.description, `type ${type.name} sans description`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
console.log(`OK    Schéma GraphQL valide : ${types} types documentés, connexion Relay « patients » conforme.`);
