// Modelo de datos y reglas de las vistas. Sin DOM: todo es testeable y lo comparte el servidor.

export interface ChecklistItem {
  id: string;
  title: string;
  done: boolean;
}

/** Repetición. `schedule`: en fechas fijas; `after`: X tiempo después de completarla. */
export interface Repeat {
  freq: 'day' | 'week' | 'month' | 'year';
  interval: number;
  /** Solo semanal: días de la semana (0=domingo). */
  weekdays?: number[];
  mode: 'schedule' | 'after';
}

interface Entity {
  id: string;
  /** Marca de tiempo (ms) del último cambio: decide qué versión gana al sincronizar. */
  updatedAt: number;
}

export interface Task extends Entity {
  title: string;
  notes: string;
  /** Fecha (yyyy-mm-dd) a partir de la cual la tarea aparece en Hoy. */
  start: string | null;
  /** Dentro de Hoy, en la sección "Esta noche". */
  evening: boolean;
  someday: boolean;
  deadline: string | null;
  projectId: string | null;
  headingId: string | null;
  areaId: string | null;
  tags: string[];
  checklist: ChecklistItem[];
  done: boolean;
  doneAt: string | null;
  trashed: boolean;
  createdAt: string;
  order: number;
  /** Orden propio dentro de Hoy (null = usa `order`). */
  todayOrder: number | null;
  repeat: Repeat | null;
  /** Hora del recordatorio "HH:MM" el día de `start`. */
  reminderTime: string | null;
  /** Momento exacto del aviso (ms). Lo calcula `normalize` en la zona horaria del dispositivo. */
  remindAt: number | null;
}

export interface Project extends Entity {
  title: string;
  notes: string;
  areaId: string | null;
  start: string | null;
  someday: boolean;
  deadline: string | null;
  tags: string[];
  done: boolean;
  doneAt: string | null;
  trashed: boolean;
  order: number;
}

export interface Area extends Entity {
  title: string;
  order: number;
}

/** Sección dentro de un proyecto. */
export interface Heading extends Entity {
  projectId: string;
  title: string;
  order: number;
}

/** Metadatos de una etiqueta (las tareas guardan el nombre). */
export interface TagMeta extends Entity {
  name: string;
  parent: string | null;
}

export interface Calendar {
  id: string;
  name: string;
  url: string;
  color: string;
}

export interface Settings extends Entity {
  calendars: Calendar[];
}

export interface Data {
  version: 2;
  tasks: Task[];
  projects: Project[];
  areas: Area[];
  headings: Heading[];
  tags: TagMeta[];
  settings: Settings;
}

export type Kind = 'task' | 'project' | 'area' | 'heading' | 'tag' | 'settings';
export const COLLECTIONS = [
  ['task', 'tasks'],
  ['project', 'projects'],
  ['area', 'areas'],
  ['heading', 'headings'],
  ['tag', 'tags'],
] as const;

export const emptySettings = (): Settings => ({ id: 'settings', updatedAt: 0, calendars: [] });

export const emptyData = (): Data => ({
  version: 2, tasks: [], projects: [], areas: [], headings: [], tags: [], settings: emptySettings(),
});

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export function newTask(partial: Partial<Task> = {}): Task {
  return {
    id: uid(), updatedAt: 0, title: '', notes: '', start: null, evening: false, someday: false,
    deadline: null, projectId: null, headingId: null, areaId: null, tags: [], checklist: [],
    done: false, doneAt: null, trashed: false, createdAt: new Date().toISOString(), order: Date.now(),
    todayOrder: null, repeat: null, reminderTime: null, remindAt: null,
    ...partial,
  };
}

export function newProject(partial: Partial<Project> = {}): Project {
  return {
    id: uid(), updatedAt: 0, title: '', notes: '', areaId: null, start: null, someday: false,
    deadline: null, tags: [], done: false, doneAt: null, trashed: false, order: Date.now(),
    ...partial,
  };
}

// ---------- Fechas ----------

export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}

/** Suma meses conservando el día (o el último día si el mes es más corto). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return isoDate(new Date(y, m - 1 + n, Math.min(d, last)));
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Etiqueta corta y humana para una fecha relativa a hoy. */
export function formatDate(iso: string, today: string): string {
  if (iso === today) return 'Hoy';
  if (iso === addDays(today, 1)) return 'Mañana';
  if (iso === addDays(today, -1)) return 'Ayer';
  const d = parseIso(iso);
  const diff = daysBetween(today, iso);
  if (diff > 1 && diff < 7) return cap(WEEKDAYS[d.getDay()]);
  const sameYear = d.getFullYear() === parseIso(today).getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / 86400000);
}

/** Momento local (ms) de una fecha + hora "HH:MM". */
export function localMoment(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
}

/** Próximo día de la semana (0=domingo), nunca hoy mismo. */
export function nextWeekday(today: string, weekday: number): string {
  const cur = parseIso(today).getDay();
  let diff = (weekday - cur + 7) % 7;
  if (diff === 0) diff = 7;
  return addDays(today, diff);
}

// ---------- Repeticiones ----------

const UNIT: Record<Repeat['freq'], [string, string]> = {
  day: ['día', 'días'], week: ['semana', 'semanas'], month: ['mes', 'meses'], year: ['año', 'años'],
};

export function describeRepeat(r: Repeat): string {
  const every = r.interval === 1 ? `Cada ${UNIT[r.freq][0]}` : `Cada ${r.interval} ${UNIT[r.freq][1]}`;
  if (r.freq === 'week' && r.weekdays?.length) {
    const days = [...r.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAYS[d]);
    const list = days.length > 1 ? days.slice(0, -1).join(', ') + ' y ' + days[days.length - 1] : days[0];
    const base = r.interval === 1 ? `Cada ${list}` : `${every}: ${list}`;
    return r.mode === 'after' ? `${base} (tras completar)` : base;
  }
  return r.mode === 'after' ? `${every} tras completar` : every;
}

function step(r: Repeat, from: string): string {
  const n = Math.max(1, r.interval);
  switch (r.freq) {
    case 'day': return addDays(from, n);
    case 'week': return addDays(from, 7 * n);
    case 'month': return addMonths(from, n);
    case 'year': return addMonths(from, 12 * n);
  }
}

/**
 * Próxima fecha de una tarea que se repite.
 * - `after`: X tiempo desde el día en que se completó.
 * - `schedule`: siguiente fecha del calendario fijo (anclado en `anchor`) posterior a hoy y al ancla.
 */
export function nextOccurrence(r: Repeat, anchor: string, today: string): string {
  if (r.mode === 'after') return step(r, today);
  const after = anchor > today ? anchor : today;
  if (r.freq === 'week' && r.weekdays?.length) {
    const anchorWeek = mondayOf(anchor);
    for (let i = 1; i < 7 * 53 * Math.max(1, r.interval); i++) {
      const d = addDays(after, i);
      const weeks = Math.round(daysBetween(anchorWeek, mondayOf(d)) / 7);
      if (weeks % Math.max(1, r.interval) === 0 && r.weekdays.includes(parseIso(d).getDay())) return d;
    }
  }
  if (r.freq === 'month' || r.freq === 'year') {
    // Se recalcula desde el ancla para no perder el día 31 tras pasar por un mes corto.
    const months = r.freq === 'month' ? Math.max(1, r.interval) : 12 * Math.max(1, r.interval);
    for (let k = 1; k < 1000; k++) {
      const d = addMonths(anchor, months * k);
      if (d > after) return d;
    }
  }
  let d = anchor;
  for (let i = 0; i < 100000 && d <= after; i++) d = step(r, d);
  return d;
}

function mondayOf(iso: string): string {
  return addDays(iso, -((parseIso(iso).getDay() + 6) % 7));
}

/** Crea la siguiente tarea de una serie que se repite (la completada sale de la serie). */
export function spawnNext(t: Task, today: string): Task | null {
  if (!t.repeat) return null;
  const anchor = t.start ?? today;
  const start = nextOccurrence(t.repeat, anchor, today);
  const deadline = t.deadline && t.start ? addDays(start, daysBetween(t.start, t.deadline)) : t.deadline ? start : null;
  return newTask({
    title: t.title, notes: t.notes, start, evening: t.evening, deadline,
    projectId: t.projectId, headingId: t.headingId, areaId: t.areaId, tags: [...t.tags],
    checklist: t.checklist.map((c) => ({ ...c, id: uid(), done: false })),
    order: t.order, repeat: { ...t.repeat }, reminderTime: t.reminderTime,
  });
}

// ---------- Entrada rápida en lenguaje natural ----------

export interface Parsed {
  title: string;
  start: string | null;
  evening: boolean;
  someday: boolean;
  tags: string[];
  reminderTime: string | null;
  repeat: Repeat | null;
}

export const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const WD = '(domingo|lunes|martes|miercoles|jueves|viernes|sabado)';
const wdIndex = (s: string) => WEEKDAYS.map(strip).indexOf(s);
const NUM: Record<string, number> = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };

type Rule = [RegExp, (m: RegExpMatchArray, cur: Parsed) => Partial<Parsed> | null];

/**
 * Interpreta "Comprar pan mañana a las 10 #casa" o "Regar plantas cada lunes".
 * Las etiquetas (#x) van en cualquier parte; fecha, hora y repetición solo al final,
 * para no comerse palabras del título.
 */
export function parseQuick(input: string, today: string): Parsed {
  const tags: string[] = [];
  let text = input.replace(/(^|\s)#([\p{L}\p{N}_/-]+)/gu, (_m, _sp, tag: string) => {
    if (!tags.includes(tag.toLowerCase())) tags.push(tag.toLowerCase());
    return ' ';
  });
  text = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const out: Parsed = { title: text, start: null, evening: false, someday: false, tags, reminderTime: null, repeat: null };

  const time: Rule[] = [
    [
      /\s*\ba (?:las|la) (\d{1,2})(?:[:.](\d{2}))?(?: ?h)?(?: de la (manana|tarde|noche))?$/,
      (m) => {
        let h = Number(m[1]);
        const min = m[2] ? Number(m[2]) : 0;
        if ((m[3] === 'tarde' || m[3] === 'noche') && h < 12) h += 12;
        if (h > 23 || min > 59) return null;
        return { reminderTime: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` };
      },
    ],
  ];

  const repeat: Rule[] = [
    [/\s*\b(?:cada dia|todos los dias|a diario|diariamente)$/, () => ({ repeat: { freq: 'day', interval: 1, mode: 'schedule' } })],
    [/\s*\b(?:cada|todos los) (?:dia )?laborables?$/, () => ({ repeat: { freq: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5], mode: 'schedule' } })],
    [/\s*\bcada fin de semana$/, () => ({ repeat: { freq: 'week', interval: 1, weekdays: [6, 0], mode: 'schedule' } })],
    [
      new RegExp(`\\s*\\b(?:cada|todos los) ${WD}((?:(?:,| y) ${WD})*)$`),
      (m) => {
        const days = [m[1], ...(m[2].match(new RegExp(WD, 'g')) ?? [])].map(wdIndex);
        return { repeat: { freq: 'week', interval: 1, weekdays: [...new Set(days)], mode: 'schedule' } };
      },
    ],
    [
      /\s*\bcada (\d+|un|una|dos|tres|cuatro|cinco|seis)? ?(dias?|semanas?|mes(?:es)?|anos?)$/,
      (m) => {
        const n = m[1] ? NUM[m[1]] ?? Number(m[1]) : 1;
        const u = m[2];
        const freq: Repeat['freq'] = u.startsWith('dia') ? 'day' : u.startsWith('semana') ? 'week' : u.startsWith('mes') ? 'month' : 'year';
        return n >= 1 && n < 1000 ? { repeat: { freq, interval: n, mode: 'schedule' } } : null;
      },
    ],
    [/\s*\b(?:cada semana|semanalmente)$/, () => ({ repeat: { freq: 'week', interval: 1, mode: 'schedule' } })],
    [/\s*\b(?:cada mes|mensualmente)$/, () => ({ repeat: { freq: 'month', interval: 1, mode: 'schedule' } })],
    [/\s*\b(?:cada ano|anualmente)$/, () => ({ repeat: { freq: 'year', interval: 1, mode: 'schedule' } })],
  ];

  const date: Rule[] = [
    [/\s*\b(esta noche|por la noche|hoy por la noche)$/, () => ({ start: today, evening: true })],
    [/\s*\b(algun dia)$/, () => ({ someday: true })],
    [/\s*\bpasado manana$/, () => ({ start: addDays(today, 2) })],
    [/\s*\bmanana$/, () => ({ start: addDays(today, 1) })],
    [/\s*\bhoy$/, () => ({ start: today })],
    [/\s*\b(?:este|el) fin de semana$/, () => ({ start: parseIso(today).getDay() === 6 ? today : nextWeekday(today, 6) })],
    [/\s*\bla (?:semana|proxima semana) que viene$|\s*\bla proxima semana$/, () => ({ start: nextWeekday(today, 1) })],
    [
      new RegExp(`\\s*\\b(?:el |este |el proximo )?${WD}$`),
      (m) => ({ start: nextWeekday(today, wdIndex(m[1])) }),
    ],
    [
      /\s*\b(?:el )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/,
      (m) => {
        const d = Number(m[1]);
        const mo = Number(m[2]);
        if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
        let y = m[3] ? Number(m[3]) : parseIso(today).getFullYear();
        if (y < 100) y += 2000;
        let iso = isoDate(new Date(y, mo - 1, d));
        if (!m[3] && iso < today) iso = isoDate(new Date(y + 1, mo - 1, d));
        return { start: iso };
      },
    ],
  ];

  // Cada grupo (hora, repetición, fecha) se reconoce como mucho una vez, en cualquier orden.
  const groups = [time, repeat, date];
  const used = new Set<number>();
  let cur = { ...out };
  for (let pass = 0; pass < groups.length; pass++) {
    let matched = false;
    for (let g = 0; g < groups.length && !matched; g++) {
      if (used.has(g)) continue;
      const norm = strip(cur.title);
      for (const [re, fn] of groups[g]) {
        const m = norm.match(re);
        if (!m || m.index === undefined) continue;
        const res = fn(m, cur);
        if (!res) continue;
        const title = cur.title.slice(0, m.index).trim();
        if (!title) continue; // "Mañana" a secas es un título, no una fecha
        cur = { ...cur, ...res, title };
        used.add(g);
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }

  // Una repetición sin fecha empieza en su primera ocurrencia (hoy si encaja).
  if (cur.repeat && !cur.start) {
    const r = cur.repeat;
    cur.start = r.freq === 'week' && r.weekdays?.length && !r.weekdays.includes(parseIso(today).getDay())
      ? nextOccurrence(r, today, today)
      : today;
  }
  // Una hora sin fecha es para hoy.
  if (cur.reminderTime && !cur.start && !cur.someday) cur.start = today;
  return cur;
}

// ---------- Normalización ----------

/** Recalcula los campos derivados. Se llama tras cada cambio. */
export function normalize(data: Data): void {
  for (const t of data.tasks) {
    const at = !t.someday && t.start && t.reminderTime ? localMoment(t.start, t.reminderTime) : null;
    if (t.remindAt !== at) t.remindAt = at;
    if (t.someday && t.start) t.start = null;
  }
}

/** Convierte cualquier versión guardada al formato actual. */
export function migrate(raw: any): Data {
  const d = emptyData();
  d.tasks = (raw.tasks ?? []).map((t: any) => ({ ...newTask(), ...t, updatedAt: t.updatedAt ?? 0 }));
  d.projects = (raw.projects ?? []).map((p: any) => ({ ...newProject(), ...p, updatedAt: p.updatedAt ?? 0 }));
  d.areas = (raw.areas ?? []).map((a: any) => ({ updatedAt: 0, ...a }));
  d.headings = raw.headings ?? [];
  d.tags = raw.tags ?? [];
  d.settings = { ...emptySettings(), ...(raw.settings ?? {}) };
  normalize(d);
  return d;
}

/** Validación mínima para importar copias de seguridad. */
export function isData(x: unknown): boolean {
  const d = x as { version?: number; tasks?: unknown; projects?: unknown; areas?: unknown };
  return !!d && (d.version === 1 || d.version === 2) && Array.isArray(d.tasks) && Array.isArray(d.projects) && Array.isArray(d.areas);
}

// ---------- Vistas ----------

const live = (t: Task) => !t.trashed;
const open = (t: Task) => live(t) && !t.done;
export const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;
const byToday = (a: Task, b: Task) => (a.todayOrder ?? a.order) - (b.todayOrder ?? b.order);

function projectOf(data: Data, t: Task): Project | undefined {
  return t.projectId ? data.projects.find((p) => p.id === t.projectId) : undefined;
}

/** Una tarea de un proyecto terminado o en la papelera deja de estar activa. */
function active(data: Data, t: Task): boolean {
  if (!open(t)) return false;
  const p = projectOf(data, t);
  return !p || (!p.done && !p.trashed);
}

/** Proyecto aparcado: en Algún día o programado para el futuro. */
function parked(p: Project | undefined, today: string): boolean {
  return !!p && (p.someday || (!!p.start && p.start > today));
}

export const isInbox = (t: Task) => !t.projectId && !t.areaId && !t.start && !t.someday;

export function inbox(data: Data): Task[] {
  return data.tasks.filter((t) => active(data, t) && isInbox(t)).sort(byOrder);
}

export function todayView(data: Data, today: string): { day: Task[]; evening: Task[]; projects: Project[] } {
  const list = data.tasks
    .filter((t) => active(data, t) && ((t.start !== null && t.start <= today) || (t.deadline !== null && t.deadline <= today)))
    .sort(byToday);
  const projects = data.projects
    .filter((p) => !p.done && !p.trashed && !p.someday && ((p.start && p.start <= today) || (p.deadline && p.deadline <= today)))
    .sort(byOrder);
  return { day: list.filter((t) => !t.evening), evening: list.filter((t) => t.evening), projects };
}

export interface UpcomingGroup { date: string; tasks: Task[]; projects: Project[] }

export function upcoming(data: Data, today: string): UpcomingGroup[] {
  const groups = new Map<string, UpcomingGroup>();
  const at = (k: string) => {
    if (!groups.has(k)) groups.set(k, { date: k, tasks: [], projects: [] });
    return groups.get(k)!;
  };
  for (const t of data.tasks) {
    if (!active(data, t)) continue;
    const key = t.start && t.start > today ? t.start : !t.start && t.deadline && t.deadline > today ? t.deadline : null;
    if (key) at(key).tasks.push(t);
  }
  for (const p of data.projects) {
    if (p.done || p.trashed || p.someday) continue;
    const key = p.start && p.start > today ? p.start : !p.start && p.deadline && p.deadline > today ? p.deadline : null;
    if (key) at(key).projects.push(p);
  }
  return [...groups.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((g) => ({ ...g, tasks: g.tasks.sort(byOrder) }));
}

export function anytime(data: Data, today: string): Task[] {
  return data.tasks
    .filter((t) => {
      if (!active(data, t) || t.someday || isInbox(t) || (t.start && t.start > today)) return false;
      // Las tareas de un proyecto aparcado solo salen si tienen fecha propia ya llegada.
      return !parked(projectOf(data, t), today) || (!!t.start && t.start <= today);
    })
    .sort(byOrder);
}

export function someday(data: Data): { tasks: Task[]; projects: Project[] } {
  return {
    tasks: data.tasks.filter((t) => active(data, t) && t.someday && !projectOf(data, t)?.someday).sort(byOrder),
    projects: data.projects.filter((p) => !p.done && !p.trashed && p.someday).sort(byOrder),
  };
}

export function logbook(data: Data): Task[] {
  return data.tasks
    .filter((t) => live(t) && t.done)
    .sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
}

export function trash(data: Data): Task[] {
  return data.tasks.filter((t) => t.trashed).sort(byOrder);
}

export function projectTasks(data: Data, projectId: string): Task[] {
  return data.tasks.filter((t) => live(t) && t.projectId === projectId).sort(byOrder);
}

/** Tareas de un proyecto repartidas por secciones (las de una sección borrada van sin sección). */
export function projectSections(data: Data, projectId: string, tasks = projectTasks(data, projectId)) {
  const headings = data.headings.filter((h) => h.projectId === projectId).sort(byOrder);
  const ids = new Set(headings.map((h) => h.id));
  return {
    loose: tasks.filter((t) => !t.headingId || !ids.has(t.headingId)),
    headings: headings.map((h) => ({ heading: h, tasks: tasks.filter((t) => t.headingId === h.id) })),
  };
}

export function areaTasks(data: Data, areaId: string): Task[] {
  return data.tasks.filter((t) => open(t) && t.areaId === areaId && !t.projectId).sort(byOrder);
}

export function projectProgress(data: Data, projectId: string): number {
  const all = projectTasks(data, projectId);
  if (!all.length) return 0;
  return all.filter((t) => t.done).length / all.length;
}

export function allTags(data: Data): string[] {
  const s = new Set<string>(data.tags.map((t) => t.name));
  data.tasks.forEach((t) => live(t) && t.tags.forEach((g) => s.add(g)));
  data.projects.forEach((p) => !p.trashed && p.tags.forEach((g) => s.add(g)));
  return [...s].sort((a, b) => a.localeCompare(b, 'es'));
}

/** Una etiqueta y todas las que cuelgan de ella. */
export function tagFamily(data: Data, tag: string): Set<string> {
  const out = new Set([tag]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const m of data.tags) if (m.parent && out.has(m.parent) && !out.has(m.name)) { out.add(m.name); grew = true; }
  }
  return out;
}

/** ¿Tiene la tarea (o su proyecto) alguna etiqueta de la familia? */
export function hasTag(data: Data, t: Task, tag: string): boolean {
  const fam = tagFamily(data, tag);
  return t.tags.some((g) => fam.has(g)) || !!projectOf(data, t)?.tags.some((g) => fam.has(g));
}

export interface SearchResult { tasks: Task[]; projects: Project[]; areas: Area[]; tags: string[] }

export function search(data: Data, q: string): SearchResult {
  const n = strip(q.trim());
  if (!n) return { tasks: [], projects: [], areas: [], tags: [] };
  const has = (s: string) => strip(s).includes(n);
  return {
    tasks: data.tasks
      .filter((t) => live(t) && (has(t.title) || has(t.notes) || t.tags.some(has) || t.checklist.some((c) => has(c.title))))
      .sort((a, b) => Number(a.done) - Number(b.done) || byOrder(a, b)),
    projects: data.projects.filter((p) => !p.trashed && has(p.title)),
    areas: data.areas.filter((a) => has(a.title)),
    tags: allTags(data).filter(has),
  };
}
