import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { diagnose, diagnosisInputSchema } from '../lib/training-diagnosis.ts';
import { verifyWebhookSignature } from '../lib/training.ts';

const base = { months: 12, method: 'CFOP_COMPLETO', ao5Seconds: 35, ollKnown: 57, pllKnown: 21, f2l: 'SIM', goal: 'SUB30', hoursPerWeek: 5 } as Record<string, unknown>;
const d = (over: Record<string, unknown> = {}) => diagnose(diagnosisInputSchema.parse({ ...base, ...over }));

test('diagnosis: a beginner method stays at INICIANTE even with a fast average', () => {
  assert.equal(d({ method: 'CAMADAS', ao5Seconds: 15 }).level, 'INICIANTE');
  assert.equal(d({ method: 'INICIANTE', ao5Seconds: null }).level, 'INICIANTE');
});

test('diagnosis: speed bands map to levels only with full CFOP and knowledge', () => {
  assert.equal(d({ ao5Seconds: 12 }).level, 'AVANCADO');
  assert.equal(d({ ao5Seconds: 35 }).level, 'INTERMEDIARIO');
  assert.equal(d({ ao5Seconds: 60 }).level, 'INTERMEDIARIO');
  assert.equal(d({ ao5Seconds: 90 }).level, 'INICIANTE');
});

test('diagnosis: missing F2L or few cases caps the level', () => {
  assert.equal(d({ f2l: 'NAO' }).level, 'INTERMEDIARIO');
  assert.equal(d({ ollKnown: 10 }).level, 'INTERMEDIARIO');
  assert.equal(d({ ollKnown: 5, pllKnown: 3 }).level, 'INICIANTE');
});

test('diagnosis: without a measured average, the declared method sets a conservative ceiling', () => {
  assert.equal(d({ ao5Seconds: null }).level, 'INTERMEDIARIO');
  assert.equal(d({ ao5Seconds: null, method: 'CFOP_PARCIAL' }).level, 'INICIANTE');
  assert.equal(d({ ao5Seconds: null }).ao5Cs, null);
});

test('diagnosis: average is stored as integer centiseconds and gaps are reported', () => {
  const r = d({ ao5Seconds: 32.5, ollKnown: 40, pllKnown: 21 });
  assert.equal(r.ao5Cs, 3250);
  assert.ok(r.gaps.some(g => g.includes('OLL: 40 de 57')));
  assert.ok(!r.gaps.some(g => g.includes('PLL')));
});

test('diagnosis input rejects unknown fields and out-of-range values', () => {
  assert.equal(diagnosisInputSchema.safeParse({ ...base, extra: 1 }).success, false);
  assert.equal(diagnosisInputSchema.safeParse({ ...base, ollKnown: 58 }).success, false);
  assert.equal(diagnosisInputSchema.safeParse({ ...base, ao5Seconds: 0 }).success, false);
});

function signed(secret: string, dataId: string | null, requestId: string, ts: string) {
  let manifest = '';
  if (dataId) manifest += `id:${dataId.toLowerCase()};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;
  return createHmac('sha256', secret).update(manifest).digest('hex');
}
const req = (sig: string, requestId = 'req-1') => new Request('https://x.test/api/training/webhook?data.id=123', {
  method: 'POST', headers: { 'x-signature': sig, 'x-request-id': requestId },
});

test('webhook signature: accepts the documented HMAC manifest and rejects tampering', () => {
  const secret = 'segredo-de-teste';
  const ts = '1700000000';
  const good = `ts=${ts},v1=${signed(secret, '123', 'req-1', ts)}`;
  assert.equal(verifyWebhookSignature(req(good), '123', secret), true);
  assert.equal(verifyWebhookSignature(req(good), '124', secret), false, 'changed data.id');
  assert.equal(verifyWebhookSignature(req(good, 'req-2'), '123', secret), false, 'changed request id');
  assert.equal(verifyWebhookSignature(req(good), '123', 'outro'), false, 'wrong secret');
  assert.equal(verifyWebhookSignature(req('ts=1,v1=abc'), '123', secret), false, 'malformed');
  assert.equal(verifyWebhookSignature(req(''), '123', secret), false, 'missing header');
});

test('webhook signature: omits absent fields from the manifest', () => {
  const secret = 's';
  const ts = '42';
  const manifest = `ts:${ts};`;
  const sig = createHmac('sha256', secret).update(manifest).digest('hex');
  const r = new Request('https://x.test/api/training/webhook', { method: 'POST', headers: { 'x-signature': `ts=${ts},v1=${sig}` } });
  assert.equal(verifyWebhookSignature(r, null, secret), true);
});

test('diagnosis: bands follow public references (advanced under 15 s, intermediate 15–60 s)', () => {
  assert.equal(d({ ao5Seconds: 14.9 }).level, 'AVANCADO');
  assert.equal(d({ ao5Seconds: 15 }).level, 'AVANCADO');
  assert.equal(d({ ao5Seconds: 15.01 }).level, 'INTERMEDIARIO');
  assert.equal(d({ ao5Seconds: 60 }).level, 'INTERMEDIARIO');
  assert.equal(d({ ao5Seconds: 60.01 }).level, 'INICIANTE');
});
