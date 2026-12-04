// Conexión con el servidor de Hecho: vinculación, sincronización, notificaciones y calendarios.
import { store } from './store';

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://hecho-api.davidcorralallo.workers.dev';

const AUTH_KEY = 'hecho:auth';

interface AuthInfo { token: string; deviceId: string }

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error';

let auth: AuthInfo | null = (() => {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) ?? 'null'); } catch { return null; }
})();

export const state = {
  status: (auth ? 'idle' : 'off') as SyncStatus,
  lastSync: Number(localStorage.getItem('hecho:lastSync')) || 0,
  error: '',
};

const listeners: (() => void)[] = [];
export const onStatus = (fn: () => void) => listeners.push(fn);
const setStatus = (s: SyncStatus, error = '') => {
  state.status = s;
  state.error = error;
  listeners.forEach((l) => l());
};

export const isLinked = () => !!auth;
export const deviceId = () => auth?.deviceId ?? null;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<T> {
  const res = await fetch(API_URL + path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth.token}` } : {}),
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && auth) {
    // El dispositivo fue desvinculado desde otro: se vuelve a modo local.
    unlinkLocal();
    throw new ApiError(401, 'Este dispositivo ya no está vinculado.');
  }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try { msg = (await res.json()).error ?? msg; } catch { /* sin cuerpo */ }
    throw new ApiError(res.status, msg);
  }
  return (opts.raw ? res.text() : res.json()) as Promise<T>;
}

const deviceName = () => {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'PC Windows';
  return 'Navegador';
};

function saveAuth(a: AuthInfo) {
  auth = a;
  localStorage.setItem(AUTH_KEY, JSON.stringify(a));
}

function unlinkLocal() {
  auth = null;
  localStorage.removeItem(AUTH_KEY);
  store.resetSync();
  setStatus('off');
}

/** Primer dispositivo: crea la cuenta en el servidor y sube todo. */
export async function register() {
  const r = await api<AuthInfo>('/api/register', { body: { name: deviceName() } });
  saveAuth(r);
  store.resetSync();
  store.markAllDirty();
  await syncNow();
}

/**
 * Otro dispositivo: se vincula con el código y descarga los datos del servidor.
 * `keepLocal`: si además se suben las tareas que ya había en este dispositivo.
 */
export async function pair(code: string, keepLocal: boolean) {
  const r = await api<AuthInfo>('/api/pair/finish', { body: { code, name: deviceName() } });
  saveAuth(r);
  if (!keepLocal) store.replace({ version: 2, tasks: [], projects: [], areas: [], headings: [], tags: [], settings: { id: 'settings', updatedAt: 0, calendars: [] } });
  store.resetSync();
  if (keepLocal) store.markAllDirty();
  await syncNow();
}

export async function startPairing(): Promise<string> {
  return (await api<{ code: string }>('/api/pair/start', { body: {} })).code;
}

export async function unlink() {
  if (auth) {
    try { await api(`/api/devices/${auth.deviceId}`, { method: 'DELETE' }); } catch { /* ya desvinculado */ }
  }
  await unsubscribePush().catch(() => {});
  unlinkLocal();
}

// ---------- Sincronización ----------

let running: Promise<void> | null = null;
let again = false;

export function syncNow(): Promise<void> {
  if (!auth) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    setStatus('syncing');
    try {
      do {
        again = false;
        for (let round = 0; round < 50; round++) {
          const changes = store.pending(200);
          const res = await api<{ cursor: number; more: boolean; changes: any[] }>('/api/sync', {
            body: { cursor: store.sync.cursor, changes, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
          });
          store.acknowledge(changes, res.cursor);
          store.applyRemote(res.changes);
          if (!res.more && store.pendingCount === 0) break;
        }
      } while (again);
      state.lastSync = Date.now();
      localStorage.setItem('hecho:lastSync', String(state.lastSync));
      setStatus('idle');
    } catch (e) {
      if (!auth) return;
      setStatus(navigator.onLine === false || e instanceof TypeError ? 'offline' : 'error', (e as Error).message);
    } finally {
      running = null;
    }
  })();
  return running;
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** Sincroniza poco después de un cambio local (agrupa varios cambios seguidos). */
export function scheduleSync(delay = 1200) {
  if (!auth) return;
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export function startAutoSync() {
  store.subscribe((source) => { if (source === 'local') scheduleSync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
  window.addEventListener('online', () => void syncNow());
  setInterval(() => { if (document.visibilityState === 'visible') void syncNow(); }, 60_000);
  void syncNow();
}

// ---------- Notificaciones ----------

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** En iPhone solo funcionan con la app instalada en la pantalla de inicio. */
export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

const b64ToBytes = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export async function pushEnabled(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

/** Debe llamarse desde un toque del usuario (iOS lo exige para pedir permiso). */
export async function enablePush() {
  if (!pushSupported()) throw new Error(isStandalone() ? 'Este navegador no admite notificaciones.' : 'Primero añade la app a la pantalla de inicio y ábrela desde allí.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Has denegado el permiso. Puedes darlo en Ajustes del iPhone → Notificaciones → Hecho.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>('/api/vapid');
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // Si la clave del servidor cambió, hay que suscribirse de nuevo.
    const cur = sub.options.applicationServerKey;
    const same = cur && btoa(String.fromCharCode(...new Uint8Array(cur))) === btoa(String.fromCharCode(...b64ToBytes(publicKey)));
    if (!same) { await sub.unsubscribe(); sub = null; }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api('/api/push', { body: sub.toJSON() });
}

export async function unsubscribePush() {
  const reg = await navigator.serviceWorker?.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (auth) await api('/api/push', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

export const testPush = () => api<{ sent: number; failed: number }>('/api/push/test', { body: {} });

export const listDevices = () =>
  api<{ devices: { id: string; name: string; created_at: number; last_seen: number }[]; current: string }>('/api/devices');

export const revokeDevice = (id: string) => api(`/api/devices/${id}`, { method: 'DELETE' });

/** Crea una clave aparte para Atajos/Siri (se puede revocar como un dispositivo más). */
export async function createShortcutKey(): Promise<string> {
  const code = await startPairing();
  const res = await fetch(API_URL + '/api/pair/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name: 'Atajos / Siri' }),
  });
  if (!res.ok) throw new Error('No se pudo crear la clave');
  return (await res.json()).token;
}

export const fetchIcs = (url: string) => api<string>('/api/ics?url=' + encodeURIComponent(url), { raw: true });
