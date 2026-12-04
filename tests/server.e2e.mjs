// Prueba de integración del servidor: Wrangler en local (D1 y cron simulados) + un servicio de push falso
// que descifra lo que recibe, como haría el iPhone.  Uso: npm run test:server
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createServer as createVite } from 'vite';

const API = 'http://localhost:8799';
const PUSH_PORT = 4191;
const step = (s) => console.log('✓', s);
const persist = mkdtempSync(join(tmpdir(), 'hecho-d1-'));
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
const wr = (args, opts = {}) => spawn(process.execPath, ['../node_modules/wrangler/bin/wrangler.js', ...args], { cwd: new URL('../server', import.meta.url).pathname, env, ...opts });

// Los helpers de push están en TypeScript: se cargan con Vite.
const vite = await createVite({ server: { middlewareMode: true }, logLevel: 'silent' });
const { makeSubscriber, decryptPush } = await vite.ssrLoadModule('/tests/push-helpers.ts');

// --- Servicio de push falso ---
const inbox = [];
const subscribers = {};
let respond = 201;
const pushServer = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = new Uint8Array(Buffer.concat(chunks));
  if (req.url === '/cal.ics') {
    res.writeHead(200, { 'Content-Type': 'text/calendar' });
    return res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261205T100000Z\r\nSUMMARY:Cine\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
  }
  const name = req.url.slice(1);
  inbox.push({ name, auth: req.headers.authorization, encoding: req.headers['content-encoding'], payload: JSON.parse(await decryptPush(body, subscribers[name])) });
  res.writeHead(respond).end();
});
await new Promise((ok) => pushServer.listen(PUSH_PORT, ok));

// --- Base de datos local + servidor ---
await new Promise((ok, fail) => {
  const p = wr(['d1', 'migrations', 'apply', 'hecho', '--local', '--persist-to', persist], { stdio: 'pipe' });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  p.on('exit', (c) => (c === 0 ? ok() : fail(new Error(out))));
});
const server = wr(['dev', '--port', '8799', '--persist-to', persist, '--test-scheduled', '--var', 'DEV_ALLOW_HTTP_PUSH:1', '--ip', '127.0.0.1'], { stdio: 'pipe' });
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
for (let i = 0; ; i++) {
  try { if ((await fetch(API + '/api/health')).ok) break; } catch {}
  if (i > 120) throw new Error('wrangler dev no arrancó\n' + log);
  await new Promise((r) => setTimeout(r, 500));
}

const call = async (path, { token, method = 'POST', body, headers = {} } = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, data: ct.includes('json') ? await res.json() : await res.text() };
};
const cron = (time) => fetch(`${API}/cdn-cgi/local/scheduled?time=${time}`).then((r) => r.text());
const task = (id, extra = {}) => ({ kind: 'task', id, updatedAt: extra.updatedAt ?? 1000, data: { id, title: id, done: false, trashed: false, notes: '', remindAt: null, ...extra } });

try {
  // Alta y vinculación
  let r = await call('/api/register', { body: { name: 'iPhone' } });
  assert.equal(r.status, 200);
  const t1 = r.data.token;
  r = await call('/api/register', { body: {} });
  assert.equal(r.status, 403, 'solo se puede registrar el primer dispositivo');
  assert.equal((await call('/api/sync', { body: {} })).status, 401);
  assert.equal((await call('/api/sync', { token: 'falso', body: {} })).status, 401);
  step('alta del primer dispositivo; el resto, rechazado');

  r = await call('/api/sync', { token: t1, body: { cursor: 0, tz: 'Europe/Madrid', changes: [task('A', { updatedAt: 1000 }), task('B')] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.changes, [], 'no devuelve mis propios cambios');
  const c1 = r.data.cursor;
  assert.equal(c1, 2);

  r = await call('/api/pair/start', { token: t1 });
  const code = r.data.code;
  assert.match(code, /^\d{6}$/);
  assert.equal((await call('/api/pair/finish', { body: { code: code === '000000' ? '111111' : '000000' } })).status, 403);
  r = await call('/api/pair/finish', { body: { code, name: 'PC' } });
  assert.equal(r.status, 200);
  const t2 = r.data.token;
  assert.equal((await call('/api/pair/finish', { body: { code } })).status, 403, 'el código es de un solo uso');
  step('vinculación con código de 6 cifras (un solo uso)');

  // Sincronización
  r = await call('/api/sync', { token: t2, body: { cursor: 0, changes: [] } });
  assert.deepEqual(r.data.changes.map((c) => c.id).sort(), ['A', 'B']);
  let c2 = r.data.cursor;
  r = await call('/api/sync', { token: t2, body: { cursor: c2, changes: [task('A', { updatedAt: 2000, title: 'A nuevo' })] } });
  c2 = r.data.cursor;
  // El primer dispositivo manda una versión más vieja de A: gana la nueva y se la devuelve.
  r = await call('/api/sync', { token: t1, body: { cursor: c1, changes: [task('A', { updatedAt: 1500, title: 'A viejo' }), { kind: 'task', id: 'B', updatedAt: 3000, deleted: true }] } });
  const a = r.data.changes.find((c) => c.id === 'A');
  assert.equal(a.data.title, 'A nuevo');
  r = await call('/api/sync', { token: t2, body: { cursor: c2, changes: [] } });
  assert.deepEqual(r.data.changes.map((c) => [c.id, c.deleted]), [['B', true]]);
  assert.equal(r.data.changes.some((c) => c.id === 'A'), false, 'la versión vieja no sobrescribió');
  step('sincronización: gana el cambio más reciente y se propagan los borrados');

  // Paginación
  for (let k = 0; k < 3; k++) {
    await call('/api/sync', { token: t1, body: { cursor: 0, changes: Array.from({ length: 200 }, (_, i) => task(`M${k}-${i}`)) } });
  }
  let cur = 0; let seen = 0; let pages = 0;
  for (;;) {
    r = await call('/api/sync', { token: t2, body: { cursor: cur, changes: [] } });
    seen += r.data.changes.length; cur = r.data.cursor; pages++;
    if (!r.data.more) break;
  }
  assert.ok(pages >= 2 && seen >= 602, `paginación (${pages} páginas, ${seen} cambios)`);
  step('paginación de cambios');

  // Push + recordatorios
  for (const n of ['s1', 's2']) subscribers[n] = await makeSubscriber(`http://localhost:${PUSH_PORT}/${n}`);
  for (const n of ['s1', 's2']) {
    const s = subscribers[n].sub;
    r = await call('/api/push', { token: n === 's1' ? t1 : t2, body: { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } } });
    assert.equal(r.status, 200);
  }
  r = await call('/api/push/test', { token: t1 });
  assert.deepEqual(r.data, { sent: 2, failed: 0 });
  assert.equal(inbox.length, 2);
  assert.equal(inbox[0].encoding, 'aes128gcm');
  assert.match(inbox[0].auth, /^vapid t=/);
  assert.equal(inbox[0].payload.body, 'Las notificaciones funcionan ✓');
  inbox.length = 0;
  step('notificación de prueba cifrada y firmada llega a los dos dispositivos');

  const now = Date.now();
  await call('/api/sync', { token: t1, body: { cursor: 0, changes: [
    task('R1', { updatedAt: 9000, title: 'Llamar al médico', notes: 'Pedir cita\nmás', remindAt: now - 60_000 }),
    task('R2', { updatedAt: 9000, title: 'Futuro', remindAt: now + 3600_000 }),
    task('R3', { updatedAt: 9000, title: 'Hecha', done: true, remindAt: now - 60_000 }),
    task('R4', { updatedAt: 9000, title: 'Muy antigua', remindAt: now - 5 * 3600_000 }),
  ] } });
  await cron(now);
  assert.deepEqual(inbox.map((m) => m.payload.title).sort(), ['Llamar al médico', 'Llamar al médico']);
  assert.equal(inbox[0].payload.body, 'Pedir cita');
  assert.equal(inbox[0].payload.taskId, 'R1');
  inbox.length = 0;
  await cron(now + 30_000);
  assert.equal(inbox.length, 0, 'no repite el aviso');
  await cron(now + 3600_000 + 1000);
  assert.deepEqual(inbox.map((m) => m.payload.title), ['Futuro', 'Futuro']);
  inbox.length = 0;
  step('recordatorios: llegan a su hora, una sola vez, y no los de tareas hechas o muy atrasadas');

  // Reprogramar un aviso ya enviado lo vuelve a activar; completarlo lo cancela.
  await call('/api/sync', { token: t1, body: { cursor: 0, changes: [task('R1', { updatedAt: 9500, title: 'Llamar al médico', remindAt: now + 7200_000 })] } });
  await call('/api/sync', { token: t1, body: { cursor: 0, changes: [task('R2', { updatedAt: 9500, title: 'Futuro', remindAt: now + 7200_000, done: true })] } });
  await cron(now + 7200_000 + 1000);
  assert.deepEqual(inbox.map((m) => m.payload.title), ['Llamar al médico', 'Llamar al médico']);
  inbox.length = 0;
  step('reprogramar reactiva el aviso; completar lo cancela');

  // Suscripción caducada
  respond = 410;
  await call('/api/push/test', { token: t1 });
  respond = 201;
  inbox.length = 0;
  r = await call('/api/push/test', { token: t1 });
  assert.deepEqual(r.data, { sent: 0, failed: 0 }, 'las suscripciones caducadas se borran');
  step('suscripciones caducadas (410) se eliminan');

  // Atajos / Siri
  r = await call('/api/tasks', { token: t1, body: { text: 'Llamar a Ana mañana a las 10 #trabajo' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.title, 'Llamar a Ana');
  r = await call('/api/tasks', { token: t1, body: 'Comprar leche\nla semidesnatada', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(r.data.when, 'Entrada');
  r = await call('/api/sync', { token: t2, body: { cursor: cur, changes: [] } });
  const ana = r.data.changes.find((c) => c.data?.title === 'Llamar a Ana').data;
  const madrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(Date.now() + 86400_000));
  assert.equal(ana.start, madrid);
  assert.deepEqual(ana.tags, ['trabajo']);
  const h = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }).format(new Date(ana.remindAt));
  assert.equal(h, '10:00', 'el aviso es a las 10:00 hora de Madrid');
  const leche = r.data.changes.find((c) => c.data?.title === 'Comprar leche').data;
  assert.equal(leche.notes, 'la semidesnatada');
  step('añadir tareas desde Atajos/Siri con lenguaje natural y zona horaria');

  // Calendario
  r = await call(`/api/ics?url=${encodeURIComponent(`http://localhost:${PUSH_PORT}/cal.ics`)}`, { token: t1, method: 'GET' });
  assert.equal(r.status, 200);
  assert.match(r.data, /SUMMARY:Cine/);
  assert.equal((await call('/api/ics?url=ftp://x', { token: t1, method: 'GET' })).status, 400);
  step('lectura de calendarios .ics');

  // CORS
  let res = await fetch(API + '/api/sync', { method: 'OPTIONS', headers: { Origin: 'https://davidcorralallo.github.io' } });
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://davidcorralallo.github.io');
  res = await fetch(API + '/api/sync', { method: 'OPTIONS', headers: { Origin: 'https://malicioso.example' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  step('CORS solo para la app');

  // Dispositivos
  r = await call('/api/devices', { token: t1, method: 'GET' });
  assert.equal(r.data.devices.length, 2);
  const pc = r.data.devices.find((d) => d.name === 'PC');
  await call(`/api/devices/${pc.id}`, { token: t1, method: 'DELETE' });
  assert.equal((await call('/api/sync', { token: t2, body: {} })).status, 401, 'el dispositivo desvinculado pierde el acceso');
  step('desvincular un dispositivo le quita el acceso');

  console.log('\nTodas las pruebas del servidor han pasado.');
} catch (e) {
  console.error(log.split('\n').filter((l) => /error|Error/.test(l)).slice(-20).join('\n'));
  throw e;
} finally {
  server.kill();
  pushServer.close();
  await vite.close();
  rmSync(persist, { recursive: true, force: true });
}
