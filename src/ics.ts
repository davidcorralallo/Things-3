// Lectura de calendarios .ics (se carga solo si hay calendarios: la librería pesa).
import ICAL from 'ical.js';
import { addDays, isoDate } from './model';
import type { Calendar } from './model';
import type { CalEvent } from './calendar';

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Expande los eventos (incluidas repeticiones y excepciones) entre dos fechas, ambas incluidas. */
export function expandIcs(text: string, from: string, to: string, cal: Pick<Calendar, 'id' | 'color'>): CalEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(tz);

  const rangeStart = ICAL.Time.fromDateString(from);
  const rangeEnd = ICAL.Time.fromDateString(addDays(to, 1));
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const v of root.getAllSubcomponents('vevent')) {
    const e = new ICAL.Event(v);
    if (e.isRecurrenceException()) exceptions.push(e);
    else masters.set(e.uid, e);
  }
  for (const ex of exceptions) masters.get(ex.uid)?.relateException(ex);

  const out: CalEvent[] = [];
  const push = (title: string, start: ICAL.Time, end: ICAL.Time | null) => {
    if (start.isDate) {
      // Todo el día: una entrada por cada día que abarca (DTEND no incluido).
      let d = start.toString().slice(0, 10);
      const last = end ? addDays(end.toString().slice(0, 10), -1) : d;
      for (let i = 0; i < 60 && d <= last; i++, d = addDays(d, 1)) {
        if (d >= from && d <= to) out.push({ title, date: d, time: null, start: new Date(d + 'T00:00').getTime(), calendarId: cal.id, color: cal.color });
      }
    } else {
      const js = start.toJSDate();
      const date = isoDate(js);
      if (date >= from && date <= to) out.push({ title, date, time: hhmm(js), start: js.getTime(), calendarId: cal.id, color: cal.color });
    }
  };

  for (const e of masters.values()) {
    if (e.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
    if (!e.isRecurring()) {
      if (e.startDate && e.startDate.compare(rangeEnd) < 0 && (e.endDate ?? e.startDate).compare(rangeStart) >= 0) {
        push(e.summary || '(sin título)', e.startDate, e.endDate);
      }
      continue;
    }
    const it = e.iterator();
    for (let n = it.next(), guard = 0; n && guard < 20000; n = it.next(), guard++) {
      if (n.compare(rangeEnd) >= 0) break;
      const occ = e.getOccurrenceDetails(n);
      if ((occ.endDate ?? occ.startDate).compare(rangeStart) < 0) continue;
      if (occ.item.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
      push(occ.item.summary || '(sin título)', occ.startDate, occ.endDate);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

