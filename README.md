# Hecho

App de tareas personal para iPhone, inspirada en la forma de trabajar de los gestores de tareas tipo GTD.
Es una web app instalable (PWA): se añade a la pantalla de inicio desde Safari, funciona sin conexión y
guarda los datos solo en el dispositivo.

## Qué hace

- **Entrada**: todo lo que apuntas sin fecha ni lista.
- **Hoy** (con la sección **Esta noche**): tareas con fecha de hoy o anterior, y las que vencen.
- **Próximas**: tareas con fecha futura, agrupadas por día.
- **Cuando sea**: todo lo activo que no está en Entrada ni en Algún día.
- **Algún día**: ideas sin presión.
- **Registro** y **Papelera**.
- **Proyectos** (con progreso) y **Áreas** que los agrupan; **etiquetas**; **búsqueda** sin tildes.
- Cada tarea: notas, lista de comprobación, fecha, fecha límite, etiquetas.
- Entrada rápida en lenguaje natural: `Comprar pan mañana #casa`, `Leer esta noche`,
  `Reunión el lunes`, `Cena 24/12`, `Aprender piano algún día`.
- Modo oscuro automático. Exportar e importar copia de seguridad (JSON) en Ajustes.

## Instalar en el iPhone

1. Abre la dirección de GitHub Pages del repositorio en **Safari**.
2. Botón **Compartir** → **Añadir a pantalla de inicio**.

## Desarrollo

```bash
npm install
npm run dev        # servidor de desarrollo
npm test           # tests unitarios (Vitest)
npm run build      # build de producción en dist/
npm run test:e2e   # prueba completa en Chromium emulando un iPhone 14 Pro Max (tras build)
npm run icons      # regenera los PNG a partir de public/icon.svg
```

Código: `src/model.ts` (datos, vistas y fechas, sin DOM), `src/store.ts` (persistencia en
localStorage), `src/main.ts` (interfaz), `public/sw.js` (modo sin conexión).
