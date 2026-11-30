import assert from 'node:assert/strict';
import test from 'node:test';
import { PUZZLE_IDS, attemptCount, formatName, formatsFor, puzzleName, resultKind } from '../lib/modalities.ts';

const formats = {
  '333': ['AO5', 'MO3'], '222': ['AO5', 'MO3'], '444': ['AO5'], '555': ['AO5'],
  '666': ['MO3'], '777': ['MO3'], '333bf': ['BO5'], '333fm': ['MO3', 'BO1', 'BO2'],
  '333oh': ['AO5'], clock: ['AO5'], minx: ['AO5'], pyram: ['AO5', 'MO3'],
  skewb: ['AO5'], sq1: ['AO5'], '444bf': ['BO3'], '555bf': ['BO3'],
  '333mbf': ['BO1', 'BO2', 'BO3'],
} as const;

test('catalog contains the 17 WCA modalities with Portuguese display names', () => {
  assert.deepEqual([...PUZZLE_IDS].sort(), Object.keys(formats).sort());
  for (const puzzle of PUZZLE_IDS) assert.ok(puzzleName[puzzle]?.length > 0, puzzle);
});

test('formats follow WCA 9b full rounds and retain the three legacy Mo3 alternatives', () => {
  for (const puzzle of PUZZLE_IDS) assert.deepEqual(formatsFor(puzzle), formats[puzzle], puzzle);
  const counts = { AO5: 5, MO3: 3, BO1: 1, BO2: 2, BO3: 3, BO5: 5 } as const;
  for (const format of Object.keys(counts) as (keyof typeof counts)[]) {
    assert.equal(attemptCount(format), counts[format]);
    assert.ok(formatName[format]?.length > 0, format);
  }
});

test('only FMC and Multi-Blind use non-time scoring', () => {
  assert.equal(resultKind('333fm'), 'moves');
  assert.equal(resultKind('333mbf'), 'multi');
  for (const puzzle of PUZZLE_IDS.filter(puzzle => !['333fm', '333mbf'].includes(puzzle))) {
    assert.equal(resultKind(puzzle), 'time', puzzle);
  }
});
