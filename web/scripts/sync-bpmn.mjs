// Copies the BPMN 2.0 model of the emergency process into `public/` so the SPA can load it at runtime.
// The model lives in `docs/architecture/diagrams/emergency-care.bpmn` (single source of truth, owned by the
// documentation task). While it does not exist, nothing is copied and the client falls back to the
// placeholder diagram it builds from the canonical InterventionStep identifiers.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../../docs/architecture/diagrams/emergency-care.bpmn');
const target = resolve(here, '../public/emergency-care.bpmn');

if (existsSync(source)) {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  console.log(`bpmn:sync — copied ${source}`);
} else {
  rmSync(target, { force: true });
  console.log('bpmn:sync — model not found, the client will render its placeholder diagram');
}
