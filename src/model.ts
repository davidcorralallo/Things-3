// Modelo de datos y reglas de las vistas. Sin DOM: todo es testeable.

export interface ChecklistItem {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  /** Fecha (yyyy-mm-dd) a partir de la cual la tarea aparece en Hoy. */
  start: string | null;
  /** Dentro de Hoy, en la sección "Esta noche". */
  evening: boolean;
  someday: boolean;
  deadline: string | null;
  projectId: string | null;
  areaId: string | null;
  tags: string[];
  checklist: ChecklistItem[];
  done: boolean;
  doneAt: string | null;
  trashed: boolean;
  createdAt: string;
  order: number;
}

export interface Project {
  id: string;
  title: string;
  notes: string;
  areaId: string | null;
  done: boolean;
  doneAt: string | null;
  trashed: boolean;
  order: number;
}

export interface Area {
  id: string;
  title: string;
  order: number;
}

export interface Data {
  version: 1;
  tasks: Task[];
  projects: Project[];
  areas: Area[];
}

export const emptyData = (): Data => ({ version: 1, tasks: [], projects: [], areas: [] });

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function newTask(partial: Partial<Task> = {}): Task {
  return {
    id: uid(),
    title: '',
    notes: '',
    start: null,
    evening: false,
    someday: false,
    deadline: null,
    projectId: null,
    areaId: null,
    tags: [],
    checklist: [],
    done: false,
    doneAt: null,
    trashed: false,
    createdAt: new Date().toISOString(),
    order: Date.now(),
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

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Etiqueta corta y humana para una fecha relativa a hoy. */
export function formatDate(iso: string, today: string): string {
  if (iso === today) return 'Hoy';
  if (iso === addDays(today, 1)) return 'Mañana';
  if (iso === addDays(today, -1)) return 'Ayer';
  const d = parseIso(iso);
  const diff = Math.round((d.getTime() - parseIso(today).getTime()) / 86400000);
  if (diff > 1 && diff < 7) return cap(WEEKDAYS[d.getDay()]);
  const sameYear = d.getFullYear() === parseIso(today).getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / 86400000);
}

// ---------- Entrada rápida en lenguaje natural ----------

export interface Parsed {
  title: string;
  start: string | null;
  evening: boolean;
  someday: boolean;
  tags: string[];
}

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Interpreta "Comprar pan mañana #casa": las etiquetas (#x) van en cualquier parte;
 * la fecha solo se reconoce al final del texto para no comerse palabras del título.
 */
export function parseQuick(input: string, today: string): Parsed {
  const tags: string[] = [];
  let text = input.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_m, _sp, tag: string) => {
    if (!tags.includes(tag.toLowerCase())) tags.push(tag.toLowerCase());
    return ' ';
  });
  text = text.normalize('NFC').replace(/\s+/g, ' ').trim();

  const out: Parsed = { title: text, start: null, evening: false, someday: false, tags };
  const norm = strip(text);

  const rules: [RegExp, (m: RegExpMatchArray) => Partial<Parsed> | null][] = [
    [/\s*\b(esta noche|por la noche|hoy por la noche)$/, () => ({ start: today, evening: true })],
    [/\s*\b(algun dia|algún dia)$/, () => ({ someday: true })],
    [/\s*\bpasado manana$/, () => ({ start: addDays(today, 2) })],
    [/\s*\bmanana$/, () => ({ start: addDays(today, 1) })],
    [/\s*\bhoy$/, () => ({ start: today })],
    [/\s*\bla (semana|proxima semana) que viene$|\s*\bla proxima semana$/, () => ({ start: nextWeekday(today, 1) })],
    [
      /\s*\b(?:el |este |el proximo |el próximo )?(domingo|lunes|martes|miercoles|jueves|viernes|sabado)$/,
      (m) => ({ start: nextWeekday(today, WEEKDAYS.map(strip).indexOf(m[1])) }),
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

  for (const [re, fn] of rules) {
    const m = norm.match(re);
    if (!m || m.index === undefined) continue;
    const res = fn(m);
    if (!res) continue;
    const title = text.slice(0, m.index).trim();
    if (!title) continue; // "Mañana" a secas es un título, no una fecha
    return { ...out, ...res, title };
  }
  return out;
}

/** Próximo día de la semana (0=domingo), nunca hoy mismo. */
export function nextWeekday(today: string, weekday: number): string {
  const cur = parseIso(today).getDay();
  let diff = (weekday - cur + 7) % 7;
  if (diff === 0) diff = 7;
  return addDays(today, diff);
}

// ---------- Vistas ----------

const live = (t: Task) => !t.trashed;
const open = (t: Task) => live(t) && !t.done;
const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

function projectOf(data: Data, t: Task): Project | undefined {
  return t.projectId ? data.projects.find((p) => p.id === t.projectId) : undefined;
}

/** Una tarea de un proyecto terminado o en la papelera deja de estar activa. */
function active(data: Data, t: Task): boolean {
  if (!open(t)) return false;
  const p = projectOf(data, t);
  return !p || (!p.done && !p.trashed);
}

export const isInbox = (t: Task) =>
  !t.projectId && !t.areaId && !t.start && !t.someday;

export function inbox(data: Data): Task[] {
  return data.tasks.filter((t) => active(data, t) && isInbox(t)).sort(byOrder);
}

export function todayView(data: Data, today: string): { day: Task[]; evening: Task[] } {
  const list = data.tasks
    .filter(
      (t) =>
        active(data, t) &&
        ((t.start !== null && t.start <= today) || (t.deadline !== null && t.deadline <= today)),
    )
    .sort(byOrder);
  return { day: list.filter((t) => !t.evening), evening: list.filter((t) => t.evening) };
}

export function upcoming(data: Data, today: string): { date: string; tasks: Task[] }[] {
  const groups = new Map<string, Task[]>();
  for (const t of data.tasks) {
    if (!active(data, t)) continue;
    const key = t.start && t.start > today ? t.start : !t.start && t.deadline && t.deadline > today ? t.deadline : null;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tasks]) => ({ date, tasks: tasks.sort(byOrder) }));
}

export function anytime(data: Data, today: string): Task[] {
  return data.tasks
    .filter((t) => active(data, t) && !t.someday && !isInbox(t) && !(t.start && t.start > today))
    .sort(byOrder);
}

export function someday(data: Data): Task[] {
  return data.tasks.filter((t) => active(data, t) && t.someday).sort(byOrder);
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

export function areaTasks(data: Data, areaId: string): Task[] {
  return data.tasks.filter((t) => open(t) && t.areaId === areaId && !t.projectId).sort(byOrder);
}

export function projectProgress(data: Data, projectId: string): number {
  const all = projectTasks(data, projectId);
  if (!all.length) return 0;
  return all.filter((t) => t.done).length / all.length;
}

export function allTags(data: Data): string[] {
  const s = new Set<string>();
  data.tasks.forEach((t) => live(t) && t.tags.forEach((g) => s.add(g)));
  return [...s].sort((a, b) => a.localeCompare(b, 'es'));
}

export function search(data: Data, q: string): Task[] {
  const n = strip(q.trim());
  if (!n) return [];
  return data.tasks
    .filter(
      (t) =>
        live(t) &&
        (strip(t.title).includes(n) ||
          strip(t.notes).includes(n) ||
          t.tags.some((g) => strip(g).includes(n))),
    )
    .sort((a, b) => Number(a.done) - Number(b.done) || byOrder(a, b));
}

/** Validación mínima para importar copias de seguridad. */
export function isData(x: unknown): x is Data {
  const d = x as Data;
  return !!d && d.version === 1 && Array.isArray(d.tasks) && Array.isArray(d.projects) && Array.isArray(d.areas);
}
