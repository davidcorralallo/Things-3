import { beforeAll, describe, expect, it } from 'vitest';
import { expandIcs } from '../src/ics';
import { newTask } from '../src/model';

// localStorage mínimo para cargar el store fuera del navegador.
beforeAll(() => {
  const m = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  (globalThis as any).navigator ??= {};
});

describe('store: registro de cambios', async () => {
  const { store } = await import('../src/store');

  it('marca como pendiente lo nuevo y lo modificado, con updatedAt creciente', () => {
    store.resetSync();
    store.update((d) => { d.tasks = []; });
    store.resetSync();
    const t = newTask({ id: 'x', title: 'Uno' });
    store.update((d) => d.tasks.push(t));
    const first = store.data.tasks[0].updatedAt;
    expect(store.pending().map((c) => c.id)).toEqual(['x']);
    store.update(() => { store.data.tasks[0].title = 'Dos'; });
    expect(store.data.tasks[0].updatedAt).toBeGreaterThan(first);
  });

  it('una actualización sin cambios no marca nada', () => {
    store.acknowledge(store.pending(), 5);
    store.update(() => {});
    expect(store.pendingCount).toBe(0);
  });

  it('borrar deja una lápida', () => {
    store.update((d) => { d.tasks = d.tasks.filter((t) => t.id !== 'x'); });
    expect(store.pending()).toMatchObject([{ id: 'x', kind: 'task', deleted: true }]);
  });

  it('acknowledge no borra lo que volvió a cambiar mientras se subía', () => {
    store.update((d) => d.tasks.push(newTask({ id: 'y', title: 'A' })));
    const sent = store.pending();
    store.update(() => { store.data.tasks.find((t) => t.id === 'y')!.title = 'B'; });
    store.acknowledge(sent, 9);
    expect(store.pending().map((c) => c.id)).toEqual(['y']);
    expect(store.sync.cursor).toBe(9);
  });

  it('applyRemote: gana lo más reciente y no se marca para subir', () => {
    store.acknowledge(store.pending(), 10);
    const local = store.data.tasks.find((t) => t.id === 'y')!;
    store.applyRemote([{ kind: 'task', id: 'y', updatedAt: local.updatedAt - 10, data: { ...local, title: 'Vieja' } }]);
    expect(store.data.tasks.find((t) => t.id === 'y')!.title).toBe('B');
    store.applyRemote([{ kind: 'task', id: 'y', updatedAt: local.updatedAt + 10, data: { ...local, title: 'Remota', updatedAt: local.updatedAt + 10 } }]);
    expect(store.data.tasks.find((t) => t.id === 'y')!.title).toBe('Remota');
    store.applyRemote([{ kind: 'task', id: 'z', updatedAt: 1, data: { id: 'z', title: 'Nueva remota', updatedAt: 1 } }]);
    expect(store.data.tasks.find((t) => t.id === 'z')).toMatchObject({ title: 'Nueva remota', checklist: [], repeat: null });
    expect(store.pendingCount).toBe(0);
    store.applyRemote([{ kind: 'task', id: 'z', updatedAt: 2, deleted: true }]);
    expect(store.data.tasks.find((t) => t.id === 'z')).toBeUndefined();
    store.update(() => {});
    expect(store.pendingCount).toBe(0);
  });
});

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Europe/Madrid
BEGIN:STANDARD
DTSTART:19701025T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:yoga
DTSTART;TZID=Europe/Madrid:20261102T190000
DTEND;TZID=Europe/Madrid:20261102T200000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE;TZID=Europe/Madrid:20261207T190000
SUMMARY:Yoga
END:VEVENT
BEGIN:VEVENT
UID:yoga
RECURRENCE-ID;TZID=Europe/Madrid:20261214T190000
DTSTART;TZID=Europe/Madrid:20261214T180000
DTEND;TZID=Europe/Madrid:20261214T190000
SUMMARY:Yoga (adelantado)
END:VEVENT
BEGIN:VEVENT
UID:vacaciones
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261226
SUMMARY:Vacaciones
END:VEVENT
BEGIN:VEVENT
UID:cancel
DTSTART:20261210T100000Z
STATUS:CANCELLED
SUMMARY:Cancelado
END:VEVENT
END:VCALENDAR`;

describe('calendarios .ics', () => {
  const ev = expandIcs(ICS, '2026-12-01', '2026-12-31', { id: 'c', color: '#f00' });
  it('repeticiones semanales con fecha excluida y excepción movida', () => {
    const yoga = ev.filter((e) => e.title.startsWith('Yoga')).map((e) => [e.date, e.title]);
    expect(yoga).toEqual([
      ['2026-12-14', 'Yoga (adelantado)'],
      ['2026-12-21', 'Yoga'],
      ['2026-12-28', 'Yoga'],
    ]);
  });
  it('convierte la zona horaria del evento a la local', () => {
    const e = ev.find((x) => x.date === '2026-12-21')!;
    // 19:00 en Madrid = 18:00 UTC.
    expect(new Date(e.start).toISOString()).toBe('2026-12-21T18:00:00.000Z');
  });
  it('eventos de todo el día abarcan sus días sin incluir DTEND', () => {
    expect(ev.filter((e) => e.title === 'Vacaciones').map((e) => [e.date, e.time])).toEqual([['2026-12-24', null], ['2026-12-25', null]]);
  });
  it('omite cancelados', () => {
    expect(ev.some((e) => e.title === 'Cancelado')).toBe(false);
  });
});
