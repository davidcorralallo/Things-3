import { describe, expect, it } from 'vitest';
import {
  anytime, emptyData, newProject, formatDate, inbox, logbook, newTask, nextWeekday,
  parseQuick, projectProgress, search, someday, todayView, upcoming,
} from '../src/model';

const TODAY = '2026-12-04'; // viernes

describe('parseQuick', () => {
  it('deja el título intacto si no hay fecha', () => {
    expect(parseQuick('Llamar a Marta', TODAY)).toMatchObject({ title: 'Llamar a Marta', start: null });
  });
  it('reconoce hoy, mañana y pasado mañana al final', () => {
    expect(parseQuick('Comprar pan hoy', TODAY)).toMatchObject({ title: 'Comprar pan', start: TODAY });
    expect(parseQuick('Comprar pan mañana', TODAY)).toMatchObject({ title: 'Comprar pan', start: '2026-12-05' });
    expect(parseQuick('Gimnasio pasado mañana', TODAY)).toMatchObject({ title: 'Gimnasio', start: '2026-12-06' });
  });
  it('reconoce esta noche y algún día', () => {
    expect(parseQuick('Leer esta noche', TODAY)).toMatchObject({ title: 'Leer', start: TODAY, evening: true });
    expect(parseQuick('Aprender piano algún día', TODAY)).toMatchObject({ title: 'Aprender piano', someday: true });
  });
  it('reconoce días de la semana, con y sin tilde', () => {
    expect(parseQuick('Reunión el lunes', TODAY).start).toBe('2026-12-07');
    expect(parseQuick('Dentista miércoles', TODAY).start).toBe('2026-12-09');
    expect(parseQuick('Mercado el sabado', TODAY).start).toBe('2026-12-05');
    expect(parseQuick('Repaso viernes', TODAY).start).toBe('2026-12-11');
  });
  it('reconoce dd/mm y pasa al año siguiente si ya pasó', () => {
    expect(parseQuick('Cena 24/12', TODAY).start).toBe('2026-12-24');
    expect(parseQuick('ITV 3/2', TODAY).start).toBe('2027-02-03');
    expect(parseQuick('Viaje 1/8/27', TODAY).start).toBe('2027-08-01');
    expect(parseQuick('Algo 40/13', TODAY).start).toBeNull();
  });
  it('extrae etiquetas en cualquier posición', () => {
    expect(parseQuick('#casa Fregar #urgente mañana', TODAY)).toMatchObject({
      title: 'Fregar', tags: ['casa', 'urgente'], start: '2026-12-05',
    });
  });
  it('no convierte en fecha un título que es solo una fecha', () => {
    expect(parseQuick('Mañana', TODAY)).toMatchObject({ title: 'Mañana', start: null });
  });
  it('no se come palabras de mitad del título', () => {
    expect(parseQuick('Preparar la mañana del lunes temprano', TODAY).start).toBeNull();
  });
});

describe('fechas', () => {
  it('formatea relativo a hoy', () => {
    expect(formatDate(TODAY, TODAY)).toBe('Hoy');
    expect(formatDate('2026-12-05', TODAY)).toBe('Mañana');
    expect(formatDate('2026-12-08', TODAY)).toBe('Martes');
    expect(formatDate('2026-12-20', TODAY)).toBe('20 dic');
    expect(formatDate('2027-01-20', TODAY)).toBe('20 ene 2027');
  });
  it('nextWeekday nunca devuelve hoy', () => {
    expect(nextWeekday(TODAY, 5)).toBe('2026-12-11');
  });
});

describe('vistas', () => {
  const build = () => {
    const d = emptyData();
    d.projects.push(newProject({ id: 'p1', title: 'Mudanza', order: 1 }));
    d.tasks.push(
      newTask({ id: 'inbox', title: 'Suelta' }),
      newTask({ id: 'today', title: 'Hoy', start: TODAY }),
      newTask({ id: 'overdue', title: 'Atrasada', start: '2026-12-01' }),
      newTask({ id: 'night', title: 'Noche', start: TODAY, evening: true }),
      newTask({ id: 'deadline', title: 'Vence hoy', projectId: 'p1', deadline: TODAY }),
      newTask({ id: 'future', title: 'Futura', start: '2026-12-10' }),
      newTask({ id: 'futureDeadline', title: 'Límite futuro', projectId: 'p1', deadline: '2026-12-12' }),
      newTask({ id: 'proj', title: 'Cajas', projectId: 'p1' }),
      newTask({ id: 'some', title: 'Quizá', someday: true }),
      newTask({ id: 'done', title: 'Hecha', projectId: 'p1', done: true, doneAt: '2026-12-03T10:00:00Z' }),
      newTask({ id: 'trashed', title: 'Borrada', trashed: true }),
    );
    return d;
  };
  const ids = (ts: { id: string }[]) => ts.map((t) => t.id).sort();

  it('Entrada: solo tareas sin fecha, proyecto ni área', () => {
    expect(ids(inbox(build()))).toEqual(['inbox']);
  });
  it('Hoy: fecha de inicio pasada u hoy, o fecha límite vencida; separa la noche', () => {
    const v = todayView(build(), TODAY);
    expect(ids(v.day)).toEqual(['deadline', 'overdue', 'today']);
    expect(ids(v.evening)).toEqual(['night']);
  });
  it('Próximas: agrupa por fecha de inicio o, si no hay, por fecha límite', () => {
    const v = upcoming(build(), TODAY);
    expect(v.map((g) => g.date)).toEqual(['2026-12-10', '2026-12-12']);
  });
  it('Cuando sea: todo lo activo que no está en Entrada, Algún día ni en el futuro', () => {
    expect(ids(anytime(build(), TODAY))).toEqual(['deadline', 'futureDeadline', 'night', 'overdue', 'proj', 'today']);
  });
  it('Algún día y Registro', () => {
    expect(ids(someday(build()).tasks)).toEqual(['some']);
    expect(ids(logbook(build()))).toEqual(['done']);
  });
  it('un proyecto terminado oculta sus tareas abiertas', () => {
    const d = build();
    d.projects[0].done = true;
    expect(ids(anytime(d, TODAY))).toEqual(['night', 'overdue', 'today']);
  });
  it('progreso del proyecto', () => {
    expect(projectProgress(build(), 'p1')).toBeCloseTo(1 / 4);
  });
  it('búsqueda sin tildes ni mayúsculas, excluye papelera', () => {
    const d = build();
    expect(ids(search(d, 'LIMITE').tasks)).toEqual(['futureDeadline']);
    expect(search(d, 'borrada').tasks).toEqual([]);
    expect(search(d, 'mudan').projects.map((p) => p.id)).toEqual(['p1']);
  });
});
