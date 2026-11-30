import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { chromium, type Route } from "@playwright/test";
import { build } from "esbuild";

const eventId = "championship";
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();
const first = { id: "first", eventId, name: "Abertura 3×3", puzzle: "333", format: "AO5", opensAt: iso(-3_600_000), closesAt: iso(3_600_000), number: 1, previousRoundId: null, advancement: null, multiCubeCount: 2, published: false, videoRequired: false };
const second = { ...first, id: "second", name: "Final 3×3", number: 2, previousRoundId: first.id, advancement: { type: "RANK", value: 8 } };
const clock = { ...first, id: "clock", name: "Primeira de Clock", puzzle: "clock" };
const event = { id: eventId, name: "Campeonato da comunidade", description: "", rules: "", organizerName: "Equipe", registrationOpen: iso(-3_600_000), registrationClose: iso(3_600_000), status: "OPEN", published: true, rounds: [first, second, clock], participantCount: 0, participants: [], myPuzzles: [] as string[] };
const person = { id: "person", displayName: "Pessoa" };
const json = (route: Route, data: unknown) => route.fulfill({ json: { data } });
const pathOf = (route: Route) => new URL(route.request().url()).pathname;

async function ui(t: TestContext, entry: "EventDetail" | "AdminView" | "EventsView", handler: (route: Route) => Promise<void>) {
  const bundle = await build({ stdin: { contents: `
    import { createRoot } from 'react-dom/client';
    import AppShell from './components/AppShell';
    import View from './components/${entry}';
    createRoot(document.getElementById('root')).render(<AppShell><View id="${eventId}" /></AppShell>);`, resolveDir: new URL('..', import.meta.url).pathname, loader: 'tsx' },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'next-router-context', setup(build) {
      build.onResolve({ filter: /^next\/(navigation|link)$/ }, args => ({ path: args.path, namespace: 'next-test' }));
      build.onLoad({ filter: /navigation/, namespace: 'next-test' }, () => ({ contents: 'export const usePathname = () => window.location.pathname;' }));
      build.onLoad({ filter: /link/, namespace: 'next-test' }, () => ({ contents: 'export default function Link(props) { return <a {...props} />; }', loader: 'jsx', resolveDir: new URL('..', import.meta.url).pathname }));
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html');
    res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : '<!doctype html><html lang="pt-BR"><div id="root"></div><script src="/bundle.js"></script></html>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  await page.route('**/api/**', async route => {
    if (pathOf(route) === '/api/session') return json(route, { ...person, role: entry === 'AdminView' ? 'ORGANIZER' : 'COMPETITOR' });
    if (pathOf(route) === '/api/content') return json(route, {});
    return handler(route);
  });
  await page.goto(`http://127.0.0.1:${address.port}/`);
  return { page, errors };
}

test('inscrição envia somente novas modalidades e carrega as modalidades já inscritas', async t => {
  const writes: unknown[] = [];
  const myPuzzles = ['333'];
  const { page, errors } = await ui(t, 'EventDetail', async route => {
    if (pathOf(route).endsWith('/register')) {
      writes.push(route.request().postDataJSON()); myPuzzles.push('clock');
      return json(route, { registered: true, puzzles: ['clock'] });
    }
    if (pathOf(route).endsWith('/rounds/first')) return json(route, { ...first, qualification: 'ELIGIBLE', canSubmit: false });
    return json(route, { ...event, myPuzzles });
  });
  const registration = page.locator('.registration-panel');
  await registration.waitFor();
  await registration.getByRole('heading', { name: 'Você está inscrito' }).waitFor();
  assert.equal(await registration.getByRole('checkbox', { name: /3×3/ }).isChecked(), true);
  assert.equal(await registration.getByRole('checkbox', { name: /3×3/ }).isDisabled(), true);
  assert.equal(await registration.getByRole('checkbox').count(), 2);
  await registration.getByRole('checkbox', { name: /Clock/ }).check();
  await registration.getByRole('button', { name: 'Adicionar à inscrição' }).click();
  await registration.getByText('Inscrição salva.', { exact: false }).waitFor();
  assert.equal(await registration.getByRole('checkbox', { name: /Clock/ }).isChecked(), true);
  assert.equal(await registration.getByRole('checkbox', { name: /Clock/ }).isDisabled(), true);
  assert.deepEqual(writes, [{ puzzles: ['clock'] }]);
  assert.deepEqual(errors, []);
});

test('inscrição encerrada desabilita novas modalidades sem esconder as confirmadas', async t => {
  const { page } = await ui(t, 'EventDetail', async route => {
    if (pathOf(route).includes('/rounds/')) return json(route, { ...first, qualification: 'ELIGIBLE', canSubmit: false });
    return json(route, { ...event, registrationClose: iso(-1_000), myPuzzles: ['333'] });
  });
  const registration = page.locator('.registration-panel');
  await registration.getByText('As inscrições não estão abertas.').waitFor();
  assert.equal(await registration.getByRole('checkbox', { name: /3×3/ }).isChecked(), true);
  assert.equal(await registration.getByRole('checkbox', { name: /Clock/ }).isDisabled(), true);
});

test('rodada mostra critério e elegibilidade pessoal, sem oferecer envio fora da permissão', async t => {
  let qualification = 'AWAITING_RESULTS';
  const { page } = await ui(t, 'EventDetail', async route => {
    if (pathOf(route).endsWith('/rounds/second')) return json(route, { ...second, qualification, canSubmit: false, scrambles: ['R U R\''] });
    if (pathOf(route).endsWith('/rounds/first')) return json(route, { ...first, qualification: 'ELIGIBLE', canSubmit: false });
    return json(route, { ...event, myPuzzles: ['333'] });
  });
  for (const [state, message] of [
    ['AWAITING_RESULTS', /Aguardando.*resultados da rodada anterior/i],
    ['NOT_QUALIFIED', /Você não se classificou/i],
    ['NOT_REGISTERED', /Você não está inscrito nesta modalidade/i],
    ['ELIGIBLE', /Você está habilitado/i],
  ] as const) {
    qualification = state;
    await page.reload();
    const final = page.getByRole('button', { name: /Final 3×3/ });
    await final.click();
    assert.match(await final.innerText(), /Rodada 2/);
    await page.getByText(/8 primeiros.*empates/i).waitFor();
    await page.getByText(message).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Embaralhamentos' }).count(), state === 'ELIGIBLE' ? 1 : 0);
    assert.equal(await page.getByRole('button', { name: 'Enviar para revisão' }).count(), 0);
  }
});

test('organização usa formatos da modalidade e configura o avanço na rodada seguinte', async t => {
  const writes: unknown[] = [];
  const draft = { ...event, status: 'DRAFT', published: false };
  const roundPath = `/api/admin/events/${eventId}/rounds`;
  const { page } = await ui(t, 'AdminView', async route => {
    const path = pathOf(route);
    if (path === '/api/admin/events') return json(route, [draft]);
    if (path.endsWith('/submissions')) return json(route, []);
    if (path === roundPath) {
      writes.push(route.request().postDataJSON());
      return json(route, {});
    }
    return json(route, draft);
  });
  await page.getByRole('button', { name: 'Gerenciar' }).click();
  await page.getByRole('button', { name: 'Adicionar rodada' }).click();
  const modal = page.getByRole('dialog');
  const puzzle = modal.getByLabel('Modalidade');
  assert.equal(await puzzle.locator('option').count(), 17);
  await puzzle.selectOption('333fm');
  assert.deepEqual(await modal.getByLabel('Formato').locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)), ['MO3', 'BO1', 'BO2']);
  assert.equal(await modal.getByLabel('Critério de avanço').count(), 0);
  await puzzle.selectOption('clock');
  await modal.getByLabel('Critério de avanço').selectOption('RESULT');
  await modal.getByLabel('Tempo a superar').fill('12,34');
  await modal.getByLabel('Nome da rodada').fill('Final de Clock');
  await modal.getByLabel('Abertura (Pernambuco)').fill('2030-01-02T09:00');
  await modal.getByLabel('Encerramento (Pernambuco)').fill('2030-01-02T10:00');
  await modal.getByRole('button', { name: 'Criar rodada' }).click();
  await modal.waitFor({ state: 'hidden' });
  assert.deepEqual(writes, [{ name: 'Final de Clock', puzzle: 'clock', format: 'AO5', advancement: { type: 'RESULT', value: 1234 }, opensAt: '2030-01-02T12:00:00.000Z', closesAt: '2030-01-02T13:00:00.000Z', videoRequired: false }]);
});

test('participante informa tentativas na unidade da modalidade, com a contagem de cada formato', async t => {
  const variants = [
    { id: 'ao5', puzzle: '333', format: 'AO5', count: 5 },
    { id: 'mo3', puzzle: '666', format: 'MO3', count: 3 },
    { id: 'bo1', puzzle: '333fm', format: 'BO1', count: 1 },
    { id: 'bo2', puzzle: '333mbf', format: 'BO2', count: 2 },
    { id: 'bo3', puzzle: '444bf', format: 'BO3', count: 3 },
    { id: 'bo5', puzzle: '333bf', format: 'BO5', count: 5 },
  ].map(v => ({ ...first, ...v, name: `Prova ${v.id}`, multiCubeCount: 3, qualification: 'ELIGIBLE', canSubmit: true, scrambles: Array.from({ length: v.count }, () => v.id === 'bo2' ? 'R U\nF R\nD L' : 'R U') }));
  const writes: unknown[] = [];
  const { page } = await ui(t, 'EventDetail', async route => {
    const path = pathOf(route);
    if (path.endsWith('/submissions')) { writes.push(route.request().postDataJSON()); return json(route, {}); }
    if (path.includes('/rounds/')) return json(route, variants.find(v => path.endsWith(`/${v.id}`)));
    return json(route, { ...event, rounds: variants, myPuzzles: variants.map(v => v.puzzle) });
  });
  for (const v of variants) {
    await page.getByRole('button', { name: new RegExp(v.name) }).click();
    await page.getByRole('button', { name: 'Enviar para revisão' }).waitFor();
    assert.equal(await page.getByLabel(/Penalidade da tentativa/).count(), v.count, v.format);
    if (v.id === 'bo1') {
      await page.getByLabel('Movimentos da tentativa 1', { exact: true }).fill('28');
      assert.equal(await page.getByLabel('Penalidade da tentativa 1').locator('option[value=PLUS2]').count(), 0);
    } else if (v.id === 'bo2') {
      await page.getByLabel('Cubos tentados na tentativa 1', { exact: true }).fill('3');
      await page.getByLabel('Cubos resolvidos na tentativa 1', { exact: true }).fill('2');
      await page.getByLabel('Tempo da tentativa 1', { exact: true }).fill('13:20');
      await page.getByLabel('Penalidade da tentativa 2').selectOption('DNF');
      assert.equal(await page.getByText('Cubo 3', { exact: true }).count(), 2);
      await page.getByRole('img', { name: 'Diagrama da tentativa 2, cubo 3' }).waitFor();
    } else continue;
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await page.getByText('Envio salvo e aguardando revisão.').waitFor();
  }
  assert.deepEqual(writes, [
    { attempts: [{ moves: 28, timeCs: null, penalty: 'NONE' }] },
    { attempts: [{ solved: 2, attempted: 3, timeCs: 80000, penalty: 'NONE' }, { timeCs: null, penalty: 'DNF' }] },
  ]);
});

test('classificação Best-of mostra apenas o melhor resultado e o critério usa a unidade da modalidade', async t => {
  const fmc = { ...second, puzzle: '333fm', format: 'BO1', advancement: { type: 'RESULT', value: 30 }, published: true, qualification: 'NOT_QUALIFIED', canSubmit: false, results: [{ id: 'result', displayName: 'Pessoa', rank: 1, status: 'APPROVED', averageCs: null, bestCs: 28 }] };
  const { page } = await ui(t, 'EventDetail', async route => pathOf(route).includes('/rounds/') ? json(route, fmc) : json(route, { ...event, rounds: [fmc] }));
  await page.getByText(/resultado melhor que 30 movimentos/).waitFor();
  await page.getByRole('cell', { name: '28 movimentos' }).waitFor();
  assert.equal(await page.getByRole('columnheader', { name: 'Média' }).count(), 0);
});

test('painel separa modalidades inscritas de rodadas habilitadas e revisa tentativas sem converter movimentos em tempo', async t => {
  const managed = { ...event, participants: [person], participantCount: 1 };
  const { page } = await ui(t, 'AdminView', async route => {
    const path = pathOf(route);
    if (path === '/api/admin/events') return json(route, [managed]);
    if (path.endsWith('/participants')) return json(route, [{ ...person, puzzles: ['222', '333'], roundIds: [first.id] }]);
    if (path.endsWith('/submissions')) return json(route, [{ id: 'result', displayName: 'Pessoa', roundName: 'Menos movimentos', puzzle: '333fm', status: 'PENDING', revision: 1, attempts: [{ timeCs: null, moves: 28, penalty: 'NONE' }] }]);
    return json(route, managed);
  });
  await page.getByRole('button', { name: 'Gerenciar' }).click();
  await page.getByRole('button', { name: 'Inscrições e vídeos' }).click();
  await page.getByRole('columnheader', { name: 'Modalidades inscritas' }).waitFor();
  await page.getByRole('cell', { name: 'Cubo 2×2, Cubo 3×3' }).waitFor();
  assert.equal(await page.getByLabel('Rodada em que está habilitado').locator('option').count(), 1);
  await page.getByRole('button', { name: 'Revisão de envios' }).click();
  await page.getByText('28 movimentos', { exact: true }).waitFor();
});

test('lista pública mostra nomes do catálogo em vez de códigos de modalidade', async t => {
  const { page } = await ui(t, 'EventsView', route => json(route, [{ ...event, rounds: [{ ...first, puzzle: 'sq1' }] }]));
  await page.getByText('Square-1', { exact: true }).waitFor();
});
