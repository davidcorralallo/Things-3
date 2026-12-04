// Datos locales + registro de cambios pendientes de sincronizar.
// Cada `update` compara el estado con el anterior: lo que cambió recibe `updatedAt` y queda
// marcado para subir; lo que desapareció deja una "lápida" para borrarlo en los demás dispositivos.
import { COLLECTIONS, Data, Kind, emptyData, isData, migrate, newTask, normalize } from './model';

const KEY = 'hecho:data';
const SYNC_KEY = 'hecho:sync';

export interface Change {
  kind: Kind;
  id: string;
  updatedAt: number;
  deleted?: boolean;
  data?: any;
}

interface SyncState {
  cursor: number;
  /** id → tipo de las entidades con cambios sin subir. */
  dirty: Record<string, Kind>;
  /** Entidades borradas pendientes de comunicar. */
  tombstones: Record<string, { kind: Kind; updatedAt: number }>;
}

type Entity = { id: string; updatedAt: number };

function load(): Data {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isData(parsed)) return migrate(parsed);
    }
  } catch {
    /* datos corruptos: se empieza de cero */
  }
  return seed();
}

/** Contenido de bienvenida la primera vez que se abre la app. */
function seed(): Data {
  const d = emptyData();
  d.tasks.push(
    newTask({ title: 'Toca el cuadrado para completar una tarea', order: 1 }),
    newTask({ title: 'Toca el texto de una tarea para abrirla: notas, fechas, recordatorios, repeticiones…', order: 2 }),
    newTask({ title: 'Pulsa + y escribe "Llamar a Ana mañana a las 10 #trabajo"', order: 3 }),
    newTask({ title: 'Mantén pulsada una tarea para arrastrarla; desliza para seleccionarla o darle fecha', order: 4 }),
    newTask({
      title: 'Añade esta app a tu pantalla de inicio',
      notes: 'En Safari: botón Compartir → "Añadir a pantalla de inicio". Después, en Ajustes, activa la sincronización y las notificaciones.',
      order: 5,
    }),
  );
  return d;
}

function loadSync(): SyncState {
  try {
    const s = JSON.parse(localStorage.getItem(SYNC_KEY) ?? '');
    if (s && typeof s.cursor === 'number') return { cursor: s.cursor, dirty: s.dirty ?? {}, tombstones: s.tombstones ?? {} };
  } catch { /* vacío */ }
  return { cursor: 0, dirty: {}, tombstones: {} };
}

/** Recorre todas las entidades sincronizables con su tipo. */
export function* entities(d: Data): Generator<[Kind, Entity]> {
  for (const [kind, key] of COLLECTIONS) for (const e of d[key] as Entity[]) yield [kind, e];
  yield ['settings', d.settings];
}

const fingerprint = (e: Entity) => JSON.stringify({ ...e, updatedAt: 0 });

type Listener = (source: 'local' | 'remote') => void;

class Store {
  data: Data = load();
  sync: SyncState = loadSync();
  private listeners: Listener[] = [];
  private prints = new Map<string, { kind: Kind; print: string }>();
  private lastStamp = 0;

  constructor() {
    normalize(this.data);
    this.snapshot();
  }

  subscribe(fn: Listener) {
    this.listeners.push(fn);
  }

  /** Marca de tiempo estrictamente creciente (dos cambios seguidos nunca empatan). */
  private stamp(): number {
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    return this.lastStamp;
  }

  private snapshot() {
    this.prints.clear();
    for (const [kind, e] of entities(this.data)) this.prints.set(e.id, { kind, print: fingerprint(e) });
  }

  update(fn: (d: Data) => void) {
    fn(this.data);
    normalize(this.data);
    const seen = new Set<string>();
    for (const [kind, e] of entities(this.data)) {
      seen.add(e.id);
      const print = fingerprint(e);
      const prev = this.prints.get(e.id);
      if (!prev || prev.print !== print) {
        e.updatedAt = this.stamp();
        this.sync.dirty[e.id] = kind;
        delete this.sync.tombstones[e.id];
        this.prints.set(e.id, { kind, print });
      }
    }
    for (const [id, { kind }] of this.prints) {
      if (seen.has(id)) continue;
      this.sync.tombstones[id] = { kind, updatedAt: this.stamp() };
      this.sync.dirty[id] = kind;
      this.prints.delete(id);
    }
    this.save();
    this.listeners.forEach((l) => l('local'));
  }

  replace(d: Data) {
    const fresh = migrate(d);
    this.update((cur) => Object.assign(cur, fresh));
  }

  /** Cambios pendientes de subir (como mucho `max`). */
  pending(max = 200): Change[] {
    const out: Change[] = [];
    const index = new Map<string, Entity>();
    for (const [, e] of entities(this.data)) index.set(e.id, e);
    for (const [id, kind] of Object.entries(this.sync.dirty)) {
      if (out.length >= max) break;
      const tomb = this.sync.tombstones[id];
      const e = index.get(id);
      if (tomb) out.push({ kind, id, updatedAt: tomb.updatedAt, deleted: true });
      else if (e) out.push({ kind, id, updatedAt: e.updatedAt, data: JSON.parse(JSON.stringify(e)) });
      else delete this.sync.dirty[id];
    }
    return out;
  }

  /** Tras subir: deja de marcar lo enviado, salvo que haya vuelto a cambiar mientras tanto. */
  acknowledge(sent: Change[], cursor: number) {
    const index = new Map<string, Entity>();
    for (const [, e] of entities(this.data)) index.set(e.id, e);
    for (const c of sent) {
      const tomb = this.sync.tombstones[c.id];
      const now = tomb ? tomb.updatedAt : index.get(c.id)?.updatedAt;
      if (now === c.updatedAt) {
        delete this.sync.dirty[c.id];
        delete this.sync.tombstones[c.id];
      }
    }
    this.sync.cursor = cursor;
    this.saveSync();
  }

  /** Aplica cambios llegados del servidor: gana la versión más reciente. */
  applyRemote(changes: Change[]) {
    if (!changes.length) return;
    let touched = false;
    for (const c of changes) {
      const tomb = this.sync.tombstones[c.id];
      if (tomb && tomb.updatedAt >= c.updatedAt) continue;
      if (c.kind === 'settings') {
        if (!c.deleted && c.data && c.updatedAt > this.data.settings.updatedAt) {
          this.data.settings = { ...this.data.settings, ...c.data };
          touched = true;
        }
        continue;
      }
      const key = COLLECTIONS.find(([k]) => k === c.kind)?.[1];
      if (!key) continue;
      const list = this.data[key] as Entity[];
      const i = list.findIndex((e) => e.id === c.id);
      const local = i >= 0 ? list[i] : null;
      if (local && local.updatedAt > c.updatedAt) continue; // lo local es más nuevo: se subirá
      if (c.deleted) {
        if (i >= 0) { list.splice(i, 1); touched = true; }
      } else if (c.data) {
        const incoming = (key === 'tasks' || key === 'projects' || key === 'areas') ? migrate({ [key]: [c.data] })[key][0] : c.data;
        if (i >= 0) list[i] = incoming; else list.push(incoming);
        touched = true;
      }
      delete this.sync.dirty[c.id];
      delete this.sync.tombstones[c.id];
    }
    if (!touched) return;
    this.snapshot();
    this.save();
    this.listeners.forEach((l) => l('remote'));
  }

  /** Al vincular con un servidor que ya tiene datos, todo lo local se sube como nuevo. */
  markAllDirty() {
    for (const [kind, e] of entities(this.data)) {
      if (!e.updatedAt) e.updatedAt = this.stamp();
      this.sync.dirty[e.id] = kind;
    }
    this.save();
  }

  resetSync() {
    this.sync = { cursor: 0, dirty: {}, tombstones: {} };
    this.saveSync();
  }

  get pendingCount() {
    return Object.keys(this.sync.dirty).length;
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
      this.saveSync();
    } catch (e) {
      alert('No se han podido guardar los cambios: ' + (e as Error).message);
    }
  }

  private saveSync() {
    localStorage.setItem(SYNC_KEY, JSON.stringify(this.sync));
  }
}

export const store = new Store();

// Pide al sistema que no borre los datos si falta espacio.
navigator.storage?.persist?.().catch(() => {});
