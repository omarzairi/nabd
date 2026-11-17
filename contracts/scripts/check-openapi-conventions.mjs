// Vérifie, indépendamment de Spectral, les conventions REST de la spécification de conception (§6.2) :
//   1. chaque POST qui crée une ressource (201) exige l'en-tête Idempotency-Key ;
//   2. chaque réponse d'erreur est exclusivement en application/problem+json ;
//   3. chaque PUT / PATCH exige If-Match ; chaque GET unitaire modifiable renvoie un ETag ;
//   4. toutes les opérations attendues de chaque contrat (spécification §6.2, §6.5, §8.2, §10) sont présentes.
// Exception FHIR : sous /fhir/, les erreurs sont des OperationOutcome en application/fhir+json.
// Usage : node contracts/scripts/check-openapi-conventions.mjs [fichier.yaml]   (sans argument : tous les contrats)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, resolve } from 'node:path';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
let doc;
const methods = ['get', 'put', 'post', 'patch', 'delete'];

const deref = (node) => {
  let current = node;
  while (current && current.$ref) {
    current = current.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((acc, key) => acc?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  }
  return current;
};

const expectedByContract = {
  'integration-hub.v1.yaml': [
    'GET /fhir/Patient/{patientId}',
    'POST /fhir/CoverageEligibilityRequest/$check',
    'GET /fhir/ExplanationOfBenefit',
    'POST /fhir/Claim/$submit',
    'POST /translate',
    'GET /health/live',
    'GET /health/ready',
  ],
  'ai-copilot.v1.yaml': ['POST /v1/briefings', 'POST /v1/assistant/messages', 'GET /health/live', 'GET /health/ready'],
  'device-simulator.v1.yaml': ['GET /devices', 'POST /scenarios/{patientId}', 'GET /scenarios', 'GET /health/live', 'GET /health/ready'],
};
expectedByContract['patient-portal.v1.yaml'] = [
  'GET /patients/{patientId}',
  'PATCH /patients/{patientId}',
  'GET /practitioners',
  'GET /practitioners/{practitionerId}/slots',
  'GET /patients/{patientId}/appointments',
  'POST /patients/{patientId}/appointments',
  'GET /appointments/{appointmentId}',
  'PUT /appointments/{appointmentId}',
  'DELETE /appointments/{appointmentId}',
  'GET /patients/{patientId}/prescriptions',
  'POST /emergency/appointments',
  'POST /emergency/ambulance-dispatches',
  'GET /emergency/ambulance-dispatches/{dispatchId}',
  'POST /emergency/ambulance-dispatches/{dispatchId}/cancel',
];

function checkContract(file) {
const name = basename(file);
const before = errors.length;
doc = parse(readFileSync(file, 'utf8'));
const expectedOperations = expectedByContract[name] ?? [];
const found = new Set();
let operations = 0;
let errorResponses = 0;
let creatingPosts = 0;

for (const [path, item] of Object.entries(doc.paths ?? {})) {
  for (const method of methods) {
    const op = item[method];
    if (!op) continue;
    operations += 1;
    const label = `${method.toUpperCase()} ${path}`;
    found.add(label);
    const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref);
    const header = (name) => params.find((p) => p.in === 'header' && p.name === name);

    if (method === 'post' && op.responses?.['201']) {
      creatingPosts += 1;
      if (!header('Idempotency-Key')?.required) {
        errors.push(`${name} ${label} : POST créateur sans en-tête Idempotency-Key obligatoire`);
      }
    }
    if ((method === 'put' || method === 'patch') && !header('If-Match')?.required) {
      errors.push(`${name} ${label} : ${method.toUpperCase()} sans en-tête If-Match obligatoire`);
    }
    for (const [status, raw] of Object.entries(op.responses ?? {})) {
      const response = deref(raw);
      if (/^[45]/.test(status) || status === 'default') {
        errorResponses += 1;
        const types = Object.keys(response.content ?? {});
        const expectedType = path.startsWith('/fhir/') ? 'application/fhir+json' : 'application/problem+json';
        if (types.length !== 1 || types[0] !== expectedType) {
          errors.push(`${name} ${label} ${status} : contenu d'erreur ≠ ${expectedType} (${types.join(', ') || 'aucun'})`);
        }
      }
    }
    if (item.put || item.patch) {
      const ok = deref(item.get?.responses?.['200']);
      if (method === 'get' && !ok?.headers?.ETag) {
        errors.push(`${name} ${label} : ressource modifiable sans en-tête ETag sur le GET`);
      }
    }
  }
}

for (const expected of expectedOperations) {
  if (!found.has(expected)) errors.push(`${name} : opération attendue absente — ${expected}`);
}
if (expectedOperations.length === 0) errors.push(`${name} : aucune liste d'opérations attendues n'est définie pour ce contrat`);
if (errors.length === before) {
  console.log(
    `OK    ${name} conforme aux conventions : ${operations} opérations, ${creatingPosts} POST créateur(s) avec ` +
      `Idempotency-Key, ${errorResponses} réponses d'erreur typées (problem+json, ou OperationOutcome sous /fhir/).`,
  );
}
}

const files = process.argv[2]
  ? [resolve(process.argv[2])]
  : Object.keys(expectedByContract).sort().map((f) => resolve(root, 'openapi', f));
for (const file of files) checkContract(file);

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
