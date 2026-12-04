// Eventos de calendarios suscritos (.ics) para mostrarlos en Hoy y Próximas.
import { addDays, isoDate } from './model';
import type { Calendar } from './model';

export interface CalEvent {
  title: string;
  date: string;
  /** "HH:MM" o null si dura todo el día. */
  time: string | null;
  start: number;
  calendarId: string;
  color: string;
}

// ---------- Caché local ----------

const CACHE_KEY = 'hecho:calendar';
const MAX_AGE = 30 * 60_000;

interface Cache { at: number; key: string; events: CalEvent[] }

let cache: Cache | null = (() => {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'); } catch { return null; }
})();

/** Eventos agrupados por día a partir de la caché (no bloquea). */
export function eventsByDate(): Map<string, CalEvent[]> {
  const m = new Map<string, CalEvent[]>();
  for (const e of cache?.events ?? []) {
    if (!m.has(e.date)) m.set(e.date, []);
    m.get(e.date)!.push(e);
  }
  return m;
}

/** Descarga y expande los calendarios si la caché ha caducado. Devuelve true si cambió algo. */
export async function refreshCalendars(cals: Calendar[], fetchIcs: (url: string) => Promise<string>, force = false): Promise<boolean> {
  const key = cals.map((c) => c.id + c.url + c.color).join('|');
  if (!cals.length) {
    if (cache) { cache = null; localStorage.removeItem(CACHE_KEY); return true; }
    return false;
  }
  if (!force && cache && cache.key === key && Date.now() - cache.at < MAX_AGE) return false;
  const today = isoDate(new Date());
  const events: CalEvent[] = [];
  for (const c of cals) {
    try {
      const { expandIcs } = await import('./ics');
      events.push(...expandIcs(await fetchIcs(c.url), addDays(today, -1), addDays(today, 90), c));
    } catch (e) {
      console.warn('Calendario', c.name, e);
      events.push(...(cache?.events.filter((x) => x.calendarId === c.id) ?? []));
    }
  }
  cache = { at: Date.now(), key, events };
  localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  return true;
}
