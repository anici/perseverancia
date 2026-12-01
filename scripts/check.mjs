// npm run check: abre la página en Chrome headless (el Chrome instalado, sin descargar navegadores),
// guarda capturas en screenshots/ y lista los errores de consola.
//   check.png        → vista inicial
//   check-drive.png  → tras manejar el rover unos segundos con W + A (para ver huellas y seguimiento)
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const CHROME_PATHS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
].filter(Boolean);
const executablePath = CHROME_PATHS.find((p) => existsSync(p));
if (!executablePath) {
  console.error('No encontré Chrome. Define CHROME_PATH.');
  process.exit(2);
}

const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
// maxdt=1: la simulación avanza en tiempo real aunque SwiftShader dé pocos fps
const url = 'http://localhost:5199/?maxdt=1';

const problems = [];
const logs = [];
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[console.${m.type()}] ${m.text()}`);
    else if (m.type() === 'log' || m.type() === 'info') logs.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));

  await page.goto(url, { waitUntil: 'load' });
  const ready = await page.waitForFunction(() => window.__sceneReady === true, null, { timeout: 120000 })
    .then(() => true)
    .catch(() => { problems.push('[timeout] la escena no marcó window.__sceneReady en 120 s'); return false; });
  await page.waitForTimeout(1500);

  mkdirSync('screenshots', { recursive: true });
  const shot1 = path.resolve('screenshots/check.png');
  await page.screenshot({ path: shot1 });
  console.log(`Captura: ${shot1}`);

  if (ready) {
    const before = await page.evaluate(() => ({ ...window.__rover?.pos }));
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(3500);
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(2500);
    await page.keyboard.up('KeyA');
    await page.waitForTimeout(1500);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(2500);
    const after = await page.evaluate(() => ({ ...window.__rover?.pos }));
    const moved = Math.hypot(after.x - before.x, after.z - before.z);
    console.log(`Rover recorrió ${moved.toFixed(1)} m con WASD`);
    if (!(moved > 1)) problems.push('[drive] el rover no se movió al pulsar W');
    const shot2 = path.resolve('screenshots/check-drive.png');
    await page.screenshot({ path: shot2 });
    console.log(`Captura: ${shot2}`);
  }
} finally {
  await browser.close();
  await server.close();
}

if (logs.length) {
  console.log('\nConsola de la página:');
  for (const l of logs) console.log('  ' + l.replace(/\n/g, '\n  '));
}
if (problems.length) {
  console.log(`\n${problems.length} error(es):`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('\n0 errores');
