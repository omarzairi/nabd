// Generates the TypeScript types of the REST contracts (OpenAPI 3.1 → openapi-typescript).
// Contract-first: the files under `src/api/rest/generated/` are never edited by hand.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import openapiTS, { astToString } from 'openapi-typescript';

const here = dirname(fileURLToPath(import.meta.url));
const contracts = resolve(here, '../../contracts/openapi');
const out = resolve(here, '../src/api/rest/generated');

const specs = {
  'patient-portal.v1.yaml': 'portal.d.ts',
  'integration-hub.v1.yaml': 'hub.d.ts',
  'ai-copilot.v1.yaml': 'ai.d.ts',
  'device-simulator.v1.yaml': 'simulator.d.ts',
};

mkdirSync(out, { recursive: true });
for (const [spec, file] of Object.entries(specs)) {
  const ast = await openapiTS(pathToFileURL(resolve(contracts, spec)));
  const banner = `// Generated from contracts/openapi/${spec} by \`npm run codegen:rest\` — do not edit.\n`;
  writeFileSync(resolve(out, file), banner + astToString(ast));
  console.log(`codegen:rest — ${file}`);
}
