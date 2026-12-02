// @vitest-environment node
/**
 * Runs the container entrypoint script that writes /config.js and evaluates its output as JavaScript.
 * Needs a POSIX `sh` (Git Bash on Windows, any Linux/macOS); skipped when none is available.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./40-nabd-config.sh', import.meta.url));
const hasShell = spawnSync('sh', ['-c', 'exit 0']).status === 0;

function generate(env: Record<string, string>): { source: string; config: Record<string, unknown> } {
  const dir = mkdtempSync(join(tmpdir(), 'nabd-config-'));
  try {
    // Paths are passed through the environment as POSIX-style strings where the shell needs them.
    execFileSync('sh', [script.replace(/\\/g, '/')], {
      env: { PATH: process.env.PATH ?? '', NABD_CONFIG_DIR: dir.replace(/\\/g, '/'), ...env },
      stdio: 'pipe',
    });
    const source = readFileSync(join(dir, 'config.js'), 'utf8');
    const sandbox: { window: { __NABD_CONFIG__?: Record<string, unknown> } } = { window: {} };
    vm.runInNewContext(source, sandbox);
    return { source, config: sandbox.window.__NABD_CONFIG__ ?? {} };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!hasShell)('40-nabd-config.sh', () => {
  it('writes the defaults of the local deployment', () => {
    const { config } = generate({});
    expect(config).toEqual({
      gatewayUrl: 'http://localhost:8000',
      oidcAuthority: 'http://localhost:8000/auth/realms/nabd',
      oidcClientId: 'nabd-web',
      grafanaUrl: 'http://localhost:3000',
      temporalUiUrl: 'http://localhost:8233',
      kafkaUiUrl: 'http://localhost:8090',
    });
  });

  it('derives the OIDC authority from the gateway URL and trims the trailing slash', () => {
    const { config } = generate({ NABD_GATEWAY_URL: 'https://nabd.example/' });
    expect(config.gatewayUrl).toBe('https://nabd.example');
    expect(config.oidcAuthority).toBe('https://nabd.example/auth/realms/nabd');
  });

  it('never publishes a credential, whatever the environment says', () => {
    const { source, config } = generate({ NABD_DEMO_MODE: 'true' });
    expect(source).not.toMatch(/nabd-(demo|patient|admin)-2026|password/i);
    expect(Object.keys(config)).not.toContain('demoAccounts');
  });

  it('escapes quotes, backslashes, markup, line breaks and U+2028 / U+2029 so a value cannot break out of its string', () => {
    const LS = String.fromCharCode(0x2028);
    const PS = String.fromCharCode(0x2029);
    const hostile = `a"b\\c</script>\nd\re${LS}f${PS}g`;
    const { source, config } = generate({ NABD_GRAFANA_URL: hostile, NABD_OIDC_CLIENT_ID: '";alert(1);//' });
    expect(config.grafanaUrl).toBe(hostile);
    expect(config.oidcClientId).toBe('";alert(1);//');
    expect(source).not.toContain('</script>');
    expect(source.includes(LS) || source.includes(PS)).toBe(false);
    // One property per line: no raw line break leaked from a value.
    expect(source.trimEnd().split('\n')).toHaveLength(8);
  });
});
