// Prueba de extremo a extremo sobre el build de producción, emulando un iPhone 14 Pro Max.
// Uso: npm run build && npm run test:e2e   (SHOTS=dir guarda capturas)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 4179;
const URL = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS;

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((ok, fail) => {
  server.stdout.on('data', (d) => d.toString().includes(String(PORT)) && ok());
  server.on('exit', () => fail(new Error('vite preview no arrancó')));
});

const { defaultBrowserType, ...iphone } = devices['iPhone 14 Pro Max'];
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...iphone, locale: 'es-ES' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Mudanza' : undefined));

const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const count = (sel) => page.locator(sel).count();
// Espera (hasta 3 s) a que la pantalla llegue al estado esperado antes de comprobarlo.
const waitCount = async (sel, n, msg) => {
  await page.waitForFunction(([s, k]) => document.querySelectorAll(s).length === k, [sel, n], { timeout: 3000 }).catch(() => {});
  assert.equal(await count(sel), n, msg);
};
const waitText = async (sel, re) => {
  await page.waitForFunction(([s, src]) => new RegExp(src).test(document.querySelector(s)?.innerText ?? ''), [sel, re.source], { timeout: 3000 }).catch(() => {});
  assert.match(await page.locator(sel).first().innerText(), re);
};
const step = (name) => console.log('✓', name);

try {
  await page.goto(URL);
  await page.waitForSelector('.nav');
  await shot('1-inicio');
  step('carga la pantalla de inicio');

  await page.click('a[href="#inbox"]');
  await waitCount('.task', 4, 'Entrada con las 4 tareas de bienvenida');
  await shot('2-entrada');
  step('Entrada muestra las tareas de bienvenida');

  // Entrada rápida con lenguaje natural desde Hoy
  await page.goto(URL + '#today');
  await page.click('.fab');
  await page.fill('#quick-input', 'Llamar al dentista #salud');
  await page.press('#quick-input', 'Enter');
  await page.fill('#quick-input', 'Leer un capítulo esta noche');
  await page.press('#quick-input', 'Enter');
  await page.fill('#quick-input', 'Comprar pan mañana #casa');
  await page.press('#quick-input', 'Enter');
  await page.click('#sheet [data-action=close]');
  await waitCount('main .task', 2, 'Hoy: dentista + noche');
  await waitText('main h3.section', /Esta noche/);
  await shot('3-hoy');
  step('entrada rápida: hoy, esta noche y etiquetas');

  await page.goto(URL + '#upcoming');
  await waitText('main', /Comprar pan/);
  await waitText('main .date-head', /Mañana/);
  step('"mañana" va a Próximas');

  // Completar: sigue visible en la pantalla, desaparece al salir y llega al Registro
  await page.goto(URL + '#today');
  await page.locator('.task', { hasText: 'Llamar al dentista' }).locator('.check').click();
  await waitCount('main .task.done', 1);
  await page.goto(URL + '#home');
  await page.goto(URL + '#today');
  await waitCount('main .task', 1, 'la completada ya no está en Hoy');
  await page.goto(URL + '#logbook');
  await waitText('main', /Llamar al dentista/);
  step('completar mueve la tarea al Registro');

  // Proyecto + editor
  await page.goto(URL + '#home');
  await page.click('[data-action=new-list]');
  await page.fill('#sheet input[name=title]', 'Viaje a Lisboa');
  await page.click('#sheet button[type=submit]');
  await page.waitForURL(/#project\//);
  await page.click('.fab');
  await page.fill('#quick-input', 'Reservar hotel');
  await page.press('#quick-input', 'Enter');
  await page.fill('#quick-input', 'Sacar billetes');
  await page.press('#quick-input', 'Enter');
  await page.click('#sheet [data-action=close]');
  await waitCount('main .task', 2);

  await page.locator('.task-main', { hasText: 'Reservar hotel' }).click();
  await page.fill('.ed-notes', 'Cerca de Alfama');
  await page.click('[data-action=cl-add]');
  await page.locator('.checklist input').first().fill('Comparar precios');
  await page.click('[data-action=cl-add]');
  await page.locator('.checklist input').nth(1).fill('Pagar');
  const in3 = new Date(Date.now() + 3 * 86400000);
  const iso3 = `${in3.getFullYear()}-${String(in3.getMonth() + 1).padStart(2, '0')}-${String(in3.getDate()).padStart(2, '0')}`;
  await page.locator('[data-field=deadline]').fill(iso3);
  await page.selectOption('[data-field=when]', 'today');
  await page.fill('[data-field=tags]', 'viajes, urgente');
  await shot('4-editor');
  await page.click('#sheet [data-action=close]');
  const hotel = await page.locator('.task', { hasText: 'Reservar hotel' }).innerText();
  assert.match(hotel, /Quedan 3 d/);
  assert.match(hotel, /0\/2/);
  assert.match(hotel, /viajes/);
  await page.locator('.task', { hasText: 'Sacar billetes' }).locator('.check').click();
  await shot('5-proyecto');
  step('proyecto con notas, lista, fecha límite y etiquetas');

  await page.goto(URL + '#today');
  await waitText('main', /Reservar hotel[\s\S]*Viaje a Lisboa/);
  step('la tarea del proyecto aparece en Hoy con su proyecto');

  // Persistencia tras recargar
  await page.reload();
  await page.waitForSelector('main .task');
  await waitText('main', /Reservar hotel/);
  step('los datos persisten al recargar');

  // Búsqueda sin tildes
  await page.goto(URL + '#home');
  await page.fill('#search', 'capitulo');
  await waitCount('#search-results .task', 1);
  step('búsqueda sin tildes');
  await page.fill('#search', '');
  await shot('6-inicio-con-datos');

  // Papelera y deshacer
  await page.goto(URL + '#inbox');
  const before = await count('main .task');
  await page.locator('main .task-main').first().click();
  await page.click('[data-action=trash]');
  await waitCount('main .task', before - 1);
  await page.click('#toast button');
  await waitCount('main .task', before);
  step('eliminar y deshacer');

  // Funciona sin conexión (service worker)
  await page.goto(URL);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('.nav');
  await ctx.setOffline(false);
  step('carga sin conexión');

  // Modo oscuro
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(URL + '#today');
  await shot('7-hoy-oscuro');

  assert.deepEqual(errors, [], 'sin errores en consola');
  step('sin errores en consola');
  console.log('\nTodas las pruebas e2e han pasado.');
} finally {
  await browser.close();
  server.kill();
}
