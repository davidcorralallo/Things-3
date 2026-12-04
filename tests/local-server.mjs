// Arranca el servidor de Hecho en local (Wrangler + D1 local en una carpeta temporal).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const serverDir = new URL('../server', import.meta.url).pathname;
const wranglerBin = new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url).pathname;

export async function startLocalServer(port = 8799) {
  const persist = mkdtempSync(join(tmpdir(), 'hecho-d1-'));
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
  const wr = (args, opts = {}) => spawn(process.execPath, [wranglerBin, ...args], { cwd: serverDir, env, ...opts });

  await new Promise((ok, fail) => {
    const p = wr(['d1', 'migrations', 'apply', 'hecho', '--local', '--persist-to', persist], { stdio: 'pipe' });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('exit', (c) => (c === 0 ? ok() : fail(new Error(out))));
  });

  const proc = wr(['dev', '--port', String(port), '--persist-to', persist, '--test-scheduled', '--var', 'DEV_ALLOW_HTTP_PUSH:1', '--ip', '127.0.0.1'], { stdio: 'pipe' });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(url + '/api/health')).ok) break; } catch { /* aún no */ }
    if (i > 120) throw new Error('wrangler dev no arrancó\n' + log);
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    url,
    log: () => log,
    stop() {
      proc.kill();
      rmSync(persist, { recursive: true, force: true });
    },
  };
}
