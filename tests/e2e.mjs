// Prueba de extremo a extremo: un iPhone 14 Pro Max emulado y un ordenador, contra el servidor en local.
// Uso: npm run test:e2e   (SHOTS=carpeta guarda capturas)
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { startLocalServer } from './local-server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = new URL('..', import.meta.url).pathname;
const PORT = 4180;
const APP = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS;
const step = (s) => console.log('✓', s);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = iso(new Date());

// Calendario .ics de prueba con un evento hoy a las 10:00 (hora local).
const ics = createServer((_req, res) => {
  const d = TODAY.replace(/-/g, '');
  res.writeHead(200, { 'Content-Type': 'text/calendar' });
  res.end(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:e1\r\nDTSTART:${d}T100000\r\nDTEND:${d}T110000\r\nSUMMARY:Reunión con Laura\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
}).listen(4192);

const server = await startLocalServer(8799);
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', 'dist-test', '--emptyOutDir'], {
  cwd: root, env: { ...process.env, VITE_API_URL: server.url }, stdio: 'pipe',
});
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist-test', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((ok, fail) => {
  preview.stdout.on('data', (d) => d.toString().includes(String(PORT)) && ok());
  preview.on('exit', () => fail(new Error('vite preview no arrancó')));
});

const browser = await chromium.launch();
const { defaultBrowserType, ...iphone } = devices['iPhone 14 Pro Max'];
const ctxA = await browser.newContext({ ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid' });
const ctxB = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'es-ES', timezoneId: 'Europe/Madrid' });
const A = await ctxA.newPage();
const B = await ctxB.newPage();
const errors = [];
for (const [name, p] of [['iPhone', A], ['PC', B]]) {
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
}
let promptAnswer = '';
for (const p of [A, B]) p.on('dialog', (d) => { if (d.type() === 'alert') console.log('alerta:', d.message()); d.accept(d.type() === 'prompt' ? promptAnswer : undefined); });

const shot = async (name, page = A) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const waitCount = async (page, sel, n, msg) => {
  await page.waitForFunction(([s, k]) => document.querySelectorAll(s).length === k, [sel, n], { timeout: 5000 }).catch(() => {});
  assert.equal(await page.locator(sel).count(), n, msg);
};
const waitText = async (page, sel, re, msg) => {
  await page.waitForFunction(([s, src]) => new RegExp(src).test(document.querySelector(s)?.innerText ?? ''), [sel, re.source], { timeout: 8000 }).catch(() => {});
  assert.match(await page.locator(sel).first().innerText(), re, msg);
};
const quickAdd = async (page, ...texts) => {
  await page.click('.fab');
  for (const t of texts) { await page.fill('#quick-input', t); await page.press('#quick-input', 'Enter'); }
  await page.click('#sheet [data-action=close]');
};
// Gesto de deslizar con eventos táctiles reales (CDP).
const cdpA = await ctxA.newCDPSession(A);
async function swipe(page, cdp, text, dx) {
  const box = await page.locator('li.task', { hasText: text }).first().boundingBox();
  const y = box.y + box.height / 2;
  const x0 = box.x + box.width / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 8, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(120);
}

try {
  // ---------- iPhone: uso local ----------
  await A.goto(APP);
  await A.waitForSelector('.nav');
  await A.click('a[href="#inbox"]');
  await waitCount(A, 'main .task', 5, 'Entrada con las 5 tareas de bienvenida');
  step('primera carga con tareas de bienvenida');

  await A.goto(APP + '#today');
  await quickAdd(A, 'Llamar al dentista #salud', 'Leer un capítulo esta noche', 'Regar plantas cada lunes a las 9', 'Vitaminas cada día a las 8 #salud');
  await waitText(A, 'main', /Llamar al dentista[\s\S]*Vitaminas[\s\S]*Esta noche[\s\S]*Leer un capítulo/);
  assert.match(await A.locator('li.task', { hasText: 'Vitaminas' }).innerText(), /08:00/);
  step('entrada rápida con hora, noche, repetición y etiquetas');

  // Filtro de etiquetas
  await A.click('.tag-bar [data-id="salud"]');
  await waitCount(A, 'main li.task', 2, 'filtro #salud');
  await shot('01-hoy-filtro');
  await A.click('.tag-bar [data-id=""]');
  step('filtrar por etiqueta');

  // Completar una tarea que se repite crea la siguiente
  await A.locator('li.task', { hasText: 'Vitaminas' }).locator('.check').click();
  await waitText(A, '#toast', /Se repetirá: Mañana/);
  await A.goto(APP + '#upcoming');
  await waitText(A, 'main', /Mañana[\s\S]*Vitaminas/);
  await waitText(A, 'main', /Regar plantas/);
  await shot('02-proximas');
  step('repeticiones: al completar aparece la siguiente');

  // Deslizar a la derecha selecciona; barra de selección; mover en bloque
  await A.goto(APP + '#inbox');
  await A.waitForSelector('main li.task');
  await swipe(A, cdpA, 'Toca el cuadrado', 120);
  await swipe(A, cdpA, 'Mantén pulsada', 120);
  await waitText(A, '.selbar .sel-count', /2/);
  await shot('03-seleccion');
  await A.click('[data-action=sel-when]');
  await A.click('#sheet [data-action=when-set][data-id=tomorrow]');
  await waitCount(A, 'main li.task', 3, 'las dos seleccionadas salen de Entrada');
  step('deslizar para seleccionar varias y darles fecha a la vez');

  // Deslizar a la izquierda abre "Cuándo"; calendario
  await swipe(A, cdpA, 'Pulsa +', -120);
  await A.waitForSelector('#sheet .cal');
  await shot('04-cuando');
  const in10 = iso(new Date(Date.now() + 10 * 86400000));
  if (in10.slice(0, 7) !== TODAY.slice(0, 7)) await A.click('#sheet [data-action=cal-next]');
  await A.click(`#sheet [data-action=when-date][data-id="${in10}"]`);
  await waitCount(A, 'main li.task', 2);
  step('deslizar a la izquierda abre el selector con calendario');

  // Editor: recordatorio, repetición personalizada, fecha límite
  await A.locator('.task-main', { hasText: 'Añade esta app' }).click();
  await A.fill('#sheet [data-field=reminder]', '18:30');
  await A.locator('#sheet [data-field=reminder]').dispatchEvent('change');
  await A.click('#sheet [data-action=editor-repeat]');
  await A.selectOption('#sheet select[name=freq]', 'week');
  // Viene marcado el día de hoy: se deja solo lunes y miércoles, tocando las etiquetas como haría una persona.
  for (const d of ['0', '1', '2', '3', '4', '5', '6']) {
    const box = A.locator(`#sheet input[name=wd][value="${d}"]`);
    if ((await box.isChecked()) !== (d === '1' || d === '3')) await A.locator(`#sheet input[name=wd][value="${d}"] + span`).click();
  }
  await A.click('#sheet button[type=submit]');
  await waitText(A, '#sheet', /Cada lunes y miércoles/);
  await shot('05-editor');
  await A.click('#sheet [data-action=close]');
  await A.goto(APP + '#anytime');
  await A.goto(APP + '#upcoming');
  await waitText(A, 'main', /Añade esta app[\s\S]*18:30/);
  step('editor: recordatorio y repetición personalizada');

  // Proyecto con secciones
  await A.goto(APP + '#home');
  await A.click('[data-action=new-list]');
  await A.fill('#sheet input[name=title]', 'Viaje a Lisboa');
  await A.click('#sheet button[type=submit]');
  await A.waitForURL(/#project\//);
  await quickAdd(A, 'Renovar pasaporte');
  promptAnswer = 'Alojamiento';
  await A.click('[data-action=menu]');
  await A.click('#sheet [data-action=add-heading]');
  await A.click('main [data-action=heading-menu]');
  await A.click('#sheet [data-action=heading-add-task]');
  await A.fill('#quick-input', 'Reservar hotel');
  await A.press('#quick-input', 'Enter');
  await A.click('#sheet [data-action=close]');
  await waitText(A, 'main', /Renovar pasaporte[\s\S]*Alojamiento[\s\S]*Reservar hotel/);
  await shot('06-proyecto');
  step('proyecto con secciones');

  // Arrastrar para reordenar (con ratón en el PC más abajo) — aquí, Entrada en el iPhone con pulsación larga
  await A.goto(APP + '#inbox');
  await quickAdd(A, 'Primera', 'Segunda');
  await waitText(A, 'main', /Primera[\s\S]*Segunda/);
  const src = await A.locator('li.task', { hasText: 'Segunda' }).boundingBox();
  const dst = await A.locator('li.task', { hasText: 'Primera' }).boundingBox();
  const cx = src.x + 120;
  await cdpA.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: src.y + src.height / 2 }] });
  await A.waitForTimeout(450);
  for (let i = 1; i <= 12; i++) {
    await cdpA.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: src.y + src.height / 2 - ((src.y - dst.y + 10) * i) / 12 }] });
    await A.waitForTimeout(16);
  }
  await cdpA.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await A.waitForTimeout(300);
  await A.reload();
  await waitText(A, 'main', /Segunda[\s\S]*Primera/, 'el nuevo orden se guarda');
  step('mantener pulsado y arrastrar para reordenar');

  // ---------- Sincronización ----------
  await A.goto(APP + '#home');
  await A.click('[data-action=settings]');
  await A.click('#sheet [data-action=register]');
  await waitText(A, '#sheet .status-line', /Sincronizado/);
  assert.match(await A.locator('#sheet').innerText(), /En iPhone, las notificaciones solo funcionan con la app añadida/);
  await A.click('#sheet [data-action=pair-start]');
  await A.waitForSelector('#sheet .code');
  const code = (await A.locator('#sheet .code').innerText()).replace(/\D/g, '');
  await shot('07-ajustes-codigo');
  step('activar sincronización y generar código de vinculación');

  await B.goto(APP);
  await B.waitForSelector('.nav');
  await B.click('[data-action=settings]');
  await B.fill('#sheet input[name=code]', code);
  await B.click('#sheet form[data-form=pair] button[type=submit]');
  await waitText(B, '#sheet .status-line', /Sincronizado/);
  await B.click('#sheet [data-action=close]');
  await B.goto(APP + '#today');
  await waitText(B, 'main', /Llamar al dentista/, 'el PC recibe las tareas del iPhone');
  await B.goto(APP + '#home');
  await waitText(B, 'main', /Viaje a Lisboa/);
  assert.equal(await B.locator('a[href="#inbox"] .count').innerText(), '3', 'sin duplicar las tareas de bienvenida');
  step('vincular el PC con el código: recibe todo, sin duplicados');

  // PC → iPhone (teclado: N abre la entrada rápida)
  await B.goto(APP + '#inbox');
  await B.keyboard.press('n');
  await B.fill('#quick-input', 'Desde el ordenador mañana a las 11');
  await B.press('#quick-input', 'Enter');
  await B.keyboard.press('Escape');
  await B.waitForTimeout(1800); // sincronización automática tras el cambio
  await A.goto(APP + '#upcoming');
  await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitText(A, 'main', /Desde el ordenador[\s\S]*11:00/, 'el iPhone recibe lo creado en el PC');
  step('lo creado en el PC llega al iPhone (con su recordatorio)');

  // iPhone → PC: completar y borrar
  await A.goto(APP + '#today');
  await A.locator('li.task', { hasText: 'Llamar al dentista' }).locator('.check').click();
  await A.waitForTimeout(1800);
  await B.goto(APP + '#logbook');
  await B.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitText(B, 'main', /Llamar al dentista/, 'la completada llega al Registro del PC');
  step('completar en el iPhone se refleja en el PC');

  // Arrastrar con ratón en el PC (proyectos)
  await B.goto(APP + '#project/' + (await B.evaluate(() => JSON.parse(localStorage.getItem('hecho:data')).projects[0].id)));
  await waitText(B, 'main', /Renovar pasaporte/);
  const p1 = await B.locator('li.task', { hasText: 'Renovar pasaporte' }).boundingBox();
  const p2 = await B.locator('li.task', { hasText: 'Reservar hotel' }).boundingBox();
  await B.mouse.move(p1.x + 200, p1.y + p1.height / 2);
  await B.mouse.down();
  for (let i = 1; i <= 15; i++) await B.mouse.move(p1.x + 200, p1.y + p1.height / 2 + ((p2.y + p2.height - p1.y) * i) / 15);
  await B.mouse.up();
  await B.waitForTimeout(300);
  await waitText(B, 'main', /Alojamiento[\s\S]*Renovar pasaporte/, 'arrastrar a otra sección la mueve');
  step('arrastrar con ratón entre secciones');

  // ---------- Calendario ----------
  await A.goto(APP + '#home');
  await A.click('[data-action=settings]');
  await A.fill('#sheet form[data-form=cal] input[name=name]', 'Personal');
  await A.fill('#sheet form[data-form=cal] input[name=url]', 'http://localhost:4192/cal.ics');
  await A.click('#sheet form[data-form=cal] button[type=submit]');
  await waitText(A, '#sheet', /Personal/);
  await A.click('#sheet [data-action=close]');
  await A.goto(APP + '#today');
  await waitText(A, 'main .events', /10:00[\s\S]*Reunión con Laura/);
  await shot('08-hoy-calendario');
  step('eventos del calendario en Hoy');

  // ---------- Atajos / Siri ----------
  await A.goto(APP + '#home');
  await A.click('[data-action=settings]');
  await A.click('#sheet [data-action=shortcut-key]');
  await A.waitForSelector('#sheet .copy-row');
  const auth = await A.locator('#sheet .copy-row input').nth(1).inputValue();
  assert.match(auth, /^Bearer \S{20,}$/);
  const r = await fetch(`${server.url}/api/tasks`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Comprar pilas #casa' }) });
  assert.equal((await r.json()).when, 'Entrada');
  await A.click('#sheet [data-action=close]');
  await A.goto(APP + '#inbox');
  await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitText(A, 'main', /Comprar pilas/);
  step('clave para Atajos: una tarea enviada desde fuera llega a la app');

  // ---------- Sin conexión ----------
  await A.evaluate(() => navigator.serviceWorker.ready);
  await A.reload();
  await ctxA.setOffline(true);
  await A.reload();
  await A.waitForSelector('main');
  await A.goto(APP + '#today');
  await waitText(A, 'main', /Leer un capítulo/);
  await ctxA.setOffline(false);
  step('funciona sin conexión');

  await A.emulateMedia({ colorScheme: 'dark' });
  await A.goto(APP + '#home');
  await A.waitForTimeout(300);
  await shot('09-inicio-oscuro');

  assert.deepEqual(errors, [], 'sin errores en consola');
  step('sin errores en consola');
  console.log('\nTodas las pruebas e2e han pasado.');
} catch (e) {
  await A.screenshot({ path: '/tmp/e2e-fail-A.png' }).catch(() => {});
  await B.screenshot({ path: '/tmp/e2e-fail-B.png' }).catch(() => {});
  console.error('Errores de consola:', errors);
  for (const [n, p] of [['iPhone', A], ['PC', B]]) {
    console.error(n, await p.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('hecho:sync') ?? '{}');
      const d = JSON.parse(localStorage.getItem('hecho:data') ?? '{}');
      return { cursor: s.cursor, dirty: Object.keys(s.dirty ?? {}).length, linked: !!localStorage.getItem('hecho:auth'), last: localStorage.getItem('hecho:lastSync'), titles: (d.tasks ?? []).filter((t) => /ordenador/.test(t.title)).map((t) => [t.title, t.start, t.reminderTime]) };
    }).catch((e) => e.message));
  }
  throw e;
} finally {
  await browser.close();
  preview.kill();
  server.stop();
  ics.close();
}
