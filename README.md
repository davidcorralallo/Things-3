# Hecho

App de tareas personal para iPhone (y cualquier navegador), inspirada en la forma de trabajar de los
gestores de tareas tipo GTD. Es una web app instalable (PWA) con un servidor gratuito propio en
Cloudflare para sincronizar dispositivos y enviar recordatorios.

- **App:** https://davidcorralallo.github.io/Things-3/ (GitHub Pages)
- **Servidor:** https://hecho-api.davidcorralallo.workers.dev (Cloudflare Workers + D1, plan gratuito)

## Qué hace

**Organización**
- Entrada, **Hoy** (con *Esta noche* y los eventos de tu calendario), **Próximas** (día a día),
  Cuando sea, Algún día, Registro y Papelera.
- **Proyectos** con progreso, **secciones**, fecha de inicio, *Algún día* y fecha límite; **Áreas**.
- **Etiquetas** anidadas (una etiqueta dentro de otra) y **filtro por etiqueta** en cada lista.
- Búsqueda de tareas, notas, listas de comprobación, proyectos, áreas y etiquetas (sin tildes).

**Tareas**
- Notas, lista de comprobación (pegar varias líneas crea varios elementos), fecha, *Esta noche*,
  fecha límite, etiquetas, lista y sección.
- **Recordatorios** a una hora: llegan como notificación aunque la app esté cerrada.
- **Repeticiones**: cada N días/semanas/meses/años, días concretos de la semana, en fechas fijas
  o «X tiempo después de completarla».
- Duplicar, convertir en proyecto, compartir.
- Entrada rápida en lenguaje natural: `Llamar a Ana mañana a las 10 #trabajo`,
  `Gimnasio todos los lunes, miércoles y viernes a las 7`, `Leer esta noche`, `Cena 24/12`,
  `Limpiar el coche este fin de semana`, `Aprender piano algún día`.

**Gestos y atajos**
- Mantener pulsada una tarea y **arrastrar** para ordenar (también entre secciones, a *Esta noche*
  o a otro día en Próximas); los proyectos se arrastran entre áreas.
- **Deslizar a la derecha**: seleccionar (selección múltiple con barra: Cuándo, Mover, Hecho, Borrar).
- **Deslizar a la izquierda**: selector *Cuándo* con calendario.
- En el ordenador: `N` nueva tarea, `/` o `Ctrl/Cmd+K` buscar, `Ctrl/Cmd+clic` seleccionar varias.

**Servidor (Ajustes)**
- **Sincronización** entre dispositivos: el primero se activa con un botón; los demás se vinculan
  con un código de 6 cifras que caduca en 10 minutos. Lista de dispositivos y desvinculación.
- **Notificaciones** (Web Push, iOS 16.4+ con la app en la pantalla de inicio).
- **Número en el icono** con las tareas de Hoy.
- **Calendarios** suscritos (.ics de iCloud, Google, Outlook…) visibles en Hoy y Próximas.
- **Atajos y Siri**: clave para crear tareas desde la app Atajos, Siri o la hoja de Compartir.
- Copia de seguridad (exportar/importar JSON).

## Lo que una web app no puede hacer

Widgets en la pantalla de inicio, complicación del Apple Watch, integración nativa con Siri
(se cubre con Atajos), leer directamente el calendario del iPhone (se cubre con la suscripción .ics)
y la dirección de correo para enviar tareas (necesitaría un dominio propio en Cloudflare).

## Instalar en el iPhone

1. Abre la dirección de la app en **Safari** → **Compartir** → **Añadir a pantalla de inicio**.
2. Abre la app desde el icono → **Ajustes** → **Activar (es mi primer dispositivo)**.
3. En Ajustes → **Activar notificaciones** → **Permitir**.

## Arquitectura

```
src/         App (Vite + TypeScript, sin framework)
  model.ts     Datos, vistas, fechas, repeticiones y lenguaje natural (sin DOM; lo usa también el servidor)
  store.ts     Datos locales + registro de cambios pendientes de sincronizar
  sync.ts      Cliente del servidor: vinculación, sincronización, push, calendarios
  calendar.ts  Caché de eventos; ics.ts los lee (se carga solo si hay calendarios)
  main.ts      Interfaz
public/sw.js Service worker: modo sin conexión y notificaciones
server/      Cloudflare Worker
  src/index.ts    API: /api/register, /api/pair/*, /api/sync, /api/push*, /api/tasks, /api/ics, /api/devices
  src/webpush.ts  Web Push sin dependencias (RFC 8291 + VAPID RFC 8292)
  migrations/     Esquema de la base de datos D1
```

La sincronización guarda cada entidad con su `updatedAt`; gana el cambio más reciente y los borrados
viajan como «lápidas». Un cron cada minuto envía los recordatorios vencidos.

## Desarrollo

```bash
npm install
npm run dev          # app en local (usa el servidor de producción; VITE_API_URL para otro)
npm test             # tests unitarios (modelo, repeticiones, sincronización, calendarios, cifrado push)
npm run test:server  # servidor completo en local (Wrangler + D1 local + servicio push simulado)
npm run test:e2e     # iPhone emulado + ordenador sincronizando contra el servidor local
npm run build        # build de producción en dist/
```

### Desplegar el servidor

Necesita un token de API de Cloudflare (Workers Scripts: Edit, D1: Edit).

```bash
cd server
npx wrangler d1 migrations apply hecho --remote   # solo si hay migraciones nuevas
npx wrangler deploy
```

La clave privada VAPID es un secreto del Worker (`wrangler secret put VAPID_PRIVATE`); la pública
está en `server/wrangler.jsonc`. Si se cambian, cada dispositivo debe volver a activar las notificaciones.
La app se publica sola en GitHub Pages con cada push a `main`.

### Límites del plan gratuito de Cloudflare

100.000 peticiones al día y 10 ms de CPU por petición: de sobra para uso personal
(cada dispositivo sincroniza como mucho una vez por minuto con la app abierta).
