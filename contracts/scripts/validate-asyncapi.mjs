// Valide le document AsyncAPI avec la CLI officielle (@asyncapi/cli), sans télémétrie ni bruit :
//   - la collecte anonyme de statistiques de la CLI est désactivée pour cet appel (fichier de configuration
//     temporaire `analyticsEnabled = false` + variable CI), sans toucher à la configuration de l'utilisateur ;
//   - les diagnostics de niveau « information » (dont l'avis « une version plus récente d'AsyncAPI existe » :
//     le contrat reste volontairement en 3.0.0) ne sont pas affichés ;
//   - toute erreur ou tout avertissement fait échouer la commande, et les diagnostics complets sont alors affichés.
// Usage : node contracts/scripts/validate-asyncapi.mjs [fichier.yaml]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] ?? 'asyncapi/nabd-events.v1.yaml';
const configDir = mkdtempSync(join(tmpdir(), 'nabd-asyncapi-'));
const configFile = join(configDir, 'analytics.json');
writeFileSync(configFile, JSON.stringify({ analyticsEnabled: 'false', infoMessageShown: 'true', userID: 'nabd-ci' }));

const run = (extraArgs) =>
  spawnSync('npx', ['asyncapi', 'validate', file, '--fail-severity', 'warn', ...extraArgs], {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', ASYNCAPI_METRICS_CONFIG_PATH: configFile },
  });

let exitCode = 1;
try {
  const quiet = run(['--no-log-diagnostics']);
  exitCode = quiet.status ?? 1;
  if (exitCode === 0) {
    console.log(`OK    ${file} : document AsyncAPI valide (aucune erreur, aucun avertissement).`);
  } else {
    const verbose = run([]);
    process.stderr.write(`${verbose.stdout}${verbose.stderr}`);
    console.error(`ERREUR ${file} : document AsyncAPI invalide.`);
  }
} finally {
  rmSync(configDir, { recursive: true, force: true });
}
process.exit(exitCode);
