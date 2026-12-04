import './styles.css';
import Sortable from 'sortablejs';
import * as M from './model';
import type { Data, Project, Task } from './model';
import { store } from './store';
import { icons } from './icons';
import * as S from './sync';
import { eventsByDate, refreshCalendars } from './calendar';
import type { CalEvent } from './calendar';

// ---------- Utilidades ----------

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const today = () => M.isoDate(new Date());
const findTask = (id: string) => store.data.tasks.find((t) => t.id === id);
const findProject = (id: string | null | undefined) => (id ? store.data.projects.find((p) => p.id === id) : undefined);

/** Tareas completadas en esta pantalla: siguen visibles hasta salir de ella. */
let justDone = new Set<string>();
/** Selección múltiple. */
const selected = new Set<string>();
/** Filtro de etiqueta de la pantalla actual. */
let tagFilter: string | null = null;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string, undo?: () => void) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Deshacer</button>' : ''}`;
  el.classList.add('show');
  const btn = el.querySelector('button');
  if (btn && undo) btn.onclick = () => { undo(); el.classList.remove('show'); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

const timeAgo = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'ahora mismo';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} d`;
};

// ---------- Rutas ----------

interface Route { name: string; id?: string }

function route(): Route {
  const [name, ...rest] = (location.hash.slice(1) || 'home').split('/');
  return { name, id: rest.length ? decodeURIComponent(rest.join('/')) : undefined };
}

window.addEventListener('hashchange', () => {
  const r = route();
  // Enlaces desde notificaciones: #task/<id> abre la tarea sobre Hoy.
  if (r.name === 'task' && r.id) {
    const id = r.id;
    history.replaceState(null, '', '#today');
    justDone = new Set(); selected.clear(); tagFilter = null;
    render();
    if (findTask(id)) openEditor(id);
    return;
  }
  justDone = new Set();
  selected.clear();
  tagFilter = null;
  if (sheet().open) closeSheet(); // navegar cierra la hoja abierta (y ya repinta)
  else render();
  window.scrollTo(0, 0);
});

// ---------- Filas ----------

interface RowOpts { project?: boolean; date?: boolean; evening?: boolean }

function row(t: Task, o: RowOpts = {}): string {
  const real = findTask(t.id) ?? t;
  const td = today();
  const meta: string[] = [];

  if (o.project) {
    const p = findProject(real.projectId);
    const a = real.areaId && store.data.areas.find((x) => x.id === real.areaId);
    if (p) meta.push(`<span class="meta-list">${esc(p.title || 'Proyecto')}</span>`);
    else if (a) meta.push(`<span class="meta-list">${esc(a.title)}</span>`);
  }
  if (o.date && real.start && real.start > td) meta.push(`<span class="chip">${icons.calendar}${M.formatDate(real.start, td)}</span>`);
  if (o.date && real.someday) meta.push(`<span class="chip">${icons.box}Algún día</span>`);
  if (real.reminderTime && !real.done && real.start) {
    meta.push(`<span class="chip remind">${icons.bell}${real.start > td && !o.date ? M.formatDate(real.start, td) + ' ' : ''}${real.reminderTime}</span>`);
  }
  if (real.repeat) meta.push(`<span class="mini" title="${esc(M.describeRepeat(real.repeat))}">${icons.repeat}</span>`);
  if (real.deadline && !real.done) {
    const n = M.daysBetween(td, real.deadline);
    const txt = n < 0 ? `Venció hace ${-n} d` : n === 0 ? 'Vence hoy' : n === 1 ? 'Vence mañana' : `Quedan ${n} d`;
    meta.push(`<span class="deadline ${n <= 0 ? 'late' : ''}">${icons.flag}${txt}</span>`);
  }
  real.tags.forEach((g) => meta.push(`<span class="tag">${esc(g)}</span>`));
  if (real.checklist.length) {
    const d = real.checklist.filter((c) => c.done).length;
    meta.push(`<span class="mini">${icons.list}${d}/${real.checklist.length}</span>`);
  }
  if (real.notes.trim()) meta.push(`<span class="mini">${icons.note}</span>`);

  return `<li class="task${real.done ? ' done' : ''}${selected.has(real.id) ? ' selected' : ''}" data-id="${real.id}">
    <div class="swipe-bg"><span class="sw-right">${icons.select} Seleccionar</span><span class="sw-left">${icons.calendar} Cuándo</span></div>
    <div class="task-inner">
      <button class="check" type="button" data-action="toggle" data-id="${real.id}" aria-label="${real.done ? 'Marcar pendiente' : 'Completar'}">${icons.check}</button>
      <button class="task-main" type="button" data-action="edit" data-id="${real.id}">
        <span class="task-title">${o.evening && real.evening ? `<span class="moon">${icons.moon}</span>` : ''}${real.title ? esc(real.title) : '<span class="placeholder">Nueva tarea</span>'}</span>
        ${meta.length ? `<span class="task-meta">${meta.join('')}</span>` : ''}
      </button>
    </div>
  </li>`;
}

/** Lista de tareas. `sort` marca la lista como reordenable (contexto de arrastre). */
const list = (ts: Task[], o?: RowOpts, sort?: string) =>
  ts.length || sort
    ? `<ul class="tasks"${sort ? ` data-sort="${sort}"` : ''}>${ts.map((t) => row(t, o)).join('')}</ul>`
    : '';

const empty = (icon: string, text: string) => `<div class="empty">${icon}<p>${text}</p></div>`;

function progressPie(p: number, done = false): string {
  if (done) return `<span class="pie done">${icons.check}</span>`;
  const r = 7;
  const c = 2 * Math.PI * r;
  return `<svg class="pie" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="10" r="${r / 2}" fill="none" stroke="currentColor" stroke-width="${r}" stroke-dasharray="${(p * Math.PI * r).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 10 10)"/></svg>`;
}

function projectRow(p: Project, extra = ''): string {
  const td = today();
  const open = M.projectTasks(store.data, p.id).filter((x) => !x.done).length;
  const chips: string[] = [];
  if (p.deadline) {
    const n = M.daysBetween(td, p.deadline);
    chips.push(`<span class="deadline ${n <= 0 ? 'late' : ''}">${icons.flag}${M.formatDate(p.deadline, td)}</span>`);
  }
  return `<a class="nav proj" href="#project/${p.id}" data-id="${p.id}"><span class="nav-icon" style="color:var(--accent)">${progressPie(M.projectProgress(store.data, p.id), p.done)}</span><span class="nav-label">${esc(p.title) || 'Proyecto sin nombre'}${extra}</span>${chips.join('')}${open ? `<span class="count">${open}</span>` : ''}</a>`;
}

function eventsBlock(evs: CalEvent[] | undefined): string {
  if (!evs?.length) return '';
  return `<ul class="events">${evs.map((e) => `<li><span class="ev-dot" style="background:${esc(e.color)}"></span><span class="ev-time">${e.time ?? 'Todo el día'}</span><span class="ev-title">${esc(e.title)}</span></li>`).join('')}</ul>`;
}

// ---------- Vistas ----------

/** Copia de los datos donde lo recién completado cuenta como abierto. */
function viewData(): Data {
  const d = store.data;
  if (!justDone.size) return d;
  return { ...d, tasks: d.tasks.map((t) => (justDone.has(t.id) ? { ...t, done: false } : t)) };
}

interface View {
  title: string;
  icon: string;
  color: string;
  body: string;
  /** Valores por defecto para tareas creadas desde esta vista. */
  defaults?: Partial<Task>;
  menu?: { label: string; action: string; danger?: boolean }[];
  noAdd?: boolean;
  /** Tareas visibles (para el filtro de etiquetas). */
  tasks?: Task[];
}

const filterTag = (d: Data, ts: Task[]) => (tagFilter ? ts.filter((t) => M.hasTag(d, t, tagFilter!)) : ts);

function tagBar(d: Data, ts: Task[]): string {
  const tags = new Set<string>();
  ts.forEach((t) => t.tags.forEach((g) => tags.add(g)));
  for (const m of d.tags) if (tags.has(m.name) && m.parent) tags.add(m.parent);
  if (tagFilter) tags.add(tagFilter);
  if (tags.size < 1) return '';
  const sorted = [...tags].sort((a, b) => a.localeCompare(b, 'es'));
  return `<div class="tag-bar">
    <button type="button" class="tag${tagFilter ? '' : ' on'}" data-action="tag-filter" data-id="">Todas</button>
    ${sorted.map((g) => `<button type="button" class="tag${tagFilter === g ? ' on' : ''}" data-action="tag-filter" data-id="${esc(g)}">${esc(g)}</button>`).join('')}
  </div>`;
}

function syncChip(): string {
  const s = S.state;
  if (s.status === 'off') return '';
  const label =
    s.status === 'syncing' ? 'Sincronizando…'
      : s.status === 'offline' ? 'Sin conexión'
        : s.status === 'error' ? 'Error al sincronizar'
          : store.pendingCount ? 'Cambios pendientes' : s.lastSync ? 'Sincronizado' : 'Conectado';
  return `<button type="button" class="sync-chip ${s.status}" data-action="settings" title="${esc(s.error || label)}">${s.status === 'offline' || s.status === 'error' ? icons.cloudOff : icons.cloud}<span>${label}</span></button>`;
}

function homeView(): View {
  const d = store.data;
  const td = today();
  const t = M.todayView(d, td);
  const overdue = [...t.day, ...t.evening].filter((x) => x.deadline && x.deadline <= td).length;
  const nav = (hash: string, icon: string, label: string, color: string, count?: number, badge?: number) =>
    `<a class="nav" href="#${hash}"><span class="nav-icon" style="color:var(--${color})">${icon}</span><span class="nav-label">${label}</span>${badge ? `<span class="badge">${badge}</span>` : ''}${count ? `<span class="count">${count}</span>` : ''}</a>`;

  const liveProjects = d.projects.filter((p) => !p.done && !p.trashed).sort(M.byOrder);
  const loose = liveProjects.filter((p) => !p.areaId);
  const areas = [...d.areas].sort(M.byOrder);
  const tags = M.allTags(d);
  const up = M.upcoming(d, td).reduce((n, g) => n + g.tasks.length + g.projects.length, 0);
  const sd = M.someday(d);

  return {
    title: 'Hecho',
    icon: '',
    color: 'accent',
    body: `
      <label class="search">${icons.search}<input id="search" type="search" placeholder="Buscar tareas, listas, etiquetas" autocomplete="off" enterkeyhint="search"></label>
      <div id="search-results"></div>
      <div id="home-lists">
        <nav class="group">${nav('inbox', icons.inbox, 'Entrada', 'blue', M.inbox(d).length)}</nav>
        <nav class="group">
          ${nav('today', icons.star, 'Hoy', 'yellow', t.day.length + t.evening.length, overdue)}
          ${nav('upcoming', icons.calendar, 'Próximas', 'red', up)}
          ${nav('anytime', icons.layers, 'Cuando sea', 'teal')}
          ${nav('someday', icons.box, 'Algún día', 'sand', sd.tasks.length + sd.projects.length)}
        </nav>
        <nav class="group">
          ${nav('logbook', icons.book, 'Registro', 'green')}
          ${nav('trash', icons.trash, 'Papelera', 'gray')}
        </nav>
        <nav class="group" data-sort-projects="">${loose.map((p) => projectRow(p)).join('')}</nav>
        ${areas
          .map(
            (a) => `<nav class="group area">
              <a class="nav area-title" href="#area/${a.id}"><span class="nav-icon" style="color:var(--teal)">${icons.cube}</span><span class="nav-label">${esc(a.title)}</span></a>
              <div data-sort-projects="${a.id}">${liveProjects.filter((p) => p.areaId === a.id).map((p) => projectRow(p)).join('')}</div>
            </nav>`,
          )
          .join('')}
        ${tags.length ? `<div class="tag-cloud">${tags.map((g) => `<a class="tag big" href="#tag/${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</div>` : ''}
        <div class="home-actions">
          <button type="button" class="link-btn" data-action="new-list">${icons.plus} Nueva lista</button>
          <button type="button" class="link-btn" data-action="settings">${icons.gear} Ajustes</button>
        </div>
      </div>`,
  };
}

function currentView(r: Route): View | null {
  const d = viewData();
  const td = today();
  const ev = eventsByDate();
  switch (r.name) {
    case 'home':
      return homeView();
    case 'inbox': {
      const all = M.inbox(d);
      const ts = filterTag(d, all);
      return {
        title: 'Entrada', icon: icons.inbox, color: 'blue', defaults: {}, tasks: all,
        body: list(ts, {}, 'inbox') + (ts.length ? '' : empty(icons.inbox, 'Todo lo que apuntes sin fecha ni lista llega aquí. Repásalo de vez en cuando.')),
      };
    }
    case 'today': {
      const v = M.todayView(d, td);
      const all = [...v.day, ...v.evening];
      const day = filterTag(d, v.day);
      const evening = filterTag(d, v.evening);
      const projects = v.projects.length ? `<nav class="group">${v.projects.map((p) => projectRow(p)).join('')}</nav>` : '';
      const body =
        eventsBlock(ev.get(td)) + projects +
        list(day, { project: true }, 'today:day') +
        `<h3 class="section evening-head${evening.length ? '' : ' faint'}">${icons.moon} Esta noche</h3>${list(evening, { project: true }, 'today:evening')}`;
      const nothing = !day.length && !evening.length && !v.projects.length && !ev.get(td)?.length;
      return {
        title: 'Hoy', icon: icons.star, color: 'yellow', defaults: { start: td }, tasks: all,
        body: nothing ? empty(icons.star, 'Nada para hoy. Disfruta del día.') + `<div class="hidden-drop">${list([], {}, 'today:day')}${list([], {}, 'today:evening')}</div>` : body,
      };
    }
    case 'upcoming': {
      const groups = M.upcoming(d, td);
      const byDate = new Map(groups.map((g) => [g.date, g]));
      const all = groups.flatMap((g) => g.tasks);
      const dates = new Set<string>();
      for (let i = 1; i <= 7; i++) dates.add(M.addDays(td, i));
      groups.forEach((g) => dates.add(g.date));
      const body = [...dates].sort().map((date) => {
        const g = byDate.get(date);
        const ts = filterTag(d, g?.tasks ?? []);
        const evs = M.daysBetween(td, date) <= 31 ? ev.get(date) : undefined;
        if (!ts.length && !g?.projects.length && !evs?.length && M.daysBetween(td, date) > 7) return '';
        const dd = M.parseIso(date);
        const label = M.daysBetween(td, date) < 7 ? M.formatDate(date, td) : `${M.cap(M.WEEKDAYS[dd.getDay()])} · ${M.MONTHS[dd.getMonth()]}${dd.getFullYear() !== M.parseIso(td).getFullYear() ? ' ' + dd.getFullYear() : ''}`;
        return `<h3 class="section date-head"><span class="day-num">${dd.getDate()}</span> ${label}</h3>
          ${eventsBlock(evs)}${g?.projects.length ? `<nav class="group">${g.projects.map((p) => projectRow(p)).join('')}</nav>` : ''}
          ${list(ts, { project: true }, `date:${date}`)}`;
      }).join('');
      return { title: 'Próximas', icon: icons.calendar, color: 'red', defaults: { start: M.addDays(td, 1) }, tasks: all, body };
    }
    case 'anytime': {
      const all = M.anytime(d, td);
      const ts = filterTag(d, all);
      return {
        title: 'Cuando sea', icon: icons.layers, color: 'teal', defaults: {}, tasks: all,
        body: list(ts, { project: true, evening: true }, 'anytime') + (ts.length ? '' : empty(icons.layers, 'No hay tareas activas.')),
      };
    }
    case 'someday': {
      const s = M.someday(d);
      const ts = filterTag(d, s.tasks);
      return {
        title: 'Algún día', icon: icons.box, color: 'sand', defaults: { someday: true }, tasks: s.tasks,
        body: (s.projects.length ? `<nav class="group">${s.projects.map((p) => projectRow(p)).join('')}</nav>` : '') +
          list(ts, { project: true }, 'someday') + (ts.length || s.projects.length ? '' : empty(icons.box, 'Ideas para más adelante, sin presión.')),
      };
    }
    case 'logbook': {
      const done = M.logbook(store.data);
      const doneProjects = store.data.projects.filter((p) => p.done && !p.trashed);
      type Item = { at: string; html: string };
      const items: Item[] = [
        ...done.map((t) => ({ at: t.doneAt ?? '', html: row(t, { project: true }) })),
        ...doneProjects.map((p) => ({ at: p.doneAt ?? '', html: `<li class="task done">${projectRow(p)}</li>` })),
      ].sort((a, b) => b.at.localeCompare(a.at));
      let last = '';
      const body = items.map((it) => {
        const day = it.at ? M.isoDate(new Date(it.at)) : '';
        const head = day !== last ? `${last ? '</ul>' : ''}<h3 class="section">${day ? M.formatDate(day, td) : 'Sin fecha'}</h3><ul class="tasks">` : '';
        last = day;
        return head + it.html;
      }).join('') + (items.length ? '</ul>' : '');
      return { title: 'Registro', icon: icons.book, color: 'green', noAdd: true, body: body || empty(icons.book, 'Aquí se guarda todo lo que completes.') };
    }
    case 'trash': {
      const ts = M.trash(store.data);
      const projs = store.data.projects.filter((p) => p.trashed);
      return {
        title: 'Papelera', icon: icons.trash, color: 'gray', noAdd: true,
        menu: ts.length || projs.length ? [{ label: 'Vaciar papelera', action: 'empty-trash', danger: true }] : undefined,
        body:
          (projs.length ? `<nav class="group">${projs.map((p) => `<button class="nav" type="button" data-action="restore-project" data-id="${p.id}"><span class="nav-icon">${icons.undo}</span><span class="nav-label">${esc(p.title)}</span><span class="count">Restaurar</span></button>`).join('')}</nav>` : '') +
          (list(ts) || (projs.length ? '' : empty(icons.trash, 'La papelera está vacía.'))),
      };
    }
    case 'project': {
      const p = findProject(r.id);
      if (!p) return null;
      const all = M.projectTasks(d, p.id);
      const openT = filterTag(d, all.filter((t) => !t.done));
      const doneT = M.projectTasks(store.data, p.id).filter((t) => t.done && !justDone.has(t.id));
      const sec = M.projectSections(store.data, p.id, openT);
      const area = p.areaId && store.data.areas.find((a) => a.id === p.areaId);
      const chips: string[] = [];
      if (area) chips.push(`<span class="chip">${icons.cube}${esc(area.title)}</span>`);
      if (p.someday) chips.push(`<span class="chip">${icons.box}Algún día</span>`);
      else if (p.start) chips.push(`<span class="chip">${icons.calendar}${M.formatDate(p.start, td)}</span>`);
      if (p.deadline) chips.push(`<span class="deadline ${p.deadline <= td ? 'late' : ''}">${icons.flag}Fecha límite: ${M.formatDate(p.deadline, td)}</span>`);
      p.tags.forEach((g) => chips.push(`<span class="tag">${esc(g)}</span>`));
      return {
        title: p.title || 'Proyecto sin nombre', icon: progressPie(M.projectProgress(store.data, p.id), p.done), color: 'accent',
        defaults: { projectId: p.id }, tasks: all.filter((t) => !t.done),
        menu: [
          { label: 'Editar proyecto (fecha, etiquetas, área…)', action: 'edit-project' },
          { label: 'Añadir sección', action: 'add-heading' },
          p.done ? { label: 'Reabrir proyecto', action: 'reopen-project' } : { label: 'Completar proyecto', action: 'complete-project' },
          { label: 'Eliminar proyecto', action: 'delete-project', danger: true },
        ],
        body:
          `${chips.length ? `<p class="subtitle" data-action="edit-project">${chips.join('')}</p>` : ''}
           <textarea class="list-notes" data-project-notes="${p.id}" placeholder="Notas" rows="1">${esc(p.notes)}</textarea>` +
          list(sec.loose, { date: true, evening: true }, `project:${p.id}:`) +
          sec.headings.map(({ heading: h, tasks }) =>
            `<h3 class="section heading-title" data-action="heading-menu" data-id="${h.id}">${esc(h.title) || 'Sección'}<span class="heading-more">${icons.more}</span></h3>${list(tasks, { date: true, evening: true }, `project:${p.id}:${h.id}`)}`,
          ).join('') +
          (openT.length || sec.headings.length ? '' : empty(icons.check, 'Proyecto sin tareas pendientes.')) +
          (doneT.length ? `<details class="done-list"><summary>${doneT.length} completada${doneT.length > 1 ? 's' : ''}</summary>${list(doneT)}</details>` : ''),
      };
    }
    case 'area': {
      const a = store.data.areas.find((x) => x.id === r.id);
      if (!a) return null;
      const projs = store.data.projects.filter((p) => p.areaId === a.id && !p.done && !p.trashed).sort(M.byOrder);
      const all = M.areaTasks(d, a.id);
      const ts = filterTag(d, all);
      return {
        title: a.title, icon: icons.cube, color: 'teal', defaults: { areaId: a.id }, tasks: all,
        menu: [
          { label: 'Renombrar', action: 'rename-area' },
          { label: 'Eliminar área', action: 'delete-area', danger: true },
        ],
        body:
          (projs.length ? `<nav class="group">${projs.map((p) => projectRow(p)).join('')}</nav>` : '') +
          list(ts, { date: true, evening: true }, `area:${a.id}`) +
          (ts.length || projs.length ? '' : empty(icons.cube, 'Un área agrupa proyectos y tareas de un ámbito de tu vida: Casa, Trabajo, Salud…')),
      };
    }
    case 'tag': {
      const g = r.id ?? '';
      const ts = d.tasks.filter((t) => !t.trashed && !t.done && M.hasTag(d, t, g)).sort(M.byOrder);
      const fam = M.tagFamily(d, g);
      const projs = d.projects.filter((p) => !p.trashed && !p.done && p.tags.some((x) => fam.has(x)));
      const meta = d.tags.find((x) => x.name === g);
      return {
        title: `#${g}`, icon: icons.tag, color: 'gray', defaults: { tags: [g] },
        menu: [
          { label: 'Renombrar etiqueta', action: 'rename-tag' },
          { label: meta?.parent ? `Etiqueta superior: ${meta.parent}` : 'Poner dentro de otra etiqueta', action: 'tag-parent' },
          { label: 'Eliminar etiqueta', action: 'delete-tag', danger: true },
        ],
        body: (projs.length ? `<nav class="group">${projs.map((p) => projectRow(p)).join('')}</nav>` : '') +
          (list(ts, { project: true, date: true }) || (projs.length ? '' : empty(icons.tag, 'No hay tareas pendientes con esta etiqueta.'))),
      };
    }
  }
  return null;
}

// ---------- Render principal ----------

let currentViewObj: View | null = null;

function render() {
  const r = route();
  const v = currentView(r);
  if (!v) { location.hash = ''; return; }
  currentViewObj = v;
  const app = $('#app');
  const searchFocused = document.activeElement?.id === 'search';
  const q = ($('#search') as HTMLInputElement | null)?.value ?? '';
  const scroll = window.scrollY;
  const bar = v.tasks && r.name !== 'home' ? tagBar(store.data, v.tasks) : '';
  app.innerHTML = `
    <header class="top${r.name === 'home' ? ' home' : ''}">
      ${r.name === 'home' ? syncChip() : `<a class="back" href="#" aria-label="Volver">${icons.back}</a>`}
      ${v.menu ? `<button class="more" type="button" data-action="menu" aria-label="Más opciones">${icons.more}</button>` : ''}
    </header>
    <main>
      <h1 class="title" style="--c:var(--${v.color})">${v.icon ? `<span class="title-icon">${v.icon}</span>` : ''}${esc(v.title)}</h1>
      ${bar}
      ${v.body}
    </main>
    ${selected.size ? selectionBar() : v.noAdd ? '' : `<button class="fab" type="button" data-action="add" aria-label="Nueva tarea">${icons.plus}</button>`}`;
  if (r.name === 'home') {
    const s = $('#search') as HTMLInputElement;
    s.value = q;
    if (q) renderSearch(q);
    if (searchFocused) s.focus();
  }
  window.scrollTo(0, scroll);
  autosize();
  setupSortables();
  updateBadge();
}

function renderSearch(q: string) {
  const res = M.search(store.data, q);
  $('#home-lists').hidden = !!q.trim();
  const lists =
    res.projects.map((p) => projectRow(p)).join('') +
    res.areas.map((a) => `<a class="nav" href="#area/${a.id}"><span class="nav-icon" style="color:var(--teal)">${icons.cube}</span><span class="nav-label">${esc(a.title)}</span></a>`).join('') +
    res.tags.map((g) => `<a class="nav" href="#tag/${encodeURIComponent(g)}"><span class="nav-icon">${icons.tag}</span><span class="nav-label">${esc(g)}</span></a>`).join('');
  $('#search-results').innerHTML = q.trim()
    ? (lists ? `<nav class="group">${lists}</nav>` : '') + (list(res.tasks, { project: true, date: true }) || (lists ? '' : empty(icons.search, 'Sin resultados.')))
    : '';
}

function autosize() {
  $$<HTMLTextAreaElement>('textarea').forEach((t) => {
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  });
}

function updateBadge() {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (!nav.setAppBadge || localStorage.getItem('hecho:badge') === 'off') { nav.clearAppBadge?.().catch(() => {}); return; }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const t = M.todayView(store.data, today());
  const n = t.day.length + t.evening.length;
  (n ? nav.setAppBadge(n) : nav.clearAppBadge!()).catch(() => {});
}

// ---------- Arrastrar para ordenar ----------

let sortables: Sortable[] = [];

function setupSortables() {
  sortables.forEach((s) => s.destroy());
  sortables = [];
  const common: Sortable.Options = {
    animation: 160,
    delay: 280,
    delayOnTouchOnly: true,
    touchStartThreshold: 6,
    forceFallback: true,
    fallbackTolerance: 4,
    ghostClass: 'drag-ghost',
    chosenClass: 'drag-chosen',
    dragClass: 'drag-active',
    filter: '.check',
    preventOnFilter: false,
    onStart: () => document.body.classList.add('dragging'),
  };
  for (const ul of $$('ul.tasks[data-sort]')) {
    sortables.push(Sortable.create(ul, {
      ...common,
      group: 'tasks',
      onEnd: (e) => { document.body.classList.remove('dragging'); onTaskDrop(e); },
    }));
  }
  for (const box of $$('[data-sort-projects]')) {
    sortables.push(Sortable.create(box, {
      ...common,
      group: 'projects',
      draggable: '.proj',
      onEnd: (e) => { document.body.classList.remove('dragging'); onProjectDrop(e); },
    }));
  }
}

/** Nuevo valor de orden entre los vecinos del elemento soltado. */
function between(el: Element, value: (id: string) => number | undefined): number {
  const prev = el.previousElementSibling as HTMLElement | null;
  const next = el.nextElementSibling as HTMLElement | null;
  const p = prev?.dataset.id ? value(prev.dataset.id) : undefined;
  const n = next?.dataset.id ? value(next.dataset.id) : undefined;
  if (p !== undefined && n !== undefined) return (p + n) / 2;
  if (p !== undefined) return p + 1000;
  if (n !== undefined) return n - 1000;
  return Date.now();
}

function onTaskDrop(e: Sortable.SortableEvent) {
  const id = (e.item as HTMLElement).dataset.id;
  const ctx = (e.to as HTMLElement).dataset.sort ?? '';
  const from = (e.from as HTMLElement).dataset.sort ?? '';
  if (!id || (e.from === e.to && e.oldIndex === e.newIndex)) return;
  const inToday = ctx.startsWith('today:');
  const orderOf = (x: string) => { const t = findTask(x); return t ? (inToday ? t.todayOrder ?? t.order : t.order) : undefined; };
  const value = between(e.item, orderOf);
  store.update(() => {
    const t = findTask(id);
    if (!t) return;
    if (inToday) t.todayOrder = value; else t.order = value;
    if (ctx === 'today:evening') t.evening = true;
    if (ctx === 'today:day') t.evening = false;
    if (inToday && from !== ctx && (!t.start || t.start > today())) t.start = today();
    if (ctx.startsWith('project:')) {
      const [, pid, hid] = ctx.split(':');
      t.projectId = pid;
      t.headingId = hid || null;
    }
    if (ctx.startsWith('date:')) t.start = ctx.slice(5);
  });
}

function onProjectDrop(e: Sortable.SortableEvent) {
  const id = (e.item as HTMLElement).dataset.id;
  const p = findProject(id);
  if (!p || (e.from === e.to && e.oldIndex === e.newIndex)) return;
  const area = (e.to as HTMLElement).dataset.sortProjects || null;
  const value = between(e.item, (x) => findProject(x)?.order);
  store.update(() => { p.order = value; p.areaId = area; });
}

// ---------- Deslizar (swipe) ----------

function setupSwipe() {
  let start: { x: number; y: number; li: HTMLElement } | null = null;
  let mode: 'none' | 'swipe' | 'scroll' = 'none';
  let dx = 0;
  const inner = () => start!.li.querySelector<HTMLElement>('.task-inner')!;

  document.addEventListener('touchstart', (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('#app li.task[data-id]');
    if (!li || e.touches.length !== 1 || document.body.classList.contains('dragging')) { start = null; return; }
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY, li };
    mode = 'none';
    dx = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!start || document.body.classList.contains('dragging')) return;
    const x = e.touches[0].clientX - start.x;
    const y = e.touches[0].clientY - start.y;
    if (mode === 'none') {
      if (Math.abs(x) > 10 && Math.abs(x) > Math.abs(y) * 1.3) mode = 'swipe';
      else if (Math.abs(y) > 10) mode = 'scroll';
    }
    if (mode !== 'swipe') return;
    e.preventDefault();
    dx = Math.max(-140, Math.min(140, x));
    inner().style.transition = 'none';
    inner().style.transform = `translateX(${dx}px)`;
    start.li.classList.toggle('sw-r', dx > 0);
    start.li.classList.toggle('sw-l', dx < 0);
    start.li.classList.toggle('sw-armed', Math.abs(dx) > 70);
  }, { passive: false });

  const end = () => {
    if (!start) return;
    const li = start.li;
    if (mode === 'swipe') {
      const el = inner();
      el.style.transition = '';
      el.style.transform = '';
      li.classList.remove('sw-r', 'sw-l', 'sw-armed');
      const id = li.dataset.id!;
      // El navegador manda un "click" justo después del gesto: se ignora solo en esa fila.
      suppressClickIn = li;
      setTimeout(() => { if (suppressClickIn === li) suppressClickIn = null; }, 400);
      if (dx > 70) toggleSelect(id);
      else if (dx < -70) openWhen([id]);
    }
    start = null;
    mode = 'none';
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}

let suppressClickIn: HTMLElement | null = null;

// ---------- Selección múltiple ----------

function toggleSelect(id: string) {
  if (selected.has(id)) selected.delete(id); else selected.add(id);
  navigator.vibrate?.(8);
  render();
}

function selectionBar(): string {
  return `<div class="selbar">
    <button type="button" class="sel-x" data-action="sel-clear" aria-label="Cancelar">${icons.x}</button>
    <span class="sel-count">${selected.size}</span>
    <button type="button" data-action="sel-when">${icons.calendar}<span>Cuándo</span></button>
    <button type="button" data-action="sel-move">${icons.move}<span>Mover</span></button>
    <button type="button" data-action="sel-done">${icons.check}<span>Hecho</span></button>
    <button type="button" data-action="sel-trash">${icons.trash}<span>Borrar</span></button>
  </div>`;
}

// ---------- Completar ----------

function toggle(id: string) {
  const t = findTask(id);
  if (!t) return;
  const nowDone = !t.done;
  let next: Task | null = null;
  store.update((d) => {
    t.done = nowDone;
    t.doneAt = nowDone ? new Date().toISOString() : null;
    if (nowDone && t.repeat) {
      next = M.spawnNext(t, today());
      if (next) { d.tasks.push(next); t.repeat = null; }
    }
  });
  if (nowDone) {
    justDone.add(id);
    navigator.vibrate?.(10);
  } else justDone.delete(id);
  render();
  const n = next as Task | null;
  if (n?.start) toast(`Se repetirá: ${M.formatDate(n.start, today())}`);
}

// ---------- Hoja inferior (sheet) ----------

const sheet = () => $<HTMLDialogElement>('#sheet');
type SheetKind = 'editor' | 'when' | 'repeat' | 'quick' | 'menu' | 'settings' | 'project' | 'other';
let sheetKind: SheetKind | null = null;

function openSheet(html: string, kind: SheetKind, cls = '') {
  const s = sheet();
  s.className = cls;
  sheetKind = kind;
  const body = $('.sheet-body', s);
  const keep = s.scrollTop;
  body.innerHTML = html;
  if (!s.open) { s.style.transform = ''; s.showModal(); } else s.scrollTop = keep;
}

function closeSheet() {
  const s = sheet();
  if (!s.open) return;
  s.close();
  editingId = null;
  sheetKind = null;
  whenState = null;
  render();
}

sheet().addEventListener('click', (e) => {
  if (e.target === sheet()) closeSheet(); // toque fuera del contenido
});
// Deslizar la hoja hacia abajo para cerrarla (si su contenido está arriba del todo).
(() => {
  const s = sheet();
  let y0 = 0, x0 = 0, t0 = 0, dy = 0, armed = false, dragging = false;
  s.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    armed = e.touches.length === 1 && s.scrollTop <= 0
      && !(e.target as Element).closest('input[type=range], .sortable-chosen, [data-nodrag]');
    dragging = false; dy = 0; y0 = t.clientY; x0 = t.clientX; t0 = e.timeStamp;
  }, { passive: true });
  s.addEventListener('touchmove', (e) => {
    if (!armed) return;
    const t = e.touches[0];
    const d = t.clientY - y0;
    if (!dragging) {
      if (Math.abs(t.clientX - x0) > Math.abs(d) || d < -4 || s.scrollTop > 0) { armed = false; return; }
      if (d < 8) return;
      dragging = true;
      (document.activeElement as HTMLElement | null)?.blur?.();
      s.style.transition = 'none';
    }
    e.preventDefault();
    dy = Math.max(0, d - 8);
    s.style.transform = `translateY(${dy}px)`;
  }, { passive: false });
  const end = (e: TouchEvent) => {
    if (!dragging) { armed = false; return; }
    dragging = armed = false;
    const fast = dy / Math.max(1, e.timeStamp - t0) > 0.5;
    s.style.transition = 'transform .2s ease-out';
    if (dy > Math.min(140, s.offsetHeight * 0.25) || (fast && dy > 30)) {
      s.style.transform = 'translateY(100%)';
      setTimeout(() => { closeSheet(); s.style.transition = ''; s.style.transform = ''; }, 190);
    } else {
      s.style.transform = '';
      setTimeout(() => { s.style.transition = ''; }, 210);
    }
  };
  s.addEventListener('touchend', end);
  s.addEventListener('touchcancel', end);
})();

sheet().addEventListener('close', () => {
  if (sheetKind) { editingId = null; sheetKind = null; whenState = null; render(); }
});

// ---------- Entrada rápida ----------

let quickDefaults: Partial<Task> = {};

function openQuickAdd(defaults?: Partial<Task>, where?: string) {
  const v = currentViewObj!;
  quickDefaults = defaults ?? { ...(v.defaults ?? {}) };
  if (tagFilter) quickDefaults.tags = [...new Set([...(quickDefaults.tags ?? []), tagFilter])];
  const label = where ?? (v.defaults && Object.keys(v.defaults).length ? v.title : 'Entrada');
  openSheet(`
    <form class="quick" data-form="quick">
      <input id="quick-input" name="q" placeholder="Nueva tarea" autocomplete="off" enterkeyhint="done" required>
      <p class="hint">Se añadirá a <b>${esc(label)}</b>. Al final puedes escribir <i>mañana</i>, <i>esta noche</i>, <i>el lunes</i>, <i>24/12</i>, <i>a las 10</i>, <i>cada lunes</i>, <i>algún día</i>, y <i>#etiquetas</i> en cualquier parte.</p>
      <div class="quick-actions">
        <button type="button" class="btn ghost" data-action="close">Cerrar</button>
        <button type="submit" class="btn primary">Añadir</button>
      </div>
    </form>`, 'quick', 'quick-sheet');
  $<HTMLInputElement>('#quick-input').focus();
}

function addQuick(text: string) {
  const p = M.parseQuick(text, today());
  if (!p.title) return;
  const defaults = { ...quickDefaults };
  const hasDate = p.start || p.someday;
  const t = M.newTask({
    ...defaults,
    title: p.title,
    tags: [...new Set([...(defaults.tags ?? []), ...p.tags])],
    ...(hasDate ? { start: p.start, evening: p.evening, someday: p.someday } : {}),
    reminderTime: p.reminderTime,
    repeat: p.repeat,
  });
  store.update((d) => d.tasks.push(t));
  const extra = [t.reminderTime && `aviso ${t.reminderTime}`, t.repeat && M.describeRepeat(t.repeat).toLowerCase()].filter(Boolean).join(', ');
  toast(`Añadida: ${p.title}${extra ? ` (${extra})` : ''}`);
}

// ---------- Editor de tarea ----------

let editingId: string | null = null;

function whenLabel(t: { start: string | null; evening?: boolean; someday: boolean }): string {
  const td = today();
  if (t.someday) return 'Algún día';
  if (!t.start) return 'Sin fecha';
  if (t.start <= td) return t.evening ? 'Esta noche' : t.start < td ? `Hoy (desde ${M.formatDate(t.start, td).toLowerCase()})` : 'Hoy';
  return M.formatDate(t.start, td) + (t.evening ? ' por la noche' : '');
}

function openEditor(id: string) {
  editingId = id;
  renderEditor();
}

function renderEditor() {
  const t = editingId && findTask(editingId);
  if (!t) return closeSheet();
  const d = store.data;
  const listValue = t.projectId ? `p:${t.projectId}` : t.areaId ? `a:${t.areaId}` : '';
  const projects = d.projects.filter((p) => !p.trashed && (!p.done || p.id === t.projectId));
  const headings = t.projectId ? d.headings.filter((h) => h.projectId === t.projectId).sort(M.byOrder) : [];
  openSheet(`
    <div class="editor">
      <div class="editor-head">
        <button class="check big${t.done ? ' on' : ''}" type="button" data-action="editor-toggle" aria-label="Completar">${icons.check}</button>
        <textarea class="ed-title" data-field="title" rows="1" placeholder="Nueva tarea">${esc(t.title)}</textarea>
      </div>
      <textarea class="ed-notes" data-field="notes" rows="2" placeholder="Notas">${esc(t.notes)}</textarea>

      <ul class="checklist">
        ${t.checklist.map((c) => `<li><button type="button" class="check small${c.done ? ' on' : ''}" data-action="cl-toggle" data-id="${c.id}" aria-label="Marcar">${icons.check}</button><input value="${esc(c.title)}" data-cl="${c.id}" placeholder="Elemento" enterkeyhint="next"><button type="button" class="x" data-action="cl-del" data-id="${c.id}" aria-label="Quitar">${icons.x}</button></li>`).join('')}
        <li><button type="button" class="link-btn" data-action="cl-add">${icons.plus} Añadir a la lista</button></li>
      </ul>

      <div class="fields">
        <button type="button" class="field" data-action="editor-when">${icons.star}<span>Cuándo</span><b class="val">${whenLabel(t)}</b></button>
        <label class="field">${icons.bell}<span>Recordatorio</span><input type="time" data-field="reminder" value="${t.reminderTime ?? ''}" ${t.someday ? 'disabled' : ''}>${t.reminderTime ? `<button type="button" class="x" data-action="clear-reminder" aria-label="Quitar recordatorio">${icons.x}</button>` : ''}</label>
        <button type="button" class="field" data-action="editor-repeat">${icons.repeat}<span>Repetir</span><b class="val">${t.repeat ? esc(M.describeRepeat(t.repeat)) : 'No'}</b></button>
        <label class="field">${icons.flag}<span>Fecha límite</span><input type="date" data-field="deadline" value="${t.deadline ?? ''}">${t.deadline ? `<button type="button" class="x" data-action="clear-deadline" aria-label="Quitar fecha límite">${icons.x}</button>` : ''}</label>
        <label class="field">${icons.inbox}<span>Lista</span>
          <select data-field="list">
            <option value="">Entrada / sin lista</option>
            ${d.areas.length ? `<optgroup label="Áreas">${d.areas.map((a) => `<option value="a:${a.id}"${listValue === `a:${a.id}` ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</optgroup>` : ''}
            ${projects.length ? `<optgroup label="Proyectos">${projects.map((p) => `<option value="p:${p.id}"${listValue === `p:${p.id}` ? ' selected' : ''}>${esc(p.title || 'Sin nombre')}</option>`).join('')}</optgroup>` : ''}
          </select>
        </label>
        ${headings.length ? `<label class="field">${icons.heading}<span>Sección</span><select data-field="heading"><option value="">Sin sección</option>${headings.map((h) => `<option value="${h.id}"${t.headingId === h.id ? ' selected' : ''}>${esc(h.title)}</option>`).join('')}</select></label>` : ''}
        <label class="field">${icons.tag}<span>Etiquetas</span><input data-field="tags" list="tag-options" value="${esc(t.tags.join(', '))}" placeholder="casa, recados" autocapitalize="none"></label>
        <datalist id="tag-options">${M.allTags(d).map((g) => `<option value="${esc([...t.tags.filter((x) => x !== g), g].join(', '))}">`).join('')}</datalist>
      </div>

      <div class="editor-tools">
        <button type="button" class="link-btn" data-action="duplicate">${icons.copy} Duplicar</button>
        <button type="button" class="link-btn" data-action="to-project">${icons.convert} Convertir en proyecto</button>
        ${'share' in navigator ? `<button type="button" class="link-btn" data-action="share-task">${icons.share} Compartir</button>` : ''}
      </div>
      <div class="editor-actions">
        ${t.trashed
          ? `<button type="button" class="btn ghost" data-action="restore">Restaurar</button><button type="button" class="btn danger" data-action="destroy">Eliminar para siempre</button>`
          : `<button type="button" class="btn ghost danger-text" data-action="trash">${icons.trash} Eliminar</button>`}
        <button type="button" class="btn primary" data-action="close">Listo</button>
      </div>
    </div>`, 'editor', 'editor-sheet');
  autosize();
}

function editTask(fn: (t: Task) => void, rerender = false) {
  const t = editingId && findTask(editingId);
  if (!t) return;
  store.update(() => fn(t));
  if (rerender) renderEditor();
}

function onEditorField(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const f = el.dataset.field;
  const v = el.value;
  switch (f) {
    case 'title': return editTask((t) => { t.title = v.replace(/\n/g, ' '); });
    case 'notes': return editTask((t) => { t.notes = v; });
    case 'tags':
      return editTask((t) => { t.tags = [...new Set(v.split(',').map((x) => x.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))]; });
    case 'deadline': return editTask((t) => { t.deadline = v || null; }, true);
    case 'reminder':
      return editTask((t) => {
        t.reminderTime = v || null;
        if (v && !t.start) t.start = today();
      }, true);
    case 'heading': return editTask((t) => { t.headingId = v || null; });
    case 'list':
      return editTask((t) => {
        t.projectId = v.startsWith('p:') ? v.slice(2) : null;
        t.areaId = v.startsWith('a:') ? v.slice(2) : null;
        t.headingId = null;
      }, true);
  }
}

// ---------- Selector "Cuándo" ----------

let whenState: { ids: string[]; back: 'editor' | null; month: string } | null = null;

function openWhen(ids: string[], back: 'editor' | null = null) {
  const first = findTask(ids[0]);
  const base = first?.start && first.start > today() ? first.start : today();
  whenState = { ids, back, month: base.slice(0, 7) + '-01' };
  renderWhen();
}

function monthGrid(month: string, sel: string | null): string {
  const td = today();
  const first = M.parseIso(month);
  const lead = (first.getDay() + 6) % 7;
  const startDay = M.addDays(month, -lead);
  const cells: string[] = [];
  for (let i = 0; i < 42; i++) {
    const d = M.addDays(startDay, i);
    const inMonth = d.slice(0, 7) === month.slice(0, 7);
    if (i >= 35 && !inMonth) break;
    const past = d < td;
    cells.push(`<button type="button" class="day${inMonth ? '' : ' out'}${d === td ? ' today' : ''}${d === sel ? ' sel' : ''}" data-action="when-date" data-id="${d}" ${past ? 'disabled' : ''}>${d === td ? icons.star : M.parseIso(d).getDate()}</button>`);
  }
  const name = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(first);
  return `<div class="cal">
    <div class="cal-head"><button type="button" data-action="cal-prev" aria-label="Mes anterior" ${month.slice(0, 7) <= td.slice(0, 7) ? 'disabled' : ''}>${icons.left}</button><span>${M.cap(name)}</span><button type="button" data-action="cal-next" aria-label="Mes siguiente">${icons.right}</button></div>
    <div class="cal-dow">${['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((x) => `<span>${x}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div>
  </div>`;
}

function renderWhen() {
  if (!whenState) return;
  const ts = whenState.ids.map(findTask).filter(Boolean) as Task[];
  if (!ts.length) return closeSheet();
  const t = ts[0];
  const single = ts.length === 1;
  const td = today();
  const weekend = M.parseIso(td).getDay() === 6 ? td : M.nextWeekday(td, 6);
  openSheet(`
    <div class="when">
      <p class="menu-title">${single ? 'Cuándo' : `Cuándo · ${ts.length} tareas`}</p>
      <div class="when-quick">
        <button type="button" data-action="when-set" data-id="today">${icons.star}<span>Hoy</span></button>
        <button type="button" data-action="when-set" data-id="evening">${icons.moon}<span>Esta noche</span></button>
        <button type="button" data-action="when-set" data-id="tomorrow">${icons.sun}<span>Mañana</span></button>
        <button type="button" data-action="when-set" data-id="weekend">${icons.sofa}<span>Fin de semana</span></button>
        <button type="button" data-action="when-set" data-id="nextweek">${icons.arrowNext}<span>Próx. semana</span></button>
        <button type="button" data-action="when-set" data-id="someday">${icons.box}<span>Algún día</span></button>
      </div>
      ${monthGrid(whenState.month, single ? t.start : null)}
      <div class="fields">
        <label class="field">${icons.bell}<span>Recordatorio</span><input type="time" data-when-time value="${single ? t.reminderTime ?? '' : ''}"></label>
        ${single ? `<button type="button" class="field" data-action="editor-repeat">${icons.repeat}<span>Repetir</span><b class="val">${t.repeat ? esc(M.describeRepeat(t.repeat)) : 'No'}</b></button>` : ''}
      </div>
      <p class="hint">Fin de semana: ${M.formatDate(weekend, td).toLowerCase()} · Próxima semana: ${M.formatDate(M.nextWeekday(td, 1), td).toLowerCase()}</p>
      <div class="quick-actions">
        <button type="button" class="btn ghost" data-action="when-set" data-id="clear">Quitar fecha</button>
        <button type="button" class="btn primary" data-action="when-done">Listo</button>
      </div>
    </div>`, 'when', 'when-sheet');
}

function applyWhen(kind: string) {
  if (!whenState) return;
  const td = today();
  const map: Record<string, { start: string | null; evening?: boolean; someday?: boolean }> = {
    today: { start: td },
    evening: { start: td, evening: true },
    tomorrow: { start: M.addDays(td, 1) },
    weekend: { start: M.parseIso(td).getDay() === 6 ? td : M.nextWeekday(td, 6) },
    nextweek: { start: M.nextWeekday(td, 1) },
    someday: { start: null, someday: true },
    clear: { start: null },
  };
  const w = map[kind] ?? { start: kind };
  setWhen(whenState.ids, w);
}

function setWhen(ids: string[], w: { start: string | null; evening?: boolean; someday?: boolean }) {
  store.update(() => {
    for (const id of ids) {
      const t = findTask(id);
      if (!t) continue;
      t.start = w.start;
      t.evening = !!w.evening;
      t.someday = !!w.someday;
      if (t.someday) t.reminderTime = null;
    }
  });
  finishWhen(w.someday ? 'Movida a Algún día' : w.start ? `Para ${M.formatDate(w.start, today()).toLowerCase()}` : 'Sin fecha');
}

function finishWhen(msg: string) {
  const back = whenState?.back;
  const n = whenState?.ids.length ?? 0;
  if (back === 'editor') { whenState = null; renderEditor(); return; }
  selected.clear();
  closeSheet();
  if (n && msg) toast(n > 1 ? `${n} tareas: ${msg.toLowerCase()}` : msg);
}

// ---------- Repetición ----------

let repeatFor: { id: string; back: 'editor' | 'when' | null } | null = null;

function openRepeat(id: string, back: 'editor' | 'when' | null) {
  repeatFor = { id, back };
  const t = findTask(id);
  if (!t) return;
  const r: M.Repeat = t.repeat ?? { freq: 'week', interval: 1, weekdays: [M.parseIso(t.start ?? today()).getDay()], mode: 'schedule' };
  const wd = [1, 2, 3, 4, 5, 6, 0];
  openSheet(`
    <form class="repeat" data-form="repeat">
      <p class="menu-title">Repetir</p>
      <div class="fields">
        <label class="field"><span>Cada</span><input type="number" name="interval" min="1" max="365" value="${r.interval}" inputmode="numeric" class="num"></label>
        <label class="field"><span>Unidad</span><select name="freq">
          ${(['day', 'week', 'month', 'year'] as const).map((f) => `<option value="${f}"${r.freq === f ? ' selected' : ''}>${{ day: 'día(s)', week: 'semana(s)', month: 'mes(es)', year: 'año(s)' }[f]}</option>`).join('')}
        </select></label>
        <div class="field wd ${r.freq === 'week' ? '' : 'hide'}">${wd.map((d) => `<label><input type="checkbox" name="wd" value="${d}"${r.weekdays?.includes(d) ? ' checked' : ''}><span>${'DLMXJVS'[d]}</span></label>`).join('')}</div>
        <label class="field"><span>Contar desde</span><select name="mode">
          <option value="schedule"${r.mode === 'schedule' ? ' selected' : ''}>Fechas fijas</option>
          <option value="after"${r.mode === 'after' ? ' selected' : ''}>Cuando la complete</option>
        </select></label>
      </div>
      <p class="hint">Al completarla se crea la siguiente con la misma lista, etiquetas, notas y recordatorio.</p>
      <div class="quick-actions">
        ${t.repeat ? '<button type="button" class="btn ghost danger-text" data-action="repeat-clear">Quitar</button>' : '<button type="button" class="btn ghost" data-action="repeat-back">Cancelar</button>'}
        <button type="submit" class="btn primary">Guardar</button>
      </div>
    </form>`, 'repeat', 'quick-sheet');
}

function saveRepeat(fd: FormData | null) {
  if (!repeatFor) return;
  const { id, back } = repeatFor;
  store.update(() => {
    const t = findTask(id);
    if (!t) return;
    if (!fd) { t.repeat = null; return; }
    const freq = String(fd.get('freq')) as M.Repeat['freq'];
    const weekdays = freq === 'week' ? fd.getAll('wd').map(Number) : undefined;
    t.repeat = {
      freq, interval: Math.max(1, Math.min(365, Number(fd.get('interval')) || 1)),
      ...(weekdays?.length ? { weekdays } : {}),
      mode: fd.get('mode') === 'after' ? 'after' : 'schedule',
    };
    // Una tarea que se repite necesita fecha: la primera ocurrencia (hoy si encaja), y si se
    // repite en ciertos días de la semana, su fecha debe caer en uno de ellos.
    const td = today();
    if (!t.start || t.someday) { t.someday = false; t.start = td; }
    const wd = t.repeat.weekdays;
    if (t.repeat.mode === 'schedule' && wd?.length && !wd.includes(M.parseIso(t.start).getDay())) {
      const from = t.start < td ? td : t.start;
      t.start = M.nextOccurrence({ ...t.repeat, interval: 1 }, from, from);
    }
  });
  repeatBack(back);
}

function repeatBack(back: 'editor' | 'when' | null) {
  repeatFor = null;
  if (back === 'editor') renderEditor();
  else if (back === 'when') renderWhen();
  else closeSheet();
}

// ---------- Mover ----------

function openMove(ids: string[]) {
  const d = store.data;
  const projs = d.projects.filter((p) => !p.trashed && !p.done).sort(M.byOrder);
  openSheet(`<div class="menu"><p class="menu-title">Mover ${ids.length > 1 ? `${ids.length} tareas` : ''} a…</p>
    <button type="button" class="menu-item" data-action="move-to" data-id="">${icons.inbox} Entrada</button>
    ${d.areas.map((a) => `<button type="button" class="menu-item" data-action="move-to" data-id="a:${a.id}">${icons.cube} ${esc(a.title)}</button>`).join('')}
    ${projs.map((p) => `<button type="button" class="menu-item" data-action="move-to" data-id="p:${p.id}">${progressPie(M.projectProgress(d, p.id))} ${esc(p.title || 'Sin nombre')}</button>`).join('')}
    <button type="button" class="menu-item cancel" data-action="close">Cancelar</button></div>`, 'menu');
}

// ---------- Proyecto ----------

function openProjectEditor(pid: string) {
  const p = findProject(pid);
  if (!p) return;
  const w = p.someday ? 'someday' : p.start ? (p.start <= today() ? 'today' : 'date') : 'none';
  openSheet(`
    <div class="editor">
      <textarea class="ed-title" data-pfield="title" rows="1" placeholder="Nombre del proyecto">${esc(p.title)}</textarea>
      <div class="fields">
        <label class="field">${icons.star}<span>Cuándo</span>
          <select data-pfield="when">
            <option value="none"${w === 'none' ? ' selected' : ''}>Cuando sea</option>
            <option value="today"${w === 'today' ? ' selected' : ''}>Hoy</option>
            <option value="date"${w === 'date' ? ' selected' : ''}>Elegir fecha…</option>
            <option value="someday"${w === 'someday' ? ' selected' : ''}>Algún día</option>
          </select>
        </label>
        ${w === 'date' ? `<label class="field">${icons.calendar}<span>Empieza</span><input type="date" data-pfield="start" value="${p.start ?? ''}"></label>` : ''}
        <label class="field">${icons.flag}<span>Fecha límite</span><input type="date" data-pfield="deadline" value="${p.deadline ?? ''}"></label>
        <label class="field">${icons.cube}<span>Área</span><select data-pfield="area"><option value="">Sin área</option>${store.data.areas.map((a) => `<option value="${a.id}"${p.areaId === a.id ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</select></label>
        <label class="field">${icons.tag}<span>Etiquetas</span><input data-pfield="tags" value="${esc(p.tags.join(', '))}" placeholder="trabajo" autocapitalize="none"></label>
      </div>
      <p class="hint">Un proyecto en <b>Algún día</b> o con fecha futura oculta sus tareas de Cuando sea hasta que llegue su momento.</p>
      <div class="editor-actions"><span></span><button type="button" class="btn primary" data-action="close">Listo</button></div>
    </div>`, 'project', 'editor-sheet');
  autosize();
}

function onProjectField(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  const p = findProject(route().id);
  if (!p) return;
  const v = el.value;
  const f = el.dataset.pfield;
  store.update(() => {
    if (f === 'title') p.title = v.replace(/\n/g, ' ');
    if (f === 'deadline') p.deadline = v || null;
    if (f === 'start') p.start = v || null;
    if (f === 'area') p.areaId = v || null;
    if (f === 'tags') p.tags = [...new Set(v.split(',').map((x) => x.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))];
    if (f === 'when') {
      p.someday = v === 'someday';
      p.start = v === 'today' ? today() : v === 'date' ? p.start && p.start > today() ? p.start : M.addDays(today(), 7) : null;
    }
  });
  if (f === 'when') openProjectEditor(p.id);
}

function convertToProject(id: string) {
  const t = findTask(id);
  if (!t) return;
  const p = M.newProject({ title: t.title, notes: t.notes, areaId: t.areaId, tags: [...t.tags], deadline: t.deadline, start: t.start, someday: t.someday });
  store.update((d) => {
    d.projects.push(p);
    t.checklist.forEach((c, i) => d.tasks.push(M.newTask({ title: c.title, done: c.done, doneAt: c.done ? new Date().toISOString() : null, projectId: p.id, order: Date.now() + i })));
    d.tasks = d.tasks.filter((x) => x.id !== id);
  });
  closeSheet();
  location.hash = `project/${p.id}`;
  toast('Convertida en proyecto');
}

// ---------- Ajustes ----------

let pairCode: { code: string; until: number } | null = null;
let shortcutKey: string | null = null;
let devices: { id: string; name: string; last_seen: number }[] | null = null;
let pushOn: boolean | null = null;

async function openSettings() {
  renderSettings();
  if (S.isLinked()) {
    S.listDevices().then((r) => { devices = r.devices; if (sheetKind === 'settings') renderSettings(); }).catch(() => {});
    S.pushEnabled().then((on) => { pushOn = on; if (sheetKind === 'settings') renderSettings(); }).catch(() => {});
  }
}

function renderSettings() {
  const d = store.data;
  const linked = S.isLinked();
  const st = S.state;
  const standalone = S.isStandalone();
  const badgeOn = localStorage.getItem('hecho:badge') !== 'off';
  const syncSection = linked
    ? `<p class="status-line">${icons.cloud} ${st.status === 'syncing' ? 'Sincronizando…' : st.status === 'error' ? `Error: ${esc(st.error)}` : st.status === 'offline' ? 'Sin conexión: se sincronizará al volver.' : `Sincronizado ${st.lastSync ? timeAgo(st.lastSync) : ''}`}${store.pendingCount ? ` · ${store.pendingCount} cambios pendientes` : ''}</p>
       <button type="button" class="btn ghost wide" data-action="sync-now">${icons.refresh} Sincronizar ahora</button>
       ${pairCode && pairCode.until > Date.now()
          ? `<div class="pair-code"><p>En el otro dispositivo, abre Ajustes → <b>Vincular con un código</b> y escribe:</p><b class="code">${pairCode.code.slice(0, 3)} ${pairCode.code.slice(3)}</b><p class="hint">Caduca en 10 minutos y solo sirve una vez.</p></div>`
          : `<button type="button" class="btn ghost wide" data-action="pair-start">${icons.phone} Vincular otro dispositivo</button>`}
       ${devices ? `<ul class="devices">${devices.map((x) => `<li><span>${esc(x.name || 'Dispositivo')}${x.id === S.deviceId() ? ' <i>(este)</i>' : ''}<small>Activo ${timeAgo(x.last_seen)}</small></span>${x.id === S.deviceId() ? '' : `<button type="button" class="x" data-action="revoke" data-id="${x.id}" aria-label="Desvincular">${icons.trash}</button>`}</li>`).join('')}</ul>` : ''}
       <button type="button" class="btn ghost wide danger-text" data-action="unlink">Desvincular este dispositivo</button>`
    : `<p class="hint">Guarda tus tareas en tu servidor y úsalas en varios dispositivos (iPhone, ordenador…). También hace falta para las notificaciones y los calendarios.</p>
       <button type="button" class="btn primary wide" data-action="register">${icons.cloud} Activar (es mi primer dispositivo)</button>
       <form class="quick pair-form" data-form="pair">
         <input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="Código de 6 cifras" maxlength="7">
         <label class="check-line"><input type="checkbox" name="keep"> Conservar también las tareas que hay en este dispositivo</label>
         <button type="submit" class="btn ghost wide">${icons.phone} Vincular con un código</button>
       </form>`;

  const pushSection = !linked
    ? '<p class="hint">Activa primero la sincronización.</p>'
    : !standalone && /iPhone|iPad/.test(navigator.userAgent)
      ? '<p class="hint">En iPhone, las notificaciones solo funcionan con la app añadida a la pantalla de inicio (Compartir → Añadir a pantalla de inicio). Ábrela desde el icono y vuelve aquí.</p>'
      : pushOn
        ? `<p class="status-line">${icons.bell} Activadas en este dispositivo.</p>
           <button type="button" class="btn ghost wide" data-action="push-test">Enviar notificación de prueba</button>
           <button type="button" class="btn ghost wide danger-text" data-action="push-off">Desactivar en este dispositivo</button>`
        : `<p class="hint">Recibe un aviso a la hora del recordatorio de cada tarea, aunque la app esté cerrada.</p>
           <button type="button" class="btn primary wide" data-action="push-on">${icons.bell} Activar notificaciones</button>`;

  const cals = d.settings.calendars;
  const calSection = !linked
    ? '<p class="hint">Activa primero la sincronización.</p>'
    : `${cals.length ? `<ul class="devices">${cals.map((c) => `<li><span><i class="ev-dot" style="background:${esc(c.color)}"></i> ${esc(c.name)}</span><button type="button" class="x" data-action="cal-del" data-id="${c.id}" aria-label="Quitar">${icons.trash}</button></li>`).join('')}</ul>` : ''}
       <form class="quick" data-form="cal">
         <input name="name" placeholder="Nombre (p. ej. Personal)" required>
         <input name="url" placeholder="Dirección del calendario (webcal:// o https://…ics)" required autocapitalize="none" inputmode="url">
         <button type="submit" class="btn ghost wide">${icons.calendar} Añadir calendario</button>
       </form>
       <details class="howto"><summary>¿Dónde consigo la dirección?</summary>
         <p><b>iCloud (app Calendario):</b> en calendario.icloud.com o en el Mac, comparte el calendario como <i>Calendario público</i> y copia el enlace webcal://.</p>
         <p><b>Google Calendar:</b> en calendar.google.com → Configuración del calendario → <i>Dirección secreta en formato iCal</i>.</p>
         <p><b>Outlook:</b> Configuración → Calendario → Calendarios compartidos → <i>Publicar un calendario</i> → enlace ICS.</p>
         <p>Los eventos se ven en Hoy y Próximas (solo lectura) y se actualizan cada 30 minutos.</p>
       </details>`;

  const shortcutSection = !linked
    ? '<p class="hint">Activa primero la sincronización.</p>'
    : shortcutKey
      ? `<p class="hint">Copia estos dos datos en el atajo. <b>La clave no se volverá a mostrar</b>; si la pierdes, crea otra y desvincula la vieja en Dispositivos.</p>
         <label class="copy-row"><span>Dirección</span><input readonly value="${S.API_URL}/api/tasks"><button type="button" class="x" data-action="copy" aria-label="Copiar">${icons.copy}</button></label>
         <label class="copy-row"><span>Cabecera Authorization</span><input readonly value="Bearer ${esc(shortcutKey)}"><button type="button" class="x" data-action="copy" aria-label="Copiar">${icons.copy}</button></label>
         ${shortcutHowto()}`
      : `<p class="hint">Añade tareas con Siri («Oye Siri, añadir a Hecho»), desde la hoja de Compartir de cualquier app o con un botón en la pantalla de inicio.</p>
         <button type="button" class="btn ghost wide" data-action="shortcut-key">${icons.key} Crear clave para Atajos</button>
         ${shortcutHowto()}`;

  // Al repintar (p. ej. cuando termina de cargar la lista de dispositivos) se conserva lo escrito.
  const typed = sheetKind === 'settings'
    ? $$<HTMLInputElement>('#sheet form input[name]').map((i) => [`${i.form?.dataset.form}:${i.name}`, i.type === 'checkbox' ? String(i.checked) : i.value] as const)
    : [];
  const focused = (document.activeElement as HTMLInputElement | null)?.name;
  openSheet(`
    <div class="settings">
      <h2>Ajustes</h2>
      <section><h3>${icons.cloud} Sincronización</h3>${syncSection}</section>
      <section><h3>${icons.bell} Notificaciones</h3>${pushSection}
        <label class="check-line"><input type="checkbox" data-setting="badge"${badgeOn ? ' checked' : ''}> Mostrar en el icono el número de tareas de Hoy</label></section>
      <section><h3>${icons.calendar} Calendarios</h3>${calSection}</section>
      <section><h3>${icons.key} Atajos y Siri</h3>${shortcutSection}</section>
      <section><h3>${icons.download} Copia de seguridad</h3>
        <p class="stats">${d.tasks.filter((t) => !t.trashed && !t.done).length} pendientes · ${d.tasks.filter((t) => t.done).length} completadas · ${d.projects.length} proyectos · ${d.areas.length} áreas</p>
        <button type="button" class="btn ghost wide" data-action="export">${icons.download} Exportar copia (JSON)</button>
        <label class="btn ghost wide">${icons.upload} Importar copia<input type="file" accept="application/json,.json" data-action="import" hidden></label>
        <button type="button" class="btn ghost wide danger-text" data-action="purge-logbook">Vaciar el Registro</button>
      </section>
      <p class="hint center">Atajos de teclado: <b>N</b> nueva tarea · <b>/</b> buscar · <b>Esc</b> cerrar</p>
      <button type="button" class="btn primary wide" data-action="close">Cerrar</button>
    </div>`, 'settings', 'quick-sheet settings-sheet');
  for (const [key, v] of typed) {
    const [form, name] = key.split(':');
    const el = $<HTMLInputElement>(`#sheet form[data-form="${form}"] input[name="${name}"]`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v === 'true'; else el.value = v;
    if (name === focused) el.focus();
  }
}

function shortcutHowto(): string {
  return `<details class="howto"><summary>Cómo crear el atajo (2 minutos)</summary>
    <ol>
      <li>Abre la app <b>Atajos</b> → <b>+</b> → ponle de nombre <b>Añadir a Hecho</b>.</li>
      <li>Añade la acción <b>Pedir entrada</b> (texto) con la pregunta «¿Qué tarea?».</li>
      <li>Añade <b>Obtener contenido de URL</b>: pega la Dirección; método <b>POST</b>; en Cabeceras añade <b>Authorization</b> con el valor de arriba; Cuerpo <b>JSON</b> con un campo <b>text</b> = <i>Entrada proporcionada</i>.</li>
      <li>Opcional: añade <b>Obtener valor del diccionario</b> «message» y <b>Mostrar notificación</b> para ver la confirmación.</li>
      <li>En los ajustes del atajo activa <b>Mostrar en la hoja de compartir</b> (y usa <i>Entrada del atajo</i> en lugar de <i>Pedir entrada</i>) para enviar texto o enlaces desde otras apps.</li>
    </ol>
    <p>Luego di «Oye Siri, Añadir a Hecho». Entiende lo mismo que el botón +: «Llamar a Ana mañana a las 10 #trabajo».</p>
  </details>`;
}

async function withBusy(btn: HTMLElement | null, fn: () => Promise<void>) {
  if (btn) btn.setAttribute('disabled', '');
  try {
    await fn();
  } catch (e) {
    alert((e as Error).message);
  } finally {
    btn?.removeAttribute('disabled');
  }
}

function exportData() {
  const blob = new Blob([JSON.stringify(store.data, null, 2)], { type: 'application/json' });
  const file = new File([blob], `hecho-${today()}.json`, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file], title: 'Copia de Hecho' }).catch(() => {});
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}

async function importData(input: HTMLInputElement) {
  const f = input.files?.[0];
  if (!f) return;
  try {
    const parsed = JSON.parse(await f.text());
    if (!M.isData(parsed)) throw new Error('El archivo no es una copia de Hecho.');
    if (!confirm(`¿Sustituir todos tus datos por los de la copia (${parsed.tasks.length} tareas)?${S.isLinked() ? ' También se cambiarán en tus otros dispositivos.' : ''}`)) return;
    store.replace(parsed);
    closeSheet();
    toast('Copia importada');
  } catch (e) {
    alert('No se pudo importar: ' + (e as Error).message);
  }
}

// ---------- Acciones de listas ----------

function showMenu() {
  const v = currentViewObj;
  if (!v?.menu) return;
  openSheet(`
    <div class="menu">
      ${v.menu.map((m) => `<button type="button" class="menu-item${m.danger ? ' danger' : ''}" data-action="${m.action}">${m.label}</button>`).join('')}
      <button type="button" class="menu-item cancel" data-action="close">Cancelar</button>
    </div>`, 'menu');
}

function headingMenu(hid: string) {
  const h = store.data.headings.find((x) => x.id === hid);
  if (!h) return;
  openSheet(`
    <div class="menu"><p class="menu-title">${esc(h.title)}</p>
      <button type="button" class="menu-item" data-action="heading-add-task" data-id="${hid}">Añadir tarea a esta sección</button>
      <button type="button" class="menu-item" data-action="heading-rename" data-id="${hid}">Renombrar</button>
      <button type="button" class="menu-item" data-action="heading-up" data-id="${hid}">Subir</button>
      <button type="button" class="menu-item" data-action="heading-down" data-id="${hid}">Bajar</button>
      <button type="button" class="menu-item danger" data-action="heading-delete" data-id="${hid}">Eliminar sección (las tareas se quedan)</button>
      <button type="button" class="menu-item cancel" data-action="close">Cancelar</button>
    </div>`, 'menu');
}

// Nueva lista (proyecto o área)
function openNewList() {
  const d = store.data;
  openSheet(`
    <form class="quick" data-form="new-list">
      <div class="segmented">
        <label><input type="radio" name="kind" value="project" checked><span>${icons.pieIcon} Proyecto</span></label>
        <label><input type="radio" name="kind" value="area"><span>${icons.cube} Área</span></label>
      </div>
      <input name="title" placeholder="Nombre" autocomplete="off" required>
      ${d.areas.length ? `<select name="area"><option value="">Sin área</option>${d.areas.map((a) => `<option value="${a.id}">${esc(a.title)}</option>`).join('')}</select>` : ''}
      <p class="hint">Un <b>proyecto</b> es un objetivo con final (Mudanza, Viaje a Roma). Un <b>área</b> es un ámbito sin final (Casa, Trabajo, Salud) que agrupa proyectos.</p>
      <div class="quick-actions">
        <button type="button" class="btn ghost" data-action="close">Cancelar</button>
        <button type="submit" class="btn primary">Crear</button>
      </div>
    </form>`, 'other', 'quick-sheet');
  $<HTMLInputElement>('input[name=title]', sheet()).focus();
}

type Handler = (el: HTMLElement, id?: string) => void | Promise<void>;

const actions: Record<string, Handler> = {
  toggle: (_el, id) => toggle(id!),
  edit: (_el, id) => {
    if (selected.size) return toggleSelect(id!);
    openEditor(id!);
  },
  add: () => openQuickAdd(),
  menu: () => showMenu(),
  close: () => closeSheet(),
  'new-list': () => openNewList(),
  settings: () => void openSettings(),
  'tag-filter': (_el, id) => { tagFilter = id || null; render(); },

  // Selección
  'sel-clear': () => { selected.clear(); render(); },
  'sel-when': () => openWhen([...selected]),
  'sel-move': () => openMove([...selected]),
  'sel-done': () => {
    const ids = [...selected];
    selected.clear();
    ids.forEach((id) => { const t = findTask(id); if (t && !t.done) toggle(id); });
    toast(`${ids.length} completadas`);
  },
  'sel-trash': () => {
    const ids = [...selected];
    selected.clear();
    store.update(() => ids.forEach((id) => { const t = findTask(id); if (t) t.trashed = true; }));
    toast(`${ids.length} a la papelera`, () => store.update(() => ids.forEach((id) => { const t = findTask(id); if (t) t.trashed = false; })));
  },
  'move-to': (_el, v) => {
    const ids = whenState?.ids ?? (editingId ? [editingId] : [...selected]);
    store.update(() => ids.forEach((id) => {
      const t = findTask(id);
      if (!t) return;
      t.projectId = v?.startsWith('p:') ? v.slice(2) : null;
      t.areaId = v?.startsWith('a:') ? v.slice(2) : null;
      t.headingId = null;
    }));
    selected.clear();
    closeSheet();
    toast(ids.length > 1 ? `${ids.length} tareas movidas` : 'Tarea movida');
  },

  // Cuándo
  'editor-when': () => openWhen([editingId!], 'editor'),
  'when-set': (_el, id) => applyWhen(id!),
  'when-date': (_el, id) => applyWhen(id!),
  'when-done': () => finishWhen(''),
  'cal-prev': () => { if (whenState) { whenState.month = M.addMonths(whenState.month, -1); renderWhen(); } },
  'cal-next': () => { if (whenState) { whenState.month = M.addMonths(whenState.month, 1); renderWhen(); } },
  'editor-repeat': () => {
    const id = editingId ?? whenState?.ids[0];
    if (id) openRepeat(id, sheetKind === 'when' ? 'when' : 'editor');
  },
  'repeat-clear': () => saveRepeat(null),
  'repeat-back': () => repeatBack(repeatFor?.back ?? null),

  // Editor
  'editor-toggle': () => { toggle(editingId!); renderEditor(); },
  'cl-add': () => {
    editTask((t) => t.checklist.push({ id: M.uid(), title: '', done: false }), true);
    $<HTMLInputElement>('.checklist li:nth-last-child(2) input')?.focus();
  },
  'cl-toggle': (_el, id) => editTask((t) => { const c = t.checklist.find((x) => x.id === id); if (c) c.done = !c.done; }, true),
  'cl-del': (_el, id) => editTask((t) => { t.checklist = t.checklist.filter((x) => x.id !== id); }, true),
  'clear-deadline': () => editTask((t) => { t.deadline = null; }, true),
  'clear-reminder': () => editTask((t) => { t.reminderTime = null; }, true),
  duplicate: () => {
    const t = findTask(editingId!);
    if (!t) return;
    const copy = M.newTask({ ...JSON.parse(JSON.stringify(t)), id: M.uid(), done: false, doneAt: null, order: t.order + 0.5, createdAt: new Date().toISOString() });
    copy.checklist = copy.checklist.map((c) => ({ ...c, id: M.uid() }));
    store.update((d) => d.tasks.push(copy));
    editingId = copy.id;
    renderEditor();
    toast('Duplicada');
  },
  'to-project': () => convertToProject(editingId!),
  'share-task': () => {
    const t = findTask(editingId!);
    if (!t) return;
    const text = [t.title, t.notes, ...t.checklist.map((c) => `${c.done ? '✓' : '•'} ${c.title}`)].filter(Boolean).join('\n');
    navigator.share?.({ text }).catch(() => {});
  },
  trash: () => {
    const t = findTask(editingId!);
    if (!t) return;
    store.update(() => { t.trashed = true; });
    closeSheet();
    toast('Movida a la papelera', () => store.update(() => { t.trashed = false; }));
  },
  restore: () => { editTask((t) => { t.trashed = false; }); closeSheet(); },
  destroy: () => {
    const tid = editingId;
    store.update((d) => { d.tasks = d.tasks.filter((t) => t.id !== tid); });
    closeSheet();
  },

  // Proyectos y áreas
  'edit-project': () => { const p = findProject(route().id); if (p) openProjectEditor(p.id); },
  'add-heading': () => {
    const p = findProject(route().id);
    const name = p && prompt('Nombre de la sección');
    closeSheet();
    if (p && name?.trim()) store.update((d) => d.headings.push({ id: M.uid(), updatedAt: 0, projectId: p.id, title: name.trim(), order: Date.now() }));
  },
  'heading-menu': (_el, id) => headingMenu(id!),
  'heading-add-task': (_el, id) => {
    const h = store.data.headings.find((x) => x.id === id);
    if (h) openQuickAdd({ projectId: h.projectId, headingId: h.id }, h.title);
  },
  'heading-rename': (_el, id) => {
    const h = store.data.headings.find((x) => x.id === id);
    const name = h && prompt('Nombre de la sección', h.title);
    closeSheet();
    if (h && name?.trim()) store.update(() => { h.title = name.trim(); });
  },
  'heading-up': (_el, id) => moveHeading(id!, -1),
  'heading-down': (_el, id) => moveHeading(id!, 1),
  'heading-delete': (_el, id) => {
    closeSheet();
    store.update((d) => {
      d.headings = d.headings.filter((h) => h.id !== id);
      d.tasks.forEach((t) => { if (t.headingId === id) t.headingId = null; });
    });
  },
  'complete-project': () => {
    const p = findProject(route().id);
    closeSheet();
    if (!p || !confirm('¿Completar el proyecto? Sus tareas pendientes también se marcarán como hechas.')) return;
    store.update((d) => {
      const now = new Date().toISOString();
      p.done = true; p.doneAt = now;
      d.tasks.forEach((t) => { if (t.projectId === p.id && !t.done && !t.trashed) { t.done = true; t.doneAt = now; } });
    });
    location.hash = '';
    toast('Proyecto completado');
  },
  'reopen-project': () => { const p = findProject(route().id); closeSheet(); if (p) store.update(() => { p.done = false; p.doneAt = null; }); },
  'delete-project': () => {
    const p = findProject(route().id);
    closeSheet();
    if (!p || !confirm('¿Mover el proyecto y sus tareas a la papelera?')) return;
    store.update((d) => {
      p.trashed = true;
      d.tasks.forEach((t) => { if (t.projectId === p.id) t.trashed = true; });
    });
    location.hash = '';
  },
  'restore-project': (_el, id) => {
    const pr = findProject(id);
    if (pr) store.update((d) => {
      pr.trashed = false;
      d.tasks.forEach((t) => { if (t.projectId === pr.id) t.trashed = false; });
    });
  },
  'rename-area': () => {
    const a = store.data.areas.find((x) => x.id === route().id);
    closeSheet();
    const name = a && prompt('Nombre del área', a.title);
    if (a && name?.trim()) store.update(() => { a.title = name.trim(); });
  },
  'delete-area': () => {
    const a = store.data.areas.find((x) => x.id === route().id);
    closeSheet();
    if (!a || !confirm('¿Eliminar el área? Sus proyectos y tareas se conservan, pero quedarán sin área.')) return;
    store.update((d) => {
      d.areas = d.areas.filter((x) => x.id !== a.id);
      d.projects.forEach((x) => { if (x.areaId === a.id) x.areaId = null; });
      d.tasks.forEach((x) => { if (x.areaId === a.id) x.areaId = null; });
    });
    location.hash = '';
  },
  'empty-trash': () => {
    closeSheet();
    if (!confirm('¿Eliminar para siempre todo lo que hay en la papelera?')) return;
    store.update((d) => {
      const gone = new Set(d.projects.filter((x) => x.trashed).map((x) => x.id));
      d.tasks = d.tasks.filter((t) => !t.trashed && !(t.projectId && gone.has(t.projectId)));
      d.projects = d.projects.filter((x) => !x.trashed);
      d.headings = d.headings.filter((h) => !gone.has(h.projectId));
    });
  },

  // Etiquetas
  'rename-tag': () => {
    const old = route().id!;
    closeSheet();
    const name = prompt('Nuevo nombre', old)?.trim().replace(/^#/, '').toLowerCase();
    if (!name || name === old) return;
    store.update((d) => {
      const swap = (tags: string[]) => [...new Set(tags.map((g) => (g === old ? name : g)))];
      d.tasks.forEach((t) => { if (t.tags.includes(old)) t.tags = swap(t.tags); });
      d.projects.forEach((p) => { if (p.tags.includes(old)) p.tags = swap(p.tags); });
      d.tags.forEach((m) => { if (m.name === old) m.name = name; if (m.parent === old) m.parent = name; });
    });
    location.hash = `tag/${encodeURIComponent(name)}`;
  },
  'tag-parent': () => {
    const g = route().id!;
    const others = M.allTags(store.data).filter((x) => x !== g && !M.tagFamily(store.data, g).has(x));
    openSheet(`<div class="menu"><p class="menu-title">Poner «${esc(g)}» dentro de…</p>
      <button type="button" class="menu-item" data-action="set-tag-parent" data-id="">Ninguna (nivel superior)</button>
      ${others.map((o) => `<button type="button" class="menu-item" data-action="set-tag-parent" data-id="${esc(o)}">${esc(o)}</button>`).join('')}
      <button type="button" class="menu-item cancel" data-action="close">Cancelar</button></div>`, 'menu');
  },
  'set-tag-parent': (_el, parent) => {
    const g = route().id!;
    store.update((d) => {
      let m = d.tags.find((x) => x.name === g);
      if (!m) { m = { id: M.uid(), updatedAt: 0, name: g, parent: null }; d.tags.push(m); }
      m.parent = parent || null;
    });
    closeSheet();
  },
  'delete-tag': () => {
    const g = route().id!;
    closeSheet();
    if (!confirm(`¿Quitar la etiqueta «${g}» de todas las tareas?`)) return;
    store.update((d) => {
      d.tasks.forEach((t) => { if (t.tags.includes(g)) t.tags = t.tags.filter((x) => x !== g); });
      d.projects.forEach((p) => { if (p.tags.includes(g)) p.tags = p.tags.filter((x) => x !== g); });
      d.tags = d.tags.filter((m) => m.name !== g).map((m) => (m.parent === g ? { ...m, parent: null } : m));
    });
    location.hash = '';
  },

  // Ajustes
  export: () => exportData(),
  'purge-logbook': () => {
    if (!confirm('¿Eliminar para siempre todas las tareas completadas?')) return;
    store.update((d) => { d.tasks = d.tasks.filter((t) => !t.done); });
    closeSheet();
  },
  register: (el) => withBusy(el, async () => {
    await S.register();
    toast('Sincronización activada');
    renderSettings();
  }),
  'sync-now': (el) => withBusy(el, async () => { await S.syncNow(); await reloadCalendars(true); renderSettings(); }),
  'pair-start': (el) => withBusy(el, async () => {
    pairCode = { code: await S.startPairing(), until: Date.now() + 10 * 60_000 };
    renderSettings();
  }),
  revoke: (el, id) => withBusy(el, async () => {
    if (!confirm('¿Desvincular ese dispositivo? Dejará de sincronizar.')) return;
    await S.revokeDevice(id!);
    devices = devices?.filter((x) => x.id !== id) ?? null;
    renderSettings();
  }),
  unlink: (el) => withBusy(el, async () => {
    if (!confirm('¿Desvincular este dispositivo? Las tareas se quedan aquí, pero dejarán de sincronizarse.')) return;
    await S.unlink();
    devices = null; pushOn = null;
    renderSettings();
  }),
  'push-on': (el) => withBusy(el, async () => {
    await S.enablePush();
    pushOn = true;
    renderSettings();
    toast('Notificaciones activadas');
  }),
  'push-off': (el) => withBusy(el, async () => { await S.unsubscribePush(); pushOn = false; renderSettings(); }),
  'push-test': (el) => withBusy(el, async () => {
    const r = await S.testPush();
    toast(r.sent ? `Enviada a ${r.sent} dispositivo${r.sent > 1 ? 's' : ''}` : 'No hay dispositivos con notificaciones');
  }),
  'shortcut-key': (el) => withBusy(el, async () => { shortcutKey = await S.createShortcutKey(); renderSettings(); }),
  copy: (el) => {
    const input = el.parentElement?.querySelector('input');
    if (!input) return;
    navigator.clipboard?.writeText(input.value).then(() => toast('Copiado'), () => { input.select(); });
  },
  'cal-del': (_el, id) => {
    store.update((d) => { d.settings.calendars = d.settings.calendars.filter((c) => c.id !== id); });
    void reloadCalendars(true);
    renderSettings();
  },
};

function moveHeading(id: string, dir: number) {
  const h = store.data.headings.find((x) => x.id === id);
  if (!h) return;
  const sibs = store.data.headings.filter((x) => x.projectId === h.projectId).sort(M.byOrder);
  const i = sibs.indexOf(h);
  const j = i + dir;
  closeSheet();
  if (j < 0 || j >= sibs.length) return;
  store.update(() => { const o = sibs[j].order; sibs[j].order = h.order; h.order = o; });
}

// ---------- Eventos ----------

document.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (suppressClickIn?.contains(target)) { suppressClickIn = null; e.preventDefault(); e.stopPropagation(); return; }
  // Cmd/Ctrl + clic selecciona varias en el ordenador.
  const taskEl = target.closest<HTMLElement>('.task-main');
  if (taskEl && (e.metaKey || e.ctrlKey)) { e.preventDefault(); toggleSelect(taskEl.dataset.id!); return; }
  const el = target.closest<HTMLElement>('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const { action, id } = el.dataset;
  const fn = action && actions[action];
  if (fn) { e.preventDefault(); void fn(el, id); }
}, true);

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'search') return renderSearch(el.value);
  if (el.dataset.projectNotes) {
    const p = findProject(el.dataset.projectNotes);
    if (p) store.update(() => { p.notes = el.value; });
    return autosize();
  }
  if (el.dataset.pfield && el.tagName !== 'SELECT' && el.type !== 'date') { onProjectField(el); autosize(); return; }
  if (!editingId || sheetKind !== 'editor') return;
  if (el.dataset.cl) {
    // Pegar varias líneas crea varios elementos.
    if (el.value.includes('\n')) return;
    return editTask((t) => { const c = t.checklist.find((x) => x.id === el.dataset.cl); if (c) c.title = el.value; });
  }
  if (el.dataset.field && el.tagName !== 'SELECT' && el.type !== 'date' && el.type !== 'time') {
    onEditorField(el);
    if (el.tagName === 'TEXTAREA') autosize();
  }
});

document.addEventListener('paste', (e) => {
  const el = e.target as HTMLInputElement;
  if (!el.dataset?.cl || !editingId) return;
  const text = e.clipboardData?.getData('text') ?? '';
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*[-*•·]\s*/, '').trim()).filter(Boolean);
  if (lines.length < 2) return;
  e.preventDefault();
  editTask((t) => {
    const i = t.checklist.findIndex((c) => c.id === el.dataset.cl);
    const first = t.checklist[i];
    first.title = (first.title + lines[0]).trim();
    t.checklist.splice(i + 1, 0, ...lines.slice(1).map((title) => ({ id: M.uid(), title, done: false })));
  }, true);
});

document.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.action === 'import') return void importData(el);
  if (el.dataset.setting === 'badge') {
    localStorage.setItem('hecho:badge', el.checked ? 'on' : 'off');
    return updateBadge();
  }
  if (el.dataset.whenTime !== undefined && whenState) {
    const v = el.value || null;
    store.update(() => whenState!.ids.forEach((id) => {
      const t = findTask(id);
      if (!t) return;
      t.reminderTime = v;
      if (v && (!t.start || t.someday)) { t.start = today(); t.someday = false; }
    }));
    return renderWhen();
  }
  if (sheetKind === 'repeat' && el.name === 'freq') {
    $('.field.wd', sheet()).classList.toggle('hide', el.value !== 'week');
    return;
  }
  if (el.dataset.pfield && (el.tagName === 'SELECT' || el.type === 'date')) return onProjectField(el);
  if (editingId && sheetKind === 'editor' && el.dataset.field && (el.tagName === 'SELECT' || el.type === 'date' || el.type === 'time')) onEditorField(el);
});

document.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  const typing = /INPUT|TEXTAREA|SELECT/.test(el.tagName);
  if (e.key === 'Escape') {
    if (sheet().open) return;
    if (selected.size) { selected.clear(); render(); }
    return;
  }
  if (!typing && !sheet().open && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); if (!currentViewObj?.noAdd) openQuickAdd(); return; }
    if (e.key === '/') { e.preventDefault(); if (route().name !== 'home') location.hash = ''; setTimeout(() => $<HTMLInputElement>('#search')?.focus(), 30); return; }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); location.hash = ''; setTimeout(() => $<HTMLInputElement>('#search')?.focus(), 30); return; }
  if (e.key !== 'Enter') return;
  if (el.classList.contains('ed-title')) { e.preventDefault(); (el as HTMLTextAreaElement).blur(); }
  if (el.dataset.cl) { e.preventDefault(); void actions['cl-add'](el); }
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  e.preventDefault();
  const fd = new FormData(form);
  const btn = form.querySelector<HTMLElement>('[type=submit]');
  switch (form.dataset.form) {
    case 'quick':
      addQuick(String(fd.get('q') ?? ''));
      form.reset();
      $<HTMLInputElement>('#quick-input').focus();
      return;
    case 'repeat':
      return saveRepeat(fd);
    case 'pair':
      return void withBusy(btn, async () => {
        const code = String(fd.get('code') ?? '').replace(/\D/g, '');
        if (code.length !== 6) throw new Error('El código tiene 6 cifras.');
        await S.pair(code, fd.get('keep') === 'on');
        toast('Dispositivo vinculado');
        renderSettings();
      });
    case 'cal':
      return void withBusy(btn, async () => {
        const url = String(fd.get('url') ?? '').trim();
        const name = String(fd.get('name') ?? '').trim() || 'Calendario';
        await S.fetchIcs(url); // comprueba que funciona antes de guardarlo
        const colors = ['#e5484d', '#2f80ed', '#30a46c', '#e9a800', '#8e4ec6', '#12a594'];
        store.update((d) => d.settings.calendars.push({ id: M.uid(), name, url, color: colors[d.settings.calendars.length % colors.length] }));
        await reloadCalendars(true);
        toast('Calendario añadido');
        renderSettings();
      });
    case 'new-list': {
      const title = String(fd.get('title') ?? '').trim();
      if (!title) return;
      if (fd.get('kind') === 'area') {
        const a = { id: M.uid(), updatedAt: 0, title, order: Date.now() };
        store.update((d) => d.areas.push(a));
        closeSheet();
        location.hash = `area/${a.id}`;
      } else {
        const p = M.newProject({ title, areaId: String(fd.get('area') ?? '') || null });
        store.update((d) => d.projects.push(p));
        closeSheet();
        location.hash = `project/${p.id}`;
      }
    }
  }
});

// ---------- Arranque ----------

async function reloadCalendars(force = false) {
  if (!S.isLinked()) return;
  const changed = await refreshCalendars(store.data.settings.calendars, S.fetchIcs, force).catch(() => false);
  if (changed && !sheet().open) render();
}

// Re-render de la lista de fondo cuando cambian los datos (las hojas abiertas no se tocan para no perder el foco).
store.subscribe((source) => {
  // Los cambios remotos se pintan siempre (la hoja abierta es otro elemento y no se toca).
  if (!sheet().open || source === 'remote') render();
});
S.onStatus(() => {
  if (!sheet().open && route().name === 'home') {
    const chip = $('.sync-chip');
    const html = syncChip();
    if (chip) chip.outerHTML = html || '<span></span>';
    else if (html) render();
  }
});

// Al volver a la app (p. ej. al día siguiente) recalcula Hoy y los calendarios.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!sheet().open) render();
  void reloadCalendars();
});

// Mensajes del service worker (clic en una notificación con la app abierta).
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open-task' && e.data.taskId) location.hash = `task/${e.data.taskId}`;
});

setupSwipe();
if (route().name === 'task') window.dispatchEvent(new HashChangeEvent('hashchange'));
else render();
S.startAutoSync();
void reloadCalendars();
setInterval(() => void reloadCalendars(), 30 * 60_000);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
