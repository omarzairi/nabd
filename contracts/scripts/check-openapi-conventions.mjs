// Vérifie, indépendamment de Spectral, les conventions REST de la spécification de conception (§6.2) :
//   1. chaque POST qui crée une ressource (201) exige l'en-tête Idempotency-Key ;
//   2. chaque réponse d'erreur est exclusivement en application/problem+json ;
//   3. chaque PUT / PATCH exige If-Match ; chaque GET unitaire modifiable renvoie un ETag ;
//   4. tous les chemins de la spécification §6.2 sont présents.
// Usage : node contracts/scripts/check-openapi-conventions.mjs [fichier.yaml]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] ?? resolve(root, 'openapi/patient-portal.v1.yaml');
const doc = parse(readFileSync(file, 'utf8'));
const errors = [];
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

const expectedOperations = [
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
        errors.push(`${label} : POST créateur sans en-tête Idempotency-Key obligatoire`);
      }
    }
    if ((method === 'put' || method === 'patch') && !header('If-Match')?.required) {
      errors.push(`${label} : ${method.toUpperCase()} sans en-tête If-Match obligatoire`);
    }
    for (const [status, raw] of Object.entries(op.responses ?? {})) {
      const response = deref(raw);
      if (/^[45]/.test(status) || status === 'default') {
        errorResponses += 1;
        const types = Object.keys(response.content ?? {});
        if (types.length !== 1 || types[0] !== 'application/problem+json') {
          errors.push(`${label} ${status} : contenu d'erreur ≠ application/problem+json (${types.join(', ') || 'aucun'})`);
        }
      }
    }
    if (item.put || item.patch) {
      const ok = deref(item.get?.responses?.['200']);
      if (method === 'get' && !ok?.headers?.ETag) {
        errors.push(`${label} : ressource modifiable sans en-tête ETag sur le GET`);
      }
    }
  }
}

for (const expected of expectedOperations) {
  if (!found.has(expected)) errors.push(`Opération de la spécification absente : ${expected}`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(`ERREUR ${e}`);
  process.exit(1);
}
console.log(
  `OK    OpenAPI conforme aux conventions : ${operations} opérations, ${creatingPosts} POST créateurs avec ` +
    `Idempotency-Key, ${errorResponses} réponses d'erreur en application/problem+json.`,
);
