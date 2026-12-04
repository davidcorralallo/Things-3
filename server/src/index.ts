// Servidor de Hecho: sincronización entre dispositivos, recordatorios por push,
// entrada de tareas desde Atajos/Siri y lectura de calendarios. Un único usuario.
import { newTask, parseQuick, isoDate } from '../../src/model';
import type { Task } from '../../src/model';
import { b64u, sendPush } from './webpush';
import type { Vapid } from './webpush';

export interface Env {
  DB: D1Database;
  VAPID_PUBLIC: string;
  VAPID_PRIVATE: string;
  VAPID_SUBJECT: string;
  ALLOWED_ORIGINS: string;
  /** Solo en pruebas locales: acepta servicios de push por http. */
  DEV_ALLOW_HTTP_PUSH?: string;
}

interface Auth { userId: string; deviceId: string }

interface Change {
  kind: string;
  id: string;
  updatedAt: number;
  deleted?: boolean;
  data?: Record<string, unknown> | null;
}

const MAX_CHANGES = 200;
const PULL_LIMIT = 500;
const REMINDER_WINDOW = 30 * 60 * 1000; // no se envían avisos con más de 30 min de retraso

// ---------- Utilidades ----------

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function sha256(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const randomToken = (bytes = 32) => b64u.encode(crypto.getRandomValues(new Uint8Array(bytes)));
const randomId = () => randomToken(12);

function cors(req: Request, env: Env, res: Response): Response {
  const origin = req.headers.get('Origin');
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
  if (origin && allowed.includes(origin)) {
    res.headers.set('Access-Control-Allow-Origin', origin);
    res.headers.set('Vary', 'Origin');
    res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.headers.set('Access-Control-Max-Age', '86400');
  }
  return res;
}

async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > 2_000_000) throw new HttpError(413, 'Petición demasiado grande');
  if (!text) return {} as T;
  try { return JSON.parse(text) as T; } catch { throw new HttpError(400, 'JSON no válido'); }
}

async function auth(req: Request, env: Env): Promise<Auth> {
  const m = (req.headers.get('Authorization') ?? '').match(/^Bearer\s+(\S+)$/i);
  if (!m) throw new HttpError(401, 'Falta el token');
  const row = await env.DB.prepare('SELECT id, user_id, last_seen FROM devices WHERE token_hash = ?')
    .bind(await sha256(m[1])).first<{ id: string; user_id: string; last_seen: number }>();
  if (!row) throw new HttpError(401, 'Token no válido');
  const now = Date.now();
  if (now - row.last_seen > 3600_000) {
    await env.DB.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, row.id).run();
  }
  return { userId: row.user_id, deviceId: row.id };
}

/** Fecha de hoy (yyyy-mm-dd) en una zona horaria. */
export function todayIn(tz: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return isoDate(now);
  }
}

/** Instante (ms UTC) de una hora local "date time" en una zona horaria. */
export function zonedMoment(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const offset = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(new Date(t)).map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  let t = wall - offset(wall);
  t = wall - offset(t); // segunda pasada por si cruza un cambio de hora
  return t;
}

// ---------- Recordatorios ----------

function reminderStatements(env: Env, userId: string, id: string, task: Partial<Task> | null) {
  if (task && !task.done && !task.trashed && typeof task.remindAt === 'number') {
    const body = (task.notes ?? '').split('\n')[0].slice(0, 120);
    return env.DB.prepare(
      `INSERT INTO reminders (user_id, task_id, at, title, body, sent) VALUES (?, ?, ?, ?, ?, 0)
       ON CONFLICT (user_id, task_id) DO UPDATE SET
         sent = CASE WHEN reminders.at = excluded.at THEN reminders.sent ELSE 0 END,
         at = excluded.at, title = excluded.title, body = excluded.body`,
    ).bind(userId, id, task.remindAt, task.title || 'Tarea', body);
  }
  return env.DB.prepare('DELETE FROM reminders WHERE user_id = ? AND task_id = ?').bind(userId, id);
}

/** Recalcula los recordatorios de las tareas indicadas a partir de su versión guardada. */
async function syncReminders(env: Env, userId: string, taskIds: string[]) {
  for (let i = 0; i < taskIds.length; i += 50) {
    const ids = taskIds.slice(i, i + 50);
    const rows = await env.DB.prepare(
      `SELECT id, data, deleted FROM entities WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
    ).bind(userId, ...ids).all<{ id: string; data: string | null; deleted: number }>();
    const stmts = rows.results.map((r) => reminderStatements(env, userId, r.id, r.deleted || !r.data ? null : JSON.parse(r.data)));
    if (stmts.length) await env.DB.batch(stmts);
  }
}

function vapid(env: Env): Vapid {
  return { publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE, subject: env.VAPID_SUBJECT };
}

async function pushToUser(env: Env, userId: string, payload: unknown): Promise<{ sent: number; failed: number }> {
  const subs = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?')
    .bind(userId).all<{ endpoint: string; p256dh: string; auth: string }>();
  let sent = 0;
  let failed = 0;
  for (const s of subs.results) {
    try {
      const status = await sendPush(s, payload, vapid(env));
      if (status === 404 || status === 410) {
        await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run();
        failed++;
      } else if (status >= 200 && status < 300) sent++;
      else { failed++; console.log('push', status, new URL(s.endpoint).host); }
    } catch (e) {
      failed++;
      console.log('push error', (e as Error).message);
    }
  }
  return { sent, failed };
}

export async function sendDueReminders(env: Env, now = Date.now()) {
  const due = await env.DB.prepare(
    'SELECT user_id, task_id, title, body, at FROM reminders WHERE sent = 0 AND at <= ? AND at > ? ORDER BY at LIMIT 25',
  ).bind(now, now - REMINDER_WINDOW).all<{ user_id: string; task_id: string; title: string; body: string; at: number }>();
  for (const r of due.results) {
    // Se marca antes de enviar para no repetir el aviso si la ejecución se corta.
    await env.DB.prepare('UPDATE reminders SET sent = 1 WHERE user_id = ? AND task_id = ? AND at = ?').bind(r.user_id, r.task_id, r.at).run();
    await pushToUser(env, r.user_id, { title: r.title, body: r.body || 'Recordatorio', taskId: r.task_id, tag: r.task_id });
  }
  await env.DB.prepare('DELETE FROM pair_codes WHERE expires_at < ?').bind(now).run();
  return due.results.length;
}

// ---------- Sincronización ----------

async function sync(env: Env, a: Auth, req: { cursor?: number; changes?: Change[]; tz?: string }) {
  const cursor = Number(req.cursor) || 0;
  const changes = (req.changes ?? []).slice(0, MAX_CHANGES);
  for (const c of changes) {
    if (typeof c.id !== 'string' || typeof c.kind !== 'string' || typeof c.updatedAt !== 'number') {
      throw new HttpError(400, 'Cambio mal formado');
    }
  }
  const n = changes.length;
  const tz = typeof req.tz === 'string' && req.tz.length < 64 ? req.tz : null;

  // Todo en una transacción: primero se leen los cambios ajenos, luego se escriben los propios.
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('SELECT kind, id, data, updated_at, deleted, seq FROM entities WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .bind(a.userId, cursor, PULL_LIMIT),
    env.DB.prepare('UPDATE users SET seq = seq + ?, tz = COALESCE(?, tz) WHERE id = ? RETURNING seq').bind(n, tz, a.userId),
    ...changes.map((c, i) =>
      env.DB.prepare(
        `INSERT INTO entities (user_id, id, kind, data, updated_at, deleted, seq)
         VALUES (?, ?, ?, ?, ?, ?, (SELECT seq FROM users WHERE id = ?) - ? + ?)
         ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, data = excluded.data,
           updated_at = excluded.updated_at, deleted = excluded.deleted, seq = excluded.seq
         WHERE excluded.updated_at >= entities.updated_at`,
      ).bind(a.userId, c.id, c.kind, c.deleted ? null : JSON.stringify(c.data ?? {}), c.updatedAt, c.deleted ? 1 : 0, a.userId, n, i + 1),
    ),
  ];
  const results = await env.DB.batch(stmts);
  const pulled = results[0].results as { kind: string; id: string; data: string | null; updated_at: number; deleted: number; seq: number }[];
  const newSeq = (results[1].results[0] as { seq: number }).seq;
  const more = pulled.length === PULL_LIMIT;

  const taskIds = changes.filter((c) => c.kind === 'task').map((c) => c.id);
  if (taskIds.length) await syncReminders(env, a.userId, taskIds);

  return {
    cursor: more ? pulled[pulled.length - 1].seq : newSeq,
    more,
    changes: pulled.map((r) => ({
      kind: r.kind, id: r.id, updatedAt: r.updated_at, deleted: !!r.deleted, data: r.data ? JSON.parse(r.data) : null,
    })),
  };
}

/** Guarda una entidad creada en el servidor (p. ej. desde Atajos) como un cambio más. */
async function putEntity(env: Env, userId: string, kind: string, id: string, data: object, updatedAt: number) {
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET seq = seq + 1 WHERE id = ?').bind(userId),
    env.DB.prepare(
      `INSERT INTO entities (user_id, id, kind, data, updated_at, deleted, seq)
       VALUES (?, ?, ?, ?, ?, 0, (SELECT seq FROM users WHERE id = ?))
       ON CONFLICT (user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted = 0, seq = excluded.seq`,
    ).bind(userId, id, kind, JSON.stringify(data), updatedAt, userId),
  ]);
}

// ---------- Rutas ----------

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;

  if (path === '/' || path === '/api/health') return json({ ok: true, app: 'hecho' });
  if (path === '/api/vapid' && m === 'GET') return json({ publicKey: env.VAPID_PUBLIC });

  // Alta: solo el primer dispositivo. El resto se vincula con un código.
  if (path === '/api/register' && m === 'POST') {
    const { name } = await body<{ name?: string }>(req);
    const existing = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
    if (existing && existing.n > 0) throw new HttpError(403, 'Este servidor ya tiene dueño. Vincula el dispositivo con un código.');
    const userId = randomId();
    const deviceId = randomId();
    const token = randomToken();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, created_at) VALUES (?, ?)').bind(userId, now),
      env.DB.prepare('INSERT INTO devices (id, token_hash, user_id, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(deviceId, await sha256(token), userId, String(name ?? '').slice(0, 60), now, now),
    ]);
    return json({ token, deviceId });
  }

  if (path === '/api/pair/finish' && m === 'POST') {
    const { code, name } = await body<{ code?: string; name?: string }>(req);
    const clean = String(code ?? '').replace(/\D/g, '');
    const row = clean.length === 6
      ? await env.DB.prepare('SELECT user_id FROM pair_codes WHERE code_hash = ? AND expires_at > ?').bind(await sha256(clean), Date.now()).first<{ user_id: string }>()
      : null;
    if (!row) {
      // Tras 5 intentos fallidos se anulan todos los códigos pendientes.
      await env.DB.batch([
        env.DB.prepare('UPDATE pair_codes SET attempts = attempts + 1'),
        env.DB.prepare('DELETE FROM pair_codes WHERE attempts >= 5'),
      ]);
      throw new HttpError(403, 'Código incorrecto o caducado');
    }
    const deviceId = randomId();
    const token = randomToken();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pair_codes WHERE code_hash = ?').bind(await sha256(clean)),
      env.DB.prepare('INSERT INTO devices (id, token_hash, user_id, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(deviceId, await sha256(token), row.user_id, String(name ?? '').slice(0, 60), now, now),
    ]);
    return json({ token, deviceId });
  }

  // A partir de aquí, todo requiere token.
  const a = await auth(req, env);

  if (path === '/api/sync' && m === 'POST') return json(await sync(env, a, await body(req)));

  if (path === '/api/pair/start' && m === 'POST') {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
    await env.DB.prepare('INSERT INTO pair_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(code), a.userId, Date.now() + 10 * 60_000).run();
    return json({ code, expiresIn: 600 });
  }

  if (path === '/api/devices' && m === 'GET') {
    const rows = await env.DB.prepare('SELECT id, name, created_at, last_seen FROM devices WHERE user_id = ? ORDER BY created_at').bind(a.userId).all();
    return json({ devices: rows.results, current: a.deviceId });
  }
  const dev = path.match(/^\/api\/devices\/([\w-]+)$/);
  if (dev && m === 'DELETE') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM devices WHERE id = ? AND user_id = ?').bind(dev[1], a.userId),
      env.DB.prepare('DELETE FROM push_subs WHERE device_id = ? AND user_id = ?').bind(dev[1], a.userId),
    ]);
    return json({ ok: true });
  }

  if (path === '/api/push' && m === 'POST') {
    const s = await body<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>(req);
    const okScheme = s.endpoint?.startsWith('https://') || (env.DEV_ALLOW_HTTP_PUSH === '1' && s.endpoint?.startsWith('http://localhost'));
    if (!okScheme || !s.keys?.p256dh || !s.keys?.auth) throw new HttpError(400, 'Suscripción no válida');
    await env.DB.prepare(
      `INSERT INTO push_subs (endpoint, user_id, device_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, device_id = excluded.device_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).bind(s.endpoint, a.userId, a.deviceId, s.keys.p256dh, s.keys.auth, Date.now()).run();
    return json({ ok: true });
  }
  if (path === '/api/push' && m === 'DELETE') {
    const s = await body<{ endpoint?: string }>(req);
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(s.endpoint ?? '', a.userId).run();
    return json({ ok: true });
  }
  if (path === '/api/push/test' && m === 'POST') {
    return json(await pushToUser(env, a.userId, { title: 'Hecho', body: 'Las notificaciones funcionan ✓', tag: 'test' }));
  }

  // Añadir tarea desde Atajos / Siri / hoja de compartir.
  if (path === '/api/tasks' && m === 'POST') {
    const ct = req.headers.get('Content-Type') ?? '';
    const input = ct.includes('json') ? await body<{ text?: string; notes?: string; url?: string }>(req) : { text: await req.text() };
    let text = String(input.text ?? '').trim();
    let notes = String(input.notes ?? '');
    if (input.url) notes = [notes, input.url].filter(Boolean).join('\n');
    // Un texto de varias líneas: la primera es el título y el resto, notas.
    if (text.includes('\n')) {
      const [first, ...rest] = text.split('\n');
      text = first.trim();
      notes = [rest.join('\n').trim(), notes].filter(Boolean).join('\n');
    }
    if (!text) throw new HttpError(400, 'Falta el texto de la tarea');
    const user = await env.DB.prepare('SELECT tz FROM users WHERE id = ?').bind(a.userId).first<{ tz: string }>();
    const tz = user?.tz ?? 'Europe/Madrid';
    const p = parseQuick(text.slice(0, 500), todayIn(tz));
    const now = Date.now();
    const t = newTask({
      title: p.title, notes: notes.slice(0, 10_000), start: p.start, evening: p.evening, someday: p.someday,
      tags: p.tags, repeat: p.repeat, reminderTime: p.reminderTime, order: now, updatedAt: now,
    });
    t.remindAt = !t.someday && t.start && t.reminderTime ? zonedMoment(t.start, t.reminderTime, tz) : null;
    await putEntity(env, a.userId, 'task', t.id, t, now);
    await syncReminders(env, a.userId, [t.id]);
    const when = t.someday ? 'Algún día' : t.start ? (t.start === todayIn(tz) ? 'Hoy' : t.start) : 'Entrada';
    return json({ ok: true, id: t.id, title: t.title, when, message: `Añadida a ${when}: ${t.title}` });
  }

  // Calendarios: el servidor descarga el .ics (el navegador no puede por CORS).
  if (path === '/api/ics' && m === 'GET') {
    let target = url.searchParams.get('url') ?? '';
    target = target.replace(/^webcals?:\/\//i, 'https://');
    if (!/^https?:\/\//i.test(target)) throw new HttpError(400, 'Dirección de calendario no válida');
    const cache = (caches as unknown as { default: Cache }).default;
    const key = new Request('https://cache.hecho/ics?u=' + encodeURIComponent(target));
    const hit = await cache.match(key);
    if (hit) return new Response(hit.body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'X-Cache': 'hit' } });
    const res = await fetch(target, { headers: { 'User-Agent': 'Hecho-Calendar/1.0' }, redirect: 'follow' });
    if (!res.ok) throw new HttpError(502, `El calendario respondió ${res.status}`);
    const text = await res.text();
    if (text.length > 8_000_000) throw new HttpError(413, 'Calendario demasiado grande');
    if (!text.includes('BEGIN:VCALENDAR')) throw new HttpError(422, 'La dirección no es un calendario .ics');
    const out = new Response(text, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'max-age=900' } });
    await cache.put(key, out.clone());
    return out;
  }

  throw new HttpError(404, 'No encontrado');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return cors(req, env, new Response(null, { status: 204 }));
    try {
      return cors(req, env, await route(req, env));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.log('error', (e as Error).stack);
      return cors(req, env, json({ error: status === 500 ? 'Error interno' : (e as Error).message }, status));
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendDueReminders(env, event.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
