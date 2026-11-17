// Lance toutes les validations de contrats (scripts « validate:* » de contracts/package.json) et affiche un bilan.
// Usage : npm run validate   (depuis contracts/, après `npm ci`)
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const steps = [
  ['validate:xsd', 'SOAP — XSD, WSDL et exemples'],
  ['validate:openapi', 'REST — OpenAPI (Spectral + conventions)'],
  ['validate:proto', 'gRPC — Protobuf (buf lint + buf build)'],
  ['validate:graphql', 'GraphQL — SDL'],
  ['validate:asyncapi', 'Événements — AsyncAPI'],
  ['validate:events', 'Événements — JSON Schema et exemples'],
  ['validate:seed', 'Jeu de données de référence'],
  ['validate:consistency', 'Cohérence transversale'],
];

const results = [];
for (const [script, label] of steps) {
  console.log(`\n=== ${label} (npm run ${script}) ===`);
  const run = spawnSync('npm', ['run', '--silent', script], { cwd: root, stdio: 'inherit', shell: true });
  results.push([label, run.status === 0]);
}

console.log('\n=== Bilan ===');
for (const [label, ok] of results) console.log(`${ok ? 'OK    ' : 'ÉCHEC '} ${label}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
