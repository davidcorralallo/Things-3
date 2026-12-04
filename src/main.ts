import './styles.css';
import * as M from './model';
import type { Data, Task } from './model';
import { store } from './store';
import { icons } from './icons';

// ---------- Utilidades ----------

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const today = () => M.isoDate(new Date());
const findTask = (id: string) => store.data.tasks.find((t) => t.id === id);

/** Tareas completadas en esta pantalla: siguen visibles hasta salir de ella. */
let justDone = new Set<string>();

function toast(msg: string, undo?: () => void) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Deshacer</button>' : ''}`;
  el.classList.add('show');
  const btn = el.querySelector('button');
  if (btn && undo) btn.onclick = () => { undo(); el.classList.remove('show'); };
  clearTimeout((toast as any).t);
  (toast as any).t = setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- Rutas ----------

interface Route { name: string; id?: string }

function route(): Route {
  const [name, ...rest] = (location.hash.slice(1) || 'home').split('/');
  return { name, id: rest.length ? decodeURIComponent(rest.join('/')) : undefined };
}

window.addEventListener('hashchange', () => {
  justDone = new Set();
  render();
  window.scrollTo(0, 0);
});

// ---------- Filas de tarea ----------

interface RowOpts { project?: boolean; date?: boolean; evening?: boolean }

function row(t: Task, o: RowOpts = {}): string {
  const real = findTask(t.id) ?? t;
  const td = today();
  const meta: string[] = [];

  if (o.project) {
    const p = real.projectId && store.data.projects.find((x) => x.id === real.projectId);
    const a = real.areaId && store.data.areas.find((x) => x.id === real.areaId);
    if (p) meta.push(`<span class="meta-list">${esc(p.title)}</span>`);
    else if (a) meta.push(`<span class="meta-list">${esc(a.title)}</span>`);
  }
  if (o.date && real.start && real.start > td) {
    meta.push(`<span class="chip">${icons.calendar}${M.formatDate(real.start, td)}</span>`);
  }
  if (o.date && real.someday) meta.push(`<span class="chip">${icons.box}Algún día</span>`);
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

  return `<li class="task${real.done ? ' done' : ''}" data-id="${real.id}">
    <button class="check" type="button" data-action="toggle" data-id="${real.id}" aria-label="${real.done ? 'Marcar pendiente' : 'Completar'}">${icons.check}</button>
    <button class="task-main" type="button" data-action="edit" data-id="${real.id}">
      <span class="task-title">${o.evening && real.evening ? `<span class="moon">${icons.moon}</span>` : ''}${real.title ? esc(real.title) : '<span class="placeholder">Nueva tarea</span>'}</span>
      ${meta.length ? `<span class="task-meta">${meta.join('')}</span>` : ''}
    </button>
  </li>`;
}

const list = (ts: Task[], o?: RowOpts) => (ts.length ? `<ul class="tasks">${ts.map((t) => row(t, o)).join('')}</ul>` : '');

const empty = (icon: string, text: string) => `<div class="empty">${icon}<p>${text}</p></div>`;

function progressPie(p: number, done = false): string {
  if (done) return `<span class="pie done">${icons.check}</span>`;
  const r = 7;
  const c = 2 * Math.PI * r;
  return `<svg class="pie" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="10" r="${r / 2}" fill="none" stroke="currentColor" stroke-width="${r}" stroke-dasharray="${(p * Math.PI * r).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 10 10)"/></svg>`;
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
}

function homeView(): View {
  const d = store.data;
  const td = today();
  const t = M.todayView(d, td);
  const overdue = [...t.day, ...t.evening].filter((x) => x.deadline && x.deadline <= td).length;
  const nav = (hash: string, icon: string, label: string, color: string, count?: number, badge?: number) =>
    `<a class="nav" href="#${hash}"><span class="nav-icon" style="color:var(--${color})">${icon}</span><span class="nav-label">${label}</span>${badge ? `<span class="badge">${badge}</span>` : ''}${count ? `<span class="count">${count}</span>` : ''}</a>`;

  const projLink = (p: M.Project) =>
    `<a class="nav proj" href="#project/${p.id}"><span class="nav-icon" style="color:var(--accent)">${progressPie(M.projectProgress(d, p.id))}</span><span class="nav-label">${esc(p.title) || 'Proyecto sin nombre'}</span>${countOpen(p.id) ? `<span class="count">${countOpen(p.id)}</span>` : ''}</a>`;
  const countOpen = (pid: string) => M.projectTasks(d, pid).filter((x) => !x.done).length;
  const liveProjects = d.projects.filter((p) => !p.done && !p.trashed).sort((a, b) => a.order - b.order);

  const loose = liveProjects.filter((p) => !p.areaId);
  const areas = [...d.areas].sort((a, b) => a.order - b.order);
  const tags = M.allTags(d);

  return {
    title: 'Hecho',
    icon: '',
    color: 'accent',
    noAdd: false,
    body: `
      <label class="search">${icons.search}<input id="search" type="search" placeholder="Buscar" value="" autocomplete="off" enterkeyhint="search"></label>
      <div id="search-results"></div>
      <div id="home-lists">
        <nav class="group">
          ${nav('inbox', icons.inbox, 'Entrada', 'blue', M.inbox(d).length)}
        </nav>
        <nav class="group">
          ${nav('today', icons.star, 'Hoy', 'yellow', t.day.length + t.evening.length, overdue)}
          ${nav('upcoming', icons.calendar, 'Próximas', 'red', M.upcoming(d, td).reduce((n, g) => n + g.tasks.length, 0))}
          ${nav('anytime', icons.layers, 'Cuando sea', 'teal')}
          ${nav('someday', icons.box, 'Algún día', 'sand')}
        </nav>
        <nav class="group">
          ${nav('logbook', icons.book, 'Registro', 'green')}
          ${nav('trash', icons.trash, 'Papelera', 'gray')}
        </nav>
        ${loose.length ? `<nav class="group">${loose.map(projLink).join('')}</nav>` : ''}
        ${areas
          .map(
            (a) => `<nav class="group area">
              <a class="nav area-title" href="#area/${a.id}"><span class="nav-icon" style="color:var(--teal)">${icons.cube}</span><span class="nav-label">${esc(a.title)}</span></a>
              ${liveProjects.filter((p) => p.areaId === a.id).map(projLink).join('')}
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
  switch (r.name) {
    case 'home':
      return homeView();
    case 'inbox':
      return {
        title: 'Entrada', icon: icons.inbox, color: 'blue', defaults: {},
        body: list(M.inbox(d)) || empty(icons.inbox, 'Todo lo que apuntes sin fecha ni lista llega aquí. Repásalo de vez en cuando.'),
      };
    case 'today': {
      const v = M.todayView(d, td);
      const body =
        list(v.day, { project: true }) +
        (v.evening.length ? `<h3 class="section">${icons.moon} Esta noche</h3>${list(v.evening, { project: true })}` : '');
      return {
        title: 'Hoy', icon: icons.star, color: 'yellow', defaults: { start: td },
        body: body || empty(icons.star, 'Nada para hoy. Disfruta del día.'),
      };
    }
    case 'upcoming': {
      const groups = M.upcoming(d, td);
      return {
        title: 'Próximas', icon: icons.calendar, color: 'red', defaults: { start: M.addDays(td, 1) },
        body: groups.length
          ? groups.map((g) => `<h3 class="section date-head"><span class="day-num">${M.parseIso(g.date).getDate()}</span> ${M.formatDate(g.date, td)}</h3>${list(g.tasks, { project: true })}`).join('')
          : empty(icons.calendar, 'Las tareas con fecha futura aparecerán aquí.'),
      };
    }
    case 'anytime':
      return {
        title: 'Cuando sea', icon: icons.layers, color: 'teal', defaults: {},
        body: list(M.anytime(d, td), { project: true, evening: true }) || empty(icons.layers, 'No hay tareas activas.'),
      };
    case 'someday':
      return {
        title: 'Algún día', icon: icons.box, color: 'sand', defaults: { someday: true },
        body: list(M.someday(d), { project: true }) || empty(icons.box, 'Ideas para más adelante, sin presión.'),
      };
    case 'logbook': {
      const done = M.logbook(store.data);
      let last = '';
      const body = done.map((t) => {
        const day = t.doneAt ? M.isoDate(new Date(t.doneAt)) : '';
        const head = day !== last ? `${last ? '</ul>' : ''}<h3 class="section">${day ? M.formatDate(day, td) : 'Sin fecha'}</h3><ul class="tasks">` : '';
        last = day;
        return head + row(t, { project: true });
      }).join('') + (done.length ? '</ul>' : '');
      return {
        title: 'Registro', icon: icons.book, color: 'green', noAdd: true,
        body: body || empty(icons.book, 'Aquí se guarda todo lo que completes.'),
      };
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
      const p = store.data.projects.find((x) => x.id === r.id);
      if (!p) return null;
      const ts = M.projectTasks(d, p.id);
      const openT = ts.filter((t) => !t.done);
      const doneT = M.projectTasks(store.data, p.id).filter((t) => t.done && !justDone.has(t.id));
      const area = p.areaId && store.data.areas.find((a) => a.id === p.areaId);
      return {
        title: p.title || 'Proyecto sin nombre', icon: progressPie(M.projectProgress(store.data, p.id), p.done), color: 'accent',
        defaults: { projectId: p.id },
        menu: [
          { label: 'Renombrar', action: 'rename-project' },
          { label: 'Mover a un área', action: 'move-project' },
          p.done ? { label: 'Reabrir proyecto', action: 'reopen-project' } : { label: 'Completar proyecto', action: 'complete-project' },
          { label: 'Eliminar proyecto', action: 'delete-project', danger: true },
        ],
        body:
          `${area ? `<p class="subtitle">${icons.cube} ${esc(area.title)}</p>` : ''}
           <textarea class="list-notes" data-project-notes="${p.id}" placeholder="Notas" rows="1">${esc(p.notes)}</textarea>` +
          (list(openT, { date: true, evening: true }) || empty(icons.check, 'Proyecto sin tareas pendientes.')) +
          (doneT.length ? `<details class="done-list"><summary>${doneT.length} completada${doneT.length > 1 ? 's' : ''}</summary>${list(doneT)}</details>` : ''),
      };
    }
    case 'area': {
      const a = store.data.areas.find((x) => x.id === r.id);
      if (!a) return null;
      const projs = store.data.projects.filter((p) => p.areaId === a.id && !p.done && !p.trashed);
      return {
        title: a.title, icon: icons.cube, color: 'teal', defaults: { areaId: a.id },
        menu: [
          { label: 'Renombrar', action: 'rename-area' },
          { label: 'Eliminar área', action: 'delete-area', danger: true },
        ],
        body:
          (projs.length ? `<nav class="group">${projs.map((p) => `<a class="nav proj" href="#project/${p.id}"><span class="nav-icon" style="color:var(--accent)">${progressPie(M.projectProgress(store.data, p.id))}</span><span class="nav-label">${esc(p.title)}</span></a>`).join('')}</nav>` : '') +
          (list(M.areaTasks(d, a.id), { date: true, evening: true }) || (projs.length ? '' : empty(icons.cube, 'Un área agrupa proyectos y tareas de un ámbito de tu vida: Casa, Trabajo, Salud…'))),
      };
    }
    case 'tag': {
      const g = r.id ?? '';
      const ts = d.tasks.filter((t) => !t.trashed && !t.done && t.tags.includes(g)).sort((a, b) => a.order - b.order);
      return {
        title: `#${g}`, icon: icons.tag, color: 'gray', defaults: { tags: [g] },
        body: list(ts, { project: true, date: true }) || empty(icons.tag, 'No hay tareas pendientes con esta etiqueta.'),
      };
    }
  }
  return null;
}

// ---------- Render principal ----------

function render() {
  const r = route();
  const v = currentView(r);
  if (!v) { location.hash = ''; return; }
  const app = $('#app');
  const searchFocused = document.activeElement?.id === 'search';
  const q = ($('#search') as HTMLInputElement | null)?.value ?? '';
  app.innerHTML = `
    <header class="top${r.name === 'home' ? ' home' : ''}">
      ${r.name === 'home' ? '' : `<a class="back" href="#" aria-label="Volver">${icons.back}</a>`}
      ${v.menu ? `<button class="more" type="button" data-action="menu" aria-label="Más opciones">${icons.more}</button>` : ''}
    </header>
    <main>
      <h1 class="title" style="--c:var(--${v.color})">${v.icon ? `<span class="title-icon">${v.icon}</span>` : ''}${esc(v.title)}</h1>
      ${v.body}
    </main>
    ${v.noAdd ? '' : `<button class="fab" type="button" data-action="add" aria-label="Nueva tarea">${icons.plus}</button>`}`;
  (app as any).view = v;
  if (r.name === 'home') {
    const s = $('#search') as HTMLInputElement;
    s.value = q;
    if (q) renderSearch(q);
    if (searchFocused) s.focus();
  }
  autosize();
}

function renderSearch(q: string) {
  const res = M.search(store.data, q);
  $('#home-lists').hidden = !!q.trim();
  $('#search-results').innerHTML = q.trim()
    ? list(res, { project: true, date: true }) || empty(icons.search, 'Sin resultados.')
    : '';
}

function autosize() {
  document.querySelectorAll<HTMLTextAreaElement>('textarea').forEach((t) => {
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  });
}

// ---------- Acciones ----------

function toggle(id: string) {
  const t = findTask(id);
  if (!t) return;
  const nowDone = !t.done;
  store.update(() => {
    t.done = nowDone;
    t.doneAt = nowDone ? new Date().toISOString() : null;
  });
  if (nowDone) {
    justDone.add(id);
    navigator.vibrate?.(10);
  } else justDone.delete(id);
  render();
}

const view = (): View => ($('#app') as any).view;

function showMenu() {
  const v = view();
  if (!v.menu) return;
  openSheet(`
    <div class="menu">
      ${v.menu.map((m) => `<button type="button" class="menu-item${m.danger ? ' danger' : ''}" data-action="${m.action}">${m.label}</button>`).join('')}
      <button type="button" class="menu-item cancel" data-action="close">Cancelar</button>
    </div>`);
}

function listAction(action: string, id?: string) {
  const r = route();
  const d = store.data;
  const p = d.projects.find((x) => x.id === r.id);
  const a = d.areas.find((x) => x.id === r.id);
  closeSheet();
  switch (action) {
    case 'rename-project': {
      const name = prompt('Nombre del proyecto', p?.title);
      if (p && name !== null) store.update(() => { p.title = name.trim(); });
      break;
    }
    case 'rename-area': {
      const name = prompt('Nombre del área', a?.title);
      if (a && name?.trim()) store.update(() => { a.title = name.trim(); });
      break;
    }
    case 'move-project':
      if (!p) return;
      openSheet(`<div class="menu"><p class="menu-title">Mover a…</p>
        <button type="button" class="menu-item" data-action="set-area" data-id="">Sin área</button>
        ${d.areas.map((x) => `<button type="button" class="menu-item" data-action="set-area" data-id="${x.id}">${esc(x.title)}</button>`).join('')}
        <button type="button" class="menu-item cancel" data-action="close">Cancelar</button></div>`);
      break;
    case 'set-area':
      if (p) store.update(() => { p.areaId = id || null; });
      break;
    case 'complete-project':
      if (!p) return;
      if (!confirm('¿Completar el proyecto? Sus tareas pendientes también se marcarán como hechas.')) return;
      store.update((dd) => {
        const now = new Date().toISOString();
        p.done = true; p.doneAt = now;
        dd.tasks.forEach((t) => { if (t.projectId === p.id && !t.done && !t.trashed) { t.done = true; t.doneAt = now; } });
      });
      location.hash = '';
      toast('Proyecto completado');
      break;
    case 'reopen-project':
      if (p) store.update(() => { p.done = false; p.doneAt = null; });
      break;
    case 'delete-project':
      if (!p || !confirm('¿Mover el proyecto y sus tareas a la papelera?')) return;
      store.update((dd) => {
        p.trashed = true;
        dd.tasks.forEach((t) => { if (t.projectId === p.id) t.trashed = true; });
      });
      location.hash = '';
      break;
    case 'restore-project': {
      const pr = d.projects.find((x) => x.id === id);
      if (pr) store.update((dd) => {
        pr.trashed = false;
        dd.tasks.forEach((t) => { if (t.projectId === pr.id) t.trashed = false; });
      });
      break;
    }
    case 'delete-area':
      if (!a || !confirm('¿Eliminar el área? Sus proyectos y tareas se conservan, pero quedarán sin área.')) return;
      store.update((dd) => {
        dd.areas = dd.areas.filter((x) => x.id !== a.id);
        dd.projects.forEach((x) => { if (x.areaId === a.id) x.areaId = null; });
        dd.tasks.forEach((x) => { if (x.areaId === a.id) x.areaId = null; });
      });
      location.hash = '';
      break;
    case 'empty-trash':
      if (!confirm('¿Eliminar para siempre todo lo que hay en la papelera?')) return;
      store.update((dd) => {
        const gone = new Set(dd.projects.filter((x) => x.trashed).map((x) => x.id));
        dd.tasks = dd.tasks.filter((t) => !t.trashed && !(t.projectId && gone.has(t.projectId)));
        dd.projects = dd.projects.filter((x) => !x.trashed);
      });
      break;
  }
}

// ---------- Hoja inferior (sheet) ----------

const sheet = () => $<HTMLDialogElement>('#sheet');

function openSheet(html: string, cls = '') {
  const s = sheet();
  s.className = cls;
  $('.sheet-body', s).innerHTML = html;
  if (!s.open) s.showModal();
}

function closeSheet() {
  const s = sheet();
  if (!s.open) return;
  s.close();
  editingId = null;
  render();
}

sheet().addEventListener('click', (e) => {
  if (e.target === sheet()) closeSheet(); // toque fuera del contenido
});
sheet().addEventListener('close', () => {
  editingId = null;
  render();
});

// Entrada rápida
function openQuickAdd() {
  const v = view();
  const where = v.defaults && Object.keys(v.defaults).length ? v.title : 'Entrada';
  openSheet(`
    <form class="quick" data-form="quick">
      <input id="quick-input" name="q" placeholder="Nueva tarea" autocomplete="off" enterkeyhint="done" required>
      <p class="hint">Se añadirá a <b>${esc(where)}</b>. Puedes escribir <i>mañana</i>, <i>esta noche</i>, <i>el lunes</i>, <i>24/12</i>, <i>algún día</i> al final y <i>#etiquetas</i>.</p>
      <div class="quick-actions">
        <button type="button" class="btn ghost" data-action="close">Cerrar</button>
        <button type="submit" class="btn primary">Añadir</button>
      </div>
    </form>`, 'quick-sheet');
  const input = $<HTMLInputElement>('#quick-input');
  input.focus();
}

function addQuick(text: string) {
  const v = view();
  const p = M.parseQuick(text, today());
  if (!p.title) return;
  const defaults = { ...(v.defaults ?? {}) };
  const hasDate = p.start || p.someday;
  const t = M.newTask({
    ...defaults,
    title: p.title,
    tags: [...new Set([...(defaults.tags ?? []), ...p.tags])],
    ...(hasDate ? { start: p.start, evening: p.evening, someday: p.someday } : {}),
  });
  store.update((d) => d.tasks.push(t));
  toast(`Añadida: ${p.title}`);
}

// Editor de tarea
let editingId: string | null = null;

function whenValue(t: Task): string {
  const td = today();
  if (t.someday) return 'someday';
  if (!t.start) return 'none';
  if (t.start <= td) return t.evening ? 'evening' : 'today';
  if (t.start === M.addDays(td, 1)) return 'tomorrow';
  return 'date';
}

function openEditor(id: string) {
  editingId = id;
  renderEditor();
}

function renderEditor() {
  const t = editingId && findTask(editingId);
  if (!t) return closeSheet();
  const d = store.data;
  const w = whenValue(t);
  const td = today();
  const listValue = t.projectId ? `p:${t.projectId}` : t.areaId ? `a:${t.areaId}` : '';
  const projects = d.projects.filter((p) => !p.trashed && (!p.done || p.id === t.projectId));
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
        <label class="field">${icons.star}<span>Cuándo</span>
          <select data-field="when">
            <option value="none"${w === 'none' ? ' selected' : ''}>Sin fecha</option>
            <option value="today"${w === 'today' ? ' selected' : ''}>Hoy</option>
            <option value="evening"${w === 'evening' ? ' selected' : ''}>Esta noche</option>
            <option value="tomorrow"${w === 'tomorrow' ? ' selected' : ''}>Mañana</option>
            <option value="date"${w === 'date' ? ' selected' : ''}>Elegir fecha…</option>
            <option value="someday"${w === 'someday' ? ' selected' : ''}>Algún día</option>
          </select>
        </label>
        ${w === 'date' || (t.start && t.start < td) ? `<label class="field sub">${icons.calendar}<span>Fecha</span><input type="date" data-field="start" value="${t.start ?? ''}"></label>` : ''}
        <label class="field">${icons.flag}<span>Fecha límite</span><input type="date" data-field="deadline" value="${t.deadline ?? ''}">${t.deadline ? `<button type="button" class="x" data-action="clear-deadline" aria-label="Quitar fecha límite">${icons.x}</button>` : ''}</label>
        <label class="field">${icons.inbox}<span>Lista</span>
          <select data-field="list">
            <option value="">Entrada / sin lista</option>
            ${d.areas.length ? `<optgroup label="Áreas">${d.areas.map((a) => `<option value="a:${a.id}"${listValue === `a:${a.id}` ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</optgroup>` : ''}
            ${projects.length ? `<optgroup label="Proyectos">${projects.map((p) => `<option value="p:${p.id}"${listValue === `p:${p.id}` ? ' selected' : ''}>${esc(p.title || 'Sin nombre')}</option>`).join('')}</optgroup>` : ''}
          </select>
        </label>
        <label class="field">${icons.tag}<span>Etiquetas</span><input data-field="tags" value="${esc(t.tags.join(', '))}" placeholder="casa, recados" autocapitalize="none"></label>
      </div>

      <div class="editor-actions">
        ${t.trashed
          ? `<button type="button" class="btn ghost" data-action="restore">Restaurar</button><button type="button" class="btn danger" data-action="destroy">Eliminar para siempre</button>`
          : `<button type="button" class="btn ghost danger-text" data-action="trash">${icons.trash} Eliminar</button>`}
        <button type="button" class="btn primary" data-action="close">Listo</button>
      </div>
    </div>`, 'editor-sheet');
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
  const td = today();
  switch (f) {
    case 'title': return editTask((t) => { t.title = v.replace(/\n/g, ' '); });
    case 'notes': return editTask((t) => { t.notes = v; });
    case 'tags':
      return editTask((t) => { t.tags = [...new Set(v.split(',').map((x) => x.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))]; });
    case 'deadline': return editTask((t) => { t.deadline = v || null; }, true);
    case 'start': return editTask((t) => { t.start = v || null; t.someday = false; t.evening = false; }, true);
    case 'when':
      return editTask((t) => {
        t.someday = v === 'someday';
        t.evening = v === 'evening';
        t.start = v === 'today' || v === 'evening' ? td : v === 'tomorrow' ? M.addDays(td, 1) : v === 'date' ? (t.start && t.start > td ? t.start : M.addDays(td, 2)) : null;
      }, true);
    case 'list':
      return editTask((t) => {
        t.projectId = v.startsWith('p:') ? v.slice(2) : null;
        t.areaId = v.startsWith('a:') ? v.slice(2) : null;
      });
  }
}

function editorAction(action: string, id?: string) {
  switch (action) {
    case 'editor-toggle': {
      const tid = editingId!;
      toggle(tid);
      return renderEditor();
    }
    case 'cl-add':
      editTask((t) => t.checklist.push({ id: M.uid(), title: '', done: false }), true);
      document.querySelector<HTMLInputElement>('.checklist li:nth-last-child(2) input')?.focus();
      return;
    case 'cl-toggle':
      return editTask((t) => { const c = t.checklist.find((x) => x.id === id); if (c) c.done = !c.done; }, true);
    case 'cl-del':
      return editTask((t) => { t.checklist = t.checklist.filter((x) => x.id !== id); }, true);
    case 'clear-deadline':
      return editTask((t) => { t.deadline = null; }, true);
    case 'trash': {
      const t = findTask(editingId!);
      if (!t) return;
      store.update(() => { t.trashed = true; });
      closeSheet();
      toast('Movida a la papelera', () => store.update(() => { t.trashed = false; }));
      return;
    }
    case 'restore':
      editTask((t) => { t.trashed = false; });
      return closeSheet();
    case 'destroy': {
      const tid = editingId;
      store.update((d) => { d.tasks = d.tasks.filter((t) => t.id !== tid); });
      return closeSheet();
    }
  }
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
    </form>`, 'quick-sheet');
  $<HTMLInputElement>('input[name=title]', sheet()).focus();
}

function openSettings() {
  const d = store.data;
  openSheet(`
    <div class="settings">
      <h2>Ajustes</h2>
      <p class="hint">Tus datos se guardan solo en este dispositivo. Haz una copia de seguridad de vez en cuando.</p>
      <p class="stats">${d.tasks.filter((t) => !t.trashed && !t.done).length} pendientes · ${d.tasks.filter((t) => t.done).length} completadas · ${d.projects.length} proyectos · ${d.areas.length} áreas</p>
      <button type="button" class="btn ghost wide" data-action="export">${icons.download} Exportar copia (JSON)</button>
      <label class="btn ghost wide">${icons.upload} Importar copia<input type="file" accept="application/json,.json" data-action="import" hidden></label>
      <button type="button" class="btn ghost wide danger-text" data-action="purge-logbook">Vaciar el Registro</button>
      <button type="button" class="btn primary wide" data-action="close">Cerrar</button>
    </div>`, 'quick-sheet');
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
    if (!confirm(`¿Sustituir todos tus datos por los de la copia (${parsed.tasks.length} tareas)?`)) return;
    store.replace(parsed);
    closeSheet();
    toast('Copia importada');
  } catch (e) {
    alert('No se pudo importar: ' + (e as Error).message);
  }
}

// ---------- Eventos ----------

document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const { action, id } = el.dataset;
  switch (action) {
    case 'toggle': return toggle(id!);
    case 'edit': return openEditor(id!);
    case 'add': return openQuickAdd();
    case 'menu': return showMenu();
    case 'close': return closeSheet();
    case 'new-list': return openNewList();
    case 'settings': return openSettings();
    case 'export': return exportData();
    case 'purge-logbook':
      if (confirm('¿Eliminar para siempre todas las tareas completadas?')) {
        store.update((d) => { d.tasks = d.tasks.filter((t) => !t.done); });
        closeSheet();
      }
      return;
  }
  if (editingId) return editorAction(action!, id);
  listAction(action!, id);
});

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'search') return renderSearch(el.value);
  if (el.dataset.projectNotes) {
    const p = store.data.projects.find((x) => x.id === el.dataset.projectNotes);
    if (p) { p.notes = el.value; store.update(() => {}); }
    return autosize();
  }
  if (!editingId) return;
  if (el.dataset.cl) {
    return editTask((t) => { const c = t.checklist.find((x) => x.id === el.dataset.cl); if (c) c.title = el.value; });
  }
  if (el.dataset.field && el.tagName !== 'SELECT' && el.type !== 'date') {
    onEditorField(el);
    if (el.tagName === 'TEXTAREA') autosize();
  }
});

document.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.action === 'import') return void importData(el);
  if (editingId && el.dataset.field && (el.tagName === 'SELECT' || el.type === 'date')) onEditorField(el);
});

document.addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (e.key !== 'Enter') return;
  if (el.classList.contains('ed-title')) { e.preventDefault(); (el as HTMLTextAreaElement).blur(); }
  if (el.dataset.cl) { e.preventDefault(); editorAction('cl-add'); }
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  e.preventDefault();
  const fd = new FormData(form);
  if (form.dataset.form === 'quick') {
    addQuick(String(fd.get('q') ?? ''));
    form.reset();
    $<HTMLInputElement>('#quick-input').focus();
  } else if (form.dataset.form === 'new-list') {
    const title = String(fd.get('title') ?? '').trim();
    if (!title) return;
    if (fd.get('kind') === 'area') {
      const a = { id: M.uid(), title, order: Date.now() };
      store.update((d) => d.areas.push(a));
      closeSheet();
      location.hash = `area/${a.id}`;
    } else {
      const p = { id: M.uid(), title, notes: '', areaId: String(fd.get('area') ?? '') || null, done: false, doneAt: null, trashed: false, order: Date.now() };
      store.update((d) => d.projects.push(p));
      closeSheet();
      location.hash = `project/${p.id}`;
    }
  }
});

// Re-render de la lista de fondo cuando cambian los datos (el editor no se toca para no perder el foco).
store.subscribe(() => {
  if (!sheet().open) render();
});

// Al volver a la app (p. ej. al día siguiente) recalcula Hoy.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !sheet().open) render();
});

render();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
