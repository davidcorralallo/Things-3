import { describe, expect, it } from 'vitest';
import {
  anytime, describeRepeat, emptyData, hasTag, localMoment, migrate, newProject, newTask,
  nextOccurrence, normalize, parseQuick, projectSections, someday, spawnNext, todayView, upcoming,
} from '../src/model';
import type { Repeat } from '../src/model';

const TODAY = '2026-12-04'; // viernes

describe('parseQuick: horas y repeticiones', () => {
  it('hora con fecha', () => {
    expect(parseQuick('Llamar a Ana mañana a las 10', TODAY)).toMatchObject({
      title: 'Llamar a Ana', start: '2026-12-05', reminderTime: '10:00',
    });
    expect(parseQuick('Cena a las 9:30 de la noche el sábado', TODAY)).toMatchObject({
      title: 'Cena', start: '2026-12-05', reminderTime: '21:30',
    });
  });
  it('una hora sin fecha es para hoy', () => {
    expect(parseQuick('Tomar pastilla a las 8', TODAY)).toMatchObject({ start: TODAY, reminderTime: '08:00' });
  });
  it('repeticiones', () => {
    expect(parseQuick('Regar plantas cada lunes', TODAY)).toMatchObject({
      title: 'Regar plantas', start: '2026-12-07',
      repeat: { freq: 'week', interval: 1, weekdays: [1], mode: 'schedule' },
    });
    expect(parseQuick('Gimnasio todos los lunes, miércoles y viernes a las 7', TODAY)).toMatchObject({
      title: 'Gimnasio', start: TODAY, reminderTime: '07:00', repeat: { weekdays: [1, 3, 5] },
    });
    expect(parseQuick('Vitaminas cada día', TODAY)).toMatchObject({ start: TODAY, repeat: { freq: 'day', interval: 1 } });
    expect(parseQuick('Pagar alquiler cada mes', TODAY).repeat).toMatchObject({ freq: 'month', interval: 1 });
    expect(parseQuick('Cortar pelo cada 3 semanas', TODAY).repeat).toMatchObject({ freq: 'week', interval: 3 });
    expect(parseQuick('Repasar cada dos días', TODAY).repeat).toMatchObject({ freq: 'day', interval: 2 });
  });
  it('fin de semana', () => {
    expect(parseQuick('Limpiar el coche este fin de semana', TODAY).start).toBe('2026-12-05');
  });
  it('no confunde un número de hora inválido', () => {
    expect(parseQuick('Algo a las 27', TODAY).reminderTime).toBeNull();
  });
});

describe('repeticiones', () => {
  const r = (x: Partial<Repeat>): Repeat => ({ freq: 'day', interval: 1, mode: 'schedule', ...x });
  it('calendario fijo: siguiente fecha posterior a hoy anclada al inicio', () => {
    expect(nextOccurrence(r({ freq: 'week' }), '2026-11-30', TODAY)).toBe('2026-12-07');
    expect(nextOccurrence(r({ freq: 'day', interval: 2 }), '2026-12-01', TODAY)).toBe('2026-12-05');
    expect(nextOccurrence(r({ freq: 'week', weekdays: [1, 3] }), '2026-12-02', TODAY)).toBe('2026-12-07');
    expect(nextOccurrence(r({ freq: 'week', interval: 2, weekdays: [5] }), '2026-12-04', TODAY)).toBe('2026-12-18');
  });
  it('meses: conserva el día 31 aunque pase por meses cortos', () => {
    expect(nextOccurrence(r({ freq: 'month' }), '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence(r({ freq: 'month' }), '2027-01-31', '2027-02-28')).toBe('2027-03-31');
    expect(nextOccurrence(r({ freq: 'year' }), '2024-02-29', '2024-02-29')).toBe('2025-02-28');
  });
  it('tras completar: cuenta desde hoy', () => {
    expect(nextOccurrence(r({ freq: 'week', mode: 'after' }), '2026-11-01', TODAY)).toBe('2026-12-11');
  });
  it('spawnNext copia la tarea, reinicia la lista y desplaza la fecha límite', () => {
    const t = newTask({
      title: 'Informe', start: '2026-12-04', deadline: '2026-12-06', repeat: r({ freq: 'week' }),
      checklist: [{ id: 'a', title: 'x', done: true }], reminderTime: '09:00', tags: ['trabajo'],
    });
    const n = spawnNext(t, TODAY)!;
    expect(n).toMatchObject({ title: 'Informe', start: '2026-12-11', deadline: '2026-12-13', reminderTime: '09:00', tags: ['trabajo'] });
    expect(n.checklist[0].done).toBe(false);
    expect(n.id).not.toBe(t.id);
  });
  it('describe en español', () => {
    expect(describeRepeat(r({ freq: 'week', weekdays: [5, 1] }))).toBe('Cada lunes y viernes');
    expect(describeRepeat(r({ freq: 'month', interval: 2, mode: 'after' }))).toBe('Cada 2 meses tras completar');
  });
});

describe('normalize y migrate', () => {
  it('calcula el momento del recordatorio y lo quita en Algún día', () => {
    const d = emptyData();
    d.tasks.push(newTask({ id: 'a', start: TODAY, reminderTime: '09:15' }), newTask({ id: 'b', someday: true, reminderTime: '09:15' }));
    normalize(d);
    expect(d.tasks[0].remindAt).toBe(localMoment(TODAY, '09:15'));
    expect(d.tasks[1].remindAt).toBeNull();
  });
  it('migra datos v1', () => {
    const d = migrate({ version: 1, tasks: [{ id: 'x', title: 'Vieja', start: null, done: false, tags: [], checklist: [] }], projects: [], areas: [{ id: 'a', title: 'Casa', order: 1 }] });
    expect(d.version).toBe(2);
    expect(d.tasks[0]).toMatchObject({ title: 'Vieja', headingId: null, repeat: null, updatedAt: 0 });
    expect(d.areas[0].updatedAt).toBe(0);
    expect(d.settings.calendars).toEqual([]);
  });
});

describe('proyectos v2', () => {
  it('secciones', () => {
    const d = emptyData();
    d.headings.push({ id: 'h1', projectId: 'p', title: 'Billetes', order: 1, updatedAt: 0 });
    d.tasks.push(newTask({ id: 'a', projectId: 'p' }), newTask({ id: 'b', projectId: 'p', headingId: 'h1' }), newTask({ id: 'c', projectId: 'p', headingId: 'borrada' }));
    const s = projectSections(d, 'p');
    expect(s.loose.map((t) => t.id)).toEqual(['a', 'c']);
    expect(s.headings[0].tasks.map((t) => t.id)).toEqual(['b']);
  });
  it('proyecto en Algún día: sus tareas salen de Cuando sea y el proyecto va a Algún día', () => {
    const d = emptyData();
    d.projects.push(newProject({ id: 'p', someday: true }));
    d.tasks.push(newTask({ id: 'a', projectId: 'p' }), newTask({ id: 'b', projectId: 'p', start: TODAY }));
    expect(anytime(d, TODAY).map((t) => t.id)).toEqual(['b']);
    expect(someday(d).projects.map((p) => p.id)).toEqual(['p']);
  });
  it('proyectos con fecha aparecen en Hoy y Próximas', () => {
    const d = emptyData();
    d.projects.push(newProject({ id: 'hoy', start: TODAY }), newProject({ id: 'fut', start: '2026-12-09' }));
    expect(todayView(d, TODAY).projects.map((p) => p.id)).toEqual(['hoy']);
    expect(upcoming(d, TODAY)[0]).toMatchObject({ date: '2026-12-09', projects: [{ id: 'fut' }] });
  });
  it('Hoy respeta su propio orden', () => {
    const d = emptyData();
    d.tasks.push(newTask({ id: 'a', start: TODAY, order: 1, todayOrder: 5 }), newTask({ id: 'b', start: TODAY, order: 2 }));
    expect(todayView(d, TODAY).day.map((t) => t.id)).toEqual(['b', 'a']);
  });
});

describe('etiquetas anidadas', () => {
  it('filtrar por una etiqueta incluye sus hijas y las del proyecto', () => {
    const d = emptyData();
    d.tags.push({ id: '1', name: 'reuniones', parent: 'trabajo', updatedAt: 0 });
    d.projects.push(newProject({ id: 'p', tags: ['trabajo'] }));
    const a = newTask({ tags: ['reuniones'] });
    const b = newTask({ projectId: 'p' });
    const c = newTask({ tags: ['casa'] });
    d.tasks.push(a, b, c);
    expect([a, b, c].map((t) => hasTag(d, t, 'trabajo'))).toEqual([true, true, false]);
  });
});
