import assert from 'node:assert/strict';
import test from 'node:test';
import { roundSchema, submissionSchema, parsePatch } from '../lib/validation.ts';

const round = {
  name: 'Final Multi-Blind', puzzle: '333mbf', format: 'BO2',
  opensAt: '2026-12-01T09:00:00-03:00', closesAt: '2026-12-01T16:00:00-03:00',
};

test('round payload preserves Multi-Blind count and round-entry advancement', () => {
  const advancement = { type: 'RANK', value: 3 };
  const payload = roundSchema.parse({ ...round, advancement, multiCubeCount: 20 });
  assert.deepEqual(payload.advancement, advancement);
  assert.equal(payload.multiCubeCount, 20);
  assert.equal(roundSchema.parse({ ...round, advancement: null }).advancement, null);
});

test('round PATCH retains only supplied keys, without injecting defaults', () => {
  assert.deepEqual(parsePatch(roundSchema.partial().strict(), { advancement: null }), { advancement: null });
  assert.deepEqual(parsePatch(roundSchema.partial().strict(), { format: 'BO3' }), { format: 'BO3' });
});

test('round payload rejects unknown modalities and formats, invalid counts and invalid advancement', () => {
  for (const fields of [
    { format: 'BO4' }, { puzzle: 'fto' }, { multiCubeCount: 1 },
    { multiCubeCount: 21 }, { multiCubeCount: 2.5 }, { advancement: { type: 'RANK', value: 0 } },
    { advancement: { type: 'RESULT', value: 2.5 } }, { advancement: { type: 'UNKNOWN', value: 5 } },
  ]) assert.equal(roundSchema.safeParse({ ...round, ...fields }).success, false, JSON.stringify(fields));
  assert.equal(roundSchema.safeParse({ ...round, puzzle: 'pyram', format: 'MO3' }).success, true);
});

test('submission payload preserves non-time score fields and permits short Best-of series', () => {
  const fmc = { timeCs: null, penalty: 'NONE', moves: 23 };
  const multi = { timeCs: 20100, penalty: 'NONE', solved: 3, attempted: 4 };
  assert.deepEqual(submissionSchema.parse({ attempts: [fmc] }).attempts, [fmc]);
  assert.deepEqual(submissionSchema.parse({ attempts: [multi, multi] }).attempts, [multi, multi]);
  assert.equal(submissionSchema.safeParse({ attempts: [] }).success, false);
  assert.equal(submissionSchema.safeParse({ attempts: Array(6).fill(fmc) }).success, false);
});

test('submission still rejects missing timed results and unrecognized attempt fields', () => {
  for (const attempt of [{ timeCs: null, penalty: 'NONE' }, { penalty: 'PLUS2' }, { timeCs: 100, penalty: 'NONE', typo: 1 }]) {
    assert.equal(submissionSchema.safeParse({ attempts: Array(3).fill(attempt) }).success, false);
  }
});
