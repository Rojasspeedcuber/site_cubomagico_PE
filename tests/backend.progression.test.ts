import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { handleApi } from '../lib/api.ts';
import { pool, query } from '../lib/db.ts';

const origin = process.env.APP_URL || 'http://localhost:3000';
async function call(path: string, method = 'GET', payload?: unknown, cookie?: string) {
  const response = await handleApi(new Request(`${origin}/api/${path}`, {
    method,
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  return { status: response.status, ...await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] as string };
}

test('modalities enroll once; only published qualifiers reach successive rounds', { skip: !process.env.DATABASE_URL }, async () => {
  const users: string[] = [];
  let eventId: string | undefined;
  const offset = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
  try {
    async function account(name: string, role = 'COMPETITOR') {
      const result = await call('auth/register', 'POST', { displayName: name, email: `advance-${randomUUID()}@example.test`, password: 'a-fixture-password-only' });
      assert.equal(result.status, 201, result.error);
      users.push(result.data.id);
      if (role !== 'COMPETITOR') await query('UPDATE users SET role=$2 WHERE id=$1', [result.data.id, role]);
      return { id: result.data.id as string, cookie: result.cookie };
    }
    const owner = await account('Organizador teste', 'ORGANIZER');
    const fast = await account('Competidor rápido'), tie = await account('Competidor empatado'), slow = await account('Competidor lento');
    const dnf = await account('Competidor DNF'), absent = await account('Competidor ausente');
    const created = await call('admin/events', 'POST', { name: 'Progressão de teste', registrationOpen: offset(-60), registrationClose: offset(60) }, owner.cookie);
    assert.equal(created.status, 201, created.error);
    eventId = created.data.id;
    const admin = `admin/events/${eventId}`, event = `events/${eventId}`;
    const createRound = (name: string, open: number, close: number, advancement?: unknown) => call(`${admin}/rounds`, 'POST', { name, puzzle: '222', format: 'AO5', opensAt: offset(open), closesAt: offset(close), advancement }, owner.cookie);
    const first = await createRound('Primeira', 1, 10);
    assert.equal(first.status, 201, first.error);
    assert.equal(first.data.number, 1);
    assert.equal(first.data.advancement, null);
    assert.equal((await createRound('Sem critério', 15, 25)).status, 400);
    assert.equal((await createRound('Recebe sobreposição', 5, 20, { type: 'RANK', value: 1 })).status, 400);
    const next = await createRound('Segunda', 20, 30, { type: 'RANK', value: 1 });
    assert.equal(next.status, 201, next.error);
    assert.equal(next.data.number, 2);
    assert.equal(next.data.previousRoundId, first.data.id);
    assert.equal(next.data.scrambles, undefined);
    const final = await createRound('Final', 40, 50, { type: 'RESULT', value: 1000 });
    assert.equal(final.status, 201, final.error);
    assert.equal((await call(`${admin}/rounds/${first.data.id}`, 'DELETE', undefined, owner.cookie)).status, 409);
    assert.equal((await call(`${admin}/rounds/${first.data.id}`, 'PATCH', { closesAt: offset(25) }, owner.cookie)).status, 400);
    const past = await call(`${admin}/rounds`, 'POST', { name: 'Rodada com abertura passada', puzzle: '444', format: 'AO5', opensAt: offset(-20), closesAt: offset(-10) }, owner.cookie);
    assert.equal(past.status, 201, past.error);
    assert.equal((await call(`${admin}/rounds`, 'POST', { name: 'Critério tardio em rascunho', puzzle: '444', format: 'AO5', opensAt: offset(20), closesAt: offset(30), advancement: { type: 'RANK', value: 1 } }, owner.cookie)).status, 409);
    assert.equal((await call(admin, 'PATCH', { status: 'OPEN' }, owner.cookie)).status, 200);
    assert.equal((await call(`${event}/register`, 'POST', { puzzles: ['333'] }, fast.cookie)).status, 400);
    assert.equal((await call(`${event}/register`, 'POST', { puzzles: ['222', '222'] }, fast.cookie)).status, 400);
    assert.equal((await call(`${event}/register`, 'POST', { roundIds: [next.data.id] }, fast.cookie)).status, 400);
    for (const who of [fast, tie, slow, dnf, absent, fast]) {
      const registered = await call(`${event}/register`, 'POST', { puzzles: ['222'] }, who.cookie);
      assert.equal(registered.status, 200, registered.error);
      assert.deepEqual(registered.data.puzzles, ['222']);
    }
    assert.deepEqual((await call(event, 'GET', undefined, fast.cookie)).data.myPuzzles, ['222']);
    assert.equal((await call(event)).data.myPuzzles, undefined);
    assert.equal((await query('SELECT * FROM registrations WHERE round_id=$1', [next.data.id])).length, 0);
    const secondPath = `${event}/rounds/${next.data.id}`, finalPath = `${event}/rounds/${final.data.id}`;
    const attempts = (timeCs: number | null) => Array.from({ length: 5 }, () => ({ timeCs, penalty: timeCs === null ? 'DNF' : 'NONE' }));
    const before = await call(secondPath, 'GET', undefined, fast.cookie);
    assert.equal(before.data.qualification, 'AWAITING_RESULTS');
    assert.deepEqual(before.data.scrambles, []);
    assert.equal(before.data.canSubmit, false);
    assert.equal((await call(`${secondPath}/submissions`, 'POST', { attempts: attempts(900) }, fast.cookie)).status, 403);
    assert.equal((await call(`${admin}/rounds/${next.data.id}/publish`, 'POST', {}, owner.cookie)).status, 409);
    async function saveAndApprove(path: string, actor: { cookie: string }, value: number | null) {
      const saved = await call(`${path}/submissions`, 'POST', { attempts: attempts(value) }, actor.cookie);
      assert.equal(saved.status, 200, saved.error);
      const approved = await call(`admin/submissions/${saved.data.id}`, 'PATCH', { status: 'APPROVED', expectedRevision: saved.data.revision }, owner.cookie);
      assert.equal(approved.status, 200, approved.error);
    }
    const firstPath = `${event}/rounds/${first.data.id}`;
    await query('UPDATE rounds SET opens_at=$2 WHERE id=$1', [first.data.id, offset(-30)]);
    await saveAndApprove(firstPath, fast, 900);
    await saveAndApprove(firstPath, tie, 900);
    await saveAndApprove(firstPath, slow, 1500);
    await saveAndApprove(firstPath, dnf, null);
    assert.equal((await call(secondPath, 'GET', undefined, fast.cookie)).data.qualification, 'AWAITING_RESULTS');
    await query('UPDATE rounds SET closes_at=$2 WHERE id=$1', [first.data.id, offset(-5)]);
    const firstPublish = `${admin}/rounds/${first.data.id}/publish`;
    assert.equal((await call(firstPublish, 'POST', {}, owner.cookie)).status, 200);
    assert.equal((await call(firstPublish, 'POST', {}, owner.cookie)).status, 200);
    assert.deepEqual((await query('SELECT user_id FROM registrations WHERE round_id=$1 ORDER BY user_id', [next.data.id])).map(x => x.user_id), [fast.id, tie.id].sort());
    assert.deepEqual((await call(secondPath, 'GET', undefined, fast.cookie)).data.scrambles, [], 'qualification does not reveal scrambles before opening');
    for (const who of [slow, dnf, absent]) {
      const result = (await call(secondPath, 'GET', undefined, who.cookie)).data;
      assert.equal(result.qualification, 'NOT_QUALIFIED');
      assert.equal(result.canSubmit, false);
      assert.deepEqual(result.scrambles, []);
    }
    await query('UPDATE rounds SET opens_at=$2 WHERE id=$1', [next.data.id, offset(-1)]);
    assert.equal((await call(secondPath)).data.scrambles.length, 0);
    assert.equal((await call(secondPath, 'GET', undefined, slow.cookie)).data.scrambles.length, 0);
    assert.equal((await call(`${secondPath}/submissions`, 'POST', { attempts: attempts(100) }, slow.cookie)).status, 403);
    const eligible = (await call(secondPath, 'GET', undefined, fast.cookie)).data;
    assert.equal(eligible.qualification, 'ELIGIBLE');
    assert.equal(eligible.canSubmit, true);
    assert.equal(eligible.scrambles.length, 5);
    await saveAndApprove(secondPath, fast, 999);
    await saveAndApprove(secondPath, tie, 1000);
    await query('UPDATE rounds SET opens_at=$2,closes_at=$3 WHERE id=$1', [next.data.id, offset(-3), offset(-2)]);
    const finalWindow = { opensAt: offset(-1), closesAt: offset(-0.5) };
    await query('UPDATE rounds SET opens_at=$2,closes_at=$3 WHERE id=$1', [final.data.id, finalWindow.opensAt, finalWindow.closesAt]);
    assert.equal((await call(`${admin}/rounds/${next.data.id}/publish`, 'POST', {}, owner.cookie)).status, 200);
    const finalist = (await call(finalPath, 'GET', undefined, fast.cookie)).data;
    assert.equal(finalist.qualification, 'ELIGIBLE');
    assert.equal(finalist.canSubmit, true, 'late publication must give qualifiers a complete submission window');
    assert.equal(Date.parse(finalist.closesAt) - Date.parse(finalist.opensAt), Date.parse(finalWindow.closesAt) - Date.parse(finalWindow.opensAt));
    assert.equal((await call(finalPath, 'GET', undefined, tie.cookie)).data.qualification, 'NOT_QUALIFIED', 'the result must be strictly better');
    assert.equal((await call(`${admin}/participants`, 'GET', undefined, owner.cookie)).data.find((p: {id: string}) => p.id === fast.id).roundIds.length, 3);
    assert.equal((await call('privacy/account', 'DELETE', { password: 'a-fixture-password-only', confirmation: 'EXCLUIR' }, fast.cookie)).status, 200);
    const standings = (await call(firstPath)).data.results;
    assert.equal(standings.find((result: {userId: string}) => result.userId === slow.id).rank, 3, 'erasure must not promote competitors in a published classification');
  } finally {
    if (eventId) await query('DELETE FROM events WHERE id=$1', [eventId]);
    if (users.length) await query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
    await pool.end();
  }
});
