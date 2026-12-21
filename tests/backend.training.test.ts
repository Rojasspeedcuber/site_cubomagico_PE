import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { pool, query } from '../lib/db.ts';
import { handleApi } from '../lib/api.ts';

// Origem HTTPS fixa do teste: a venda exige APP_URL https e o CSRF compara com a mesma origem.
const origin = 'https://cubomagicope.test';
const secret = 'webhook-secret-teste';

async function call(path: string, method = 'GET', body?: unknown, cookie?: string, extra: Record<string, string> = {}) {
  const res = await handleApi(new Request(`${origin}/api/${path}`, {
    method,
    headers: { origin, ...(cookie ? { cookie } : {}), 'content-type': 'application/json', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json().catch(() => null) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

test('training: credit is granted only after verified payment, and each credit yields one plan', { skip: !process.env.DATABASE_URL }, async () => {
  const savedEnv = { ...process.env };
  const mpPayments: Record<string, any> = {};
  const realFetch = globalThis.fetch;
  process.env.TRAINING_PRICE_BRL_CENTS = '1990';
  process.env.MP_ACCESS_TOKEN = 'TEST-token-fake';
  process.env.MP_WEBHOOK_SECRET = secret;
  process.env.APP_URL = origin;
  process.env.OPENROUTER_API_KEY = 'sk-or-test-fake';
  process.env.OPENROUTER_MODEL = 'test/model';
  let llmMode: 'ok' | 'fail' = 'ok';
  // Simula Mercado Pago e OpenRouter: nenhuma chamada real.
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.includes('api.mercadopago.com/checkout/preferences')) return Response.json({ id: 'pref-1', init_point: 'https://mp.test/pay' });
    if (url.includes('api.mercadopago.com/v1/payments/')) {
      const id = url.split('/').pop()!;
      return Response.json(mpPayments[id] || { status: 'pending' });
    }
    if (url.includes('openrouter.ai/api/v1/chat/completions')) {
      if (llmMode === 'fail') return new Response('x', { status: 500 });
      const plan = {
        title: 'Plano de teste', summary: 'Resumo.', priorities: ['F2L'],
        weeks: [{ week: 1, focus: 'F2L', sessions: [{ name: 'Sessão', minutes: 30, tasks: ['Treinar'] }] }, { week: 2, focus: 'OLL', sessions: [{ name: 'Sessão', minutes: 30, tasks: ['Treinar'] }] }],
        caseFocus: [{ set: 'OLL', cases: ['OLL 21'], why: 'Frequente' }], checkpoints: ['Média de 5 em 30 s'],
      };
      return Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const userIds: string[] = [];
  try {
    const reg = await call('auth/register', 'POST', { displayName: 'Treino Teste', email: `training-${randomUUID()}@example.test`, password: 'long-test-passphrase' });
    assert.equal(reg.status, 201);
    userIds.push(reg.data.data.id);
    const cookie = reg.cookie!;

    const { trainingStatus, trainingConfig } = await import('../lib/training.ts');
    // A venda exige HTTPS público; com http a compra fica desligada.
    assert.equal(trainingStatus({ ...trainingConfig(), appUrl: 'http://localhost:3000' }).sellEnabled, false);
    const status = await call('training/status', 'GET', undefined, cookie);
    assert.equal(status.data.data.user.available, 0);

    // Sem crédito, a geração é recusada e nada é consumido.
    const noCredit = await call('training/plans', 'POST', { months: 6, method: 'CFOP_COMPLETO', ao5Seconds: 12, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB30', hoursPerWeek: 4 }, cookie);
    assert.equal(noCredit.status, 402);

    // Pedido criado em PENDING; preferência do Mercado Pago com external_reference.
    const order = await call('training/orders', 'POST', undefined, cookie);
    assert.equal(order.data.data.initPoint, 'https://mp.test/pay');
    const orderId = order.data.data.orderId;
    const [pending] = await query('SELECT status,amount_cents FROM training_orders WHERE id=$1', [orderId]);
    assert.deepEqual({ ...pending }, { status: 'PENDING', amount_cents: 1990 });

    // Webhook sem assinatura é rejeitado e não concede nada.
    const unsigned = await call('training/webhook?data.id=5001', 'POST', { type: 'payment', data: { id: '5001' } });
    assert.equal(unsigned.status, 401);

    // Webhook assinado, mas pagamento ainda não aprovado na API: nenhum crédito.
    const ts = '1700000000';
    const sign = (id: string, reqId: string) => `ts=${ts},v1=${createHmac('sha256', secret).update(`id:${id};request-id:${reqId};ts:${ts};`).digest('hex')}`;
    const hook = (id: string) => new Request(`${origin}/api/training/webhook?data.id=${id}`, {
      method: 'POST', headers: { 'x-signature': sign(id, 'rq-' + id), 'x-request-id': 'rq-' + id, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'payment', data: { id } }),
    });
    const pendingRes = await handleApi(hook('5001'));
    const pendingBody = await pendingRes.json();
    assert.equal(pendingRes.status, 200, JSON.stringify(pendingBody));
    assert.equal(pendingBody.data.status, 'pending', 'body=' + JSON.stringify(pendingBody));
    assert.equal((await call('training/status', 'GET', undefined, cookie)).data.data.user.available, 0);

    // Pagamento aprovado com valor divergente: não credita e registra auditoria.
    mpPayments['5002'] = { status: 'approved', external_reference: orderId, transaction_amount: 1.0, currency_id: 'BRL' };
    assert.equal((await (await handleApi(hook('5002'))).json()).data.mismatch, true);
    assert.equal((await call('training/status', 'GET', undefined, cookie)).data.data.user.available, 0);

    // Pagamento aprovado com valor correto: concede exatamente um crédito.
    mpPayments['5003'] = { status: 'approved', external_reference: orderId, transaction_amount: 19.9, currency_id: 'BRL' };
    assert.equal((await (await handleApi(hook('5003'))).json()).data.credited, true);
    // Reentrega do mesmo evento não duplica crédito.
    assert.equal((await (await handleApi(hook('5003'))).json()).data.alreadyPaid, true);
    assert.equal((await call('training/status', 'GET', undefined, cookie)).data.data.user.available, 1);

    // Falha da IA devolve o crédito, sem gerar plano.
    llmMode = 'fail';
    const failed = await call('training/plans', 'POST', { months: 6, method: 'CFOP_COMPLETO', ao5Seconds: 12, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB30', hoursPerWeek: 4 }, cookie);
    assert.equal(failed.status, 503);
    assert.equal((await call('training/status', 'GET', undefined, cookie)).data.data.user.available, 1);

    // Geração bem-sucedida consome o crédito; a segunda tentativa é recusada.
    llmMode = 'ok';
    const ok = await call('training/plans', 'POST', { months: 6, method: 'CFOP_COMPLETO', ao5Seconds: 12, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB30', hoursPerWeek: 4 }, cookie);
    assert.equal(ok.status, 201);
    assert.equal(ok.data.data.plan.title, 'Plano de teste');
    assert.equal(ok.data.data.diagnosis.level, 'AVANCADO');
    assert.equal((await call('training/plans', 'POST', { months: 6, method: 'CFOP_COMPLETO', ao5Seconds: 12, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB30', hoursPerWeek: 4 }, cookie)).status, 402);
    const mine = await call('training/plans', 'GET', undefined, cookie);
    assert.equal(mine.data.data.length, 1);

    // Outro usuário não vê o plano e não consome crédito alheio.
    const other = await call('auth/register', 'POST', { displayName: 'Outro Treino', email: `training-other-${randomUUID()}@example.test`, password: 'long-test-passphrase' });
    userIds.push(other.data.data.id);
    assert.equal((await call('training/plans', 'GET', undefined, other.cookie)).data.data.length, 0);

    // Administrador: gera plano sem crédito, sem limite e sem consumir nada.
    const admin = await call('auth/register', 'POST', { displayName: 'Admin Treino', email: `training-admin-${randomUUID()}@example.test`, password: 'long-test-passphrase' });
    userIds.push(admin.data.data.id);
    await query("UPDATE users SET role='ADMIN' WHERE id=$1", [admin.data.data.id]);
    const adminStatus = await call('training/status', 'GET', undefined, admin.cookie);
    assert.equal(adminStatus.data.data.user.unlimited, true);
    const adminInput = { months: 6, method: 'CFOP_COMPLETO', ao5Seconds: 12, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB20', hoursPerWeek: 4 };
    assert.equal((await call('training/plans', 'POST', adminInput, admin.cookie)).status, 201);
    assert.equal((await call('training/plans', 'POST', adminInput, admin.cookie)).status, 201, 'admin is not limited');
    assert.equal((await call('training/plans', 'GET', undefined, admin.cookie)).data.data.length, 2);

    // Algoritmos públicos foram retirados: visitante não recebe o acervo.
    assert.equal((await call('algorithms')).status, 401);
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    if (userIds.length) await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  }
});

test.after(async () => { await pool.end(); });
