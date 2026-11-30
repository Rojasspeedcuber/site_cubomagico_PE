import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import nextConfig from '../next.config.ts';

// WCA notation, including bandaged turns, dial directions/rotation, wide moves and tips.
const fixtures = [
  ['222', 'R U F2'], ['333', 'R U F2'], ['444', 'Rw U 2F'], ['555', 'Rw2 U 2F'],
  ['666', "3Rw2 2Fw U'"], ['777', "3Rw2 3Fw U'"], ['333bf', 'R U F2 x'],
  ['333fm', "R' U' F F2 R' U' F"], ['333oh', 'R U F2'],
  ['clock', 'UR3+ DR2- DL5+ UL6+ U4- R3+ D1- L6+ ALL1+ y2 U2- R1+ D0+ L5+ ALL6+'],
  ['minx', 'R++ D-- R-- D++ U\nR-- D-- R++ D-- U\''], ['pyram', "R U' L b u'"],
  ['skewb', "R U' B L"], ['sq1', '(1, 0) / (3, 0) / (0, 3) /'],
  ['444bf', 'Rw U 2F x'], ['555bf', 'Rw2 U 2F x'], ['333mbf', 'R U F2'],
];

test('Chromium draws scrambled sticker states for all 17 events under the real CSP without external requests', { timeout: 60_000 }, async (t) => {
  const bundle = await build({
    stdin: { contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import ScrambleDiagram from './components/ScrambleDiagram.tsx';
      const fixtures = ${JSON.stringify(fixtures)};
      function Fixture() {
        const [scramble, setScramble] = useState('R');
        return <><div id="diagrams" style={{maxWidth: '286px'}}>
          {fixtures.map(([event, alg]) => <ScrambleDiagram key={event} puzzle={event} scramble={alg} label={event}/>)}
          <ScrambleDiagram puzzle="333" scramble="R R'" label="solved" />
          <section id="update"><code>{scramble}</code><ScrambleDiagram puzzle="333" scramble={scramble} label="update" /></section>
        </div>
        <button onClick={() => setScramble('U')}>Update scramble</button>
        <button onClick={() => setScramble('<img>')}>Invalid scramble</button></>;
      }
      createRoot(document.getElementById('root')).render(<Fixture />);`,
      resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx',
    },
    bundle: true, write: false, outdir: '/bundle', splitting: true, format: 'esm',
    platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const files = new Map(bundle.outputFiles.map(file => [file.path.replace('/bundle/', '/'), file.text]));
  const csp = (await nextConfig.headers!())[0].headers.find(header => header.key === 'Content-Security-Policy')?.value;
  assert.ok(csp);
  assert.match(csp, /connect-src 'self'(?:;|$)/);
  assert.doesNotMatch(csp, /'unsafe-eval'|blob:/);
  const server = createServer((req, res) => {
    res.setHeader('Content-Security-Policy', csp);
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"></head><body><div id="root"></div><script src="/stdin.js" type="module"></script></body></html>');
    } else if (files.has(req.url ?? '')) {
      res.setHeader('Content-Type', 'application/javascript');
      res.end(files.get(req.url ?? ''));
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 750 } });
  const blocked: string[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(count => {
    const images = [...document.querySelectorAll('img')];
    return images.length === count && images.every(img => img.complete && img.naturalWidth > 0);
  }, fixtures.length + 2, { timeout: 15_000 });

  const results = await page.locator('img').evaluateAll(images => images.map(el => {
    const img = el as HTMLImageElement;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 80, 80);
    const { data } = ctx.getImageData(0, 0, 80, 80);
    const colors = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 255) colors.add(data[i] * 65536 + data[i + 1] * 256 + data[i + 2]);
    }
    return { label: img.alt, src: img.src.startsWith('data:image/svg+xml'), colors: colors.size,
      right: img.getBoundingClientRect().right, pixels: canvas.toDataURL() };
  }));
  assert.deepEqual(results.slice(0, fixtures.length).map(result => result.label), fixtures.map(([event]) => event));
  assert.ok(results.every(result => result.right <= 320 && result.src && result.colors > 4));
  const byLabel = new Map(results.map(result => [result.label, result.pixels]));
  assert.notEqual(byLabel.get('333'), byLabel.get('solved'));
  assert.equal(byLabel.get('333mbf'), byLabel.get('333'));
  assert.equal(byLabel.get('333oh'), byLabel.get('333'));

  const liveImg = page.getByRole('img', { name: 'update' });
  const initial = await liveImg.getAttribute('src');
  await page.getByRole('button', {name: 'Update scramble'}).click();
  await page.waitForFunction(previous => {
    const img = document.querySelector<HTMLImageElement>('#update img');
    return img?.complete && img.naturalWidth && img.src !== previous;
  }, initial);
  await page.getByRole('button', {name: 'Invalid scramble'}).click();
  await page.getByText('Diagrama indisponível.').waitFor();
  assert.equal(await liveImg.count(), 0);
  assert.equal(await page.locator('#update code').textContent(), '<img>');
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);

  if (process.env.SCRAMBLE_DIAGRAM_SCREENSHOT) {
    await page.setViewportSize({ width: 1152, height: 1000 });
    await page.locator('#diagrams').evaluate(grid => {
      grid.setAttribute('style', 'display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px');
      [...grid.querySelectorAll('img')].forEach(img => {
        const cell = document.createElement('figure');
        cell.style.margin = '0';
        const caption = document.createElement('figcaption');
        caption.textContent = img.alt;
        img.replaceWith(cell);
        cell.append(img, caption);
      });
    });
    await page.locator('#diagrams').screenshot({ path: process.env.SCRAMBLE_DIAGRAM_SCREENSHOT });
  }
});
