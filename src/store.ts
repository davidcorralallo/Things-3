import { Data, emptyData, isData, newTask } from './model';

const KEY = 'hecho:data';

function load(): Data {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isData(parsed)) return parsed;
    }
  } catch {
    /* datos corruptos: se empieza de cero sin borrar la copia antigua */
  }
  return seed();
}

/** Contenido de bienvenida la primera vez que se abre la app. */
function seed(): Data {
  const d = emptyData();
  d.tasks.push(
    newTask({ title: 'Toca el círculo para completar una tarea', order: 1 }),
    newTask({ title: 'Toca el texto de una tarea para abrirla y añadir notas, fechas o una lista', order: 2 }),
    newTask({ title: 'Pulsa + y escribe "Comprar pan mañana #casa"', order: 3 }),
    newTask({
      title: 'Añade esta app a tu pantalla de inicio',
      notes: 'En Safari: botón Compartir → "Añadir a pantalla de inicio".',
      order: 4,
    }),
  );
  return d;
}

type Listener = () => void;

class Store {
  data: Data = load();
  private listeners: Listener[] = [];

  subscribe(fn: Listener) {
    this.listeners.push(fn);
  }

  update(fn: (d: Data) => void) {
    fn(this.data);
    this.save();
    this.listeners.forEach((l) => l());
  }

  replace(d: Data) {
    this.update((cur) => Object.assign(cur, d));
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (e) {
      alert('No se han podido guardar los cambios: ' + (e as Error).message);
    }
  }
}

export const store = new Store();

// Pide al sistema que no borre los datos si falta espacio.
navigator.storage?.persist?.().catch(() => {});
