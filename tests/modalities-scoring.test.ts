import assert from 'node:assert/strict';
import test from 'node:test';
import * as scoring from '../lib/scoring.ts';
import type { Attempt } from '../lib/scoring.ts';

const time = (timeCs: number): Attempt => ({ timeCs, penalty: 'NONE' });
const fmc = (moves: number): Attempt => ({ timeCs: null, moves, penalty: 'NONE' });
const multi = (solved: number, attempted: number, timeCs: number): Attempt => ({ solved, attempted, timeCs, penalty: 'NONE' });
const dnf: Attempt = { timeCs: null, penalty: 'DNF' };

test('Best-of stores only the best single, including plus-two and DNF handling', () => {
  assert.deepEqual(scoring.score('BO5', [time(1950), dnf, { timeCs: 1000, penalty: 'PLUS2' }, time(1500), dnf], '333bf'), {
    averageCs: null, bestCs: 1200,
  });
  assert.deepEqual(scoring.score('BO3', [dnf, dnf, dnf], '444bf'), { averageCs: null, bestCs: null });
  assert.throws(() => scoring.score('BO1', [time(100)], '333bf'));
});

test('Best-of rankings ignore averages even on tied best singles', () => {
  const rows = [{ averageCs: 200, bestCs: null }, { averageCs: 100, bestCs: 1200 }, { averageCs: null, bestCs: 1200 }, { averageCs: null, bestCs: 1100 }];
  assert.deepEqual(scoring.rankResults(rows, 'BO5').map(({ bestCs, rank }) => [bestCs, rank]), [[1100, 1], [1200, 2], [1200, 2], [null, 4]]);
});

test('FMC scores move counts rather than times', () => {
  assert.deepEqual(scoring.score('BO2', [fmc(20), fmc(80)], '333fm'), { averageCs: null, bestCs: 20 });
  assert.deepEqual(scoring.score('MO3', [fmc(23), fmc(24), fmc(25)], '333fm'), { averageCs: 24, bestCs: 23 });
  assert.deepEqual(scoring.score('MO3', [fmc(23), fmc(24), dnf], '333fm'), { averageCs: null, bestCs: 23 });
});

test('FMC means keep hundredths of a move before ranking', () => {
  const slower = scoring.score('MO3', [fmc(21), fmc(23), fmc(27)], '333fm');
  const faster = scoring.score('MO3', [fmc(22), fmc(23), fmc(25)], '333fm');
  assert.deepEqual(slower, { averageCs: 23.67, bestCs: 21 });
  assert.deepEqual(faster, { averageCs: 23.33, bestCs: 22 });
  assert.equal(scoring.rankResults([slower, faster], 'MO3')[0].averageCs, 23.33);
  assert.equal(scoring.resultLabel('333fm', 23.33), '23,33 movimentos');
});

test('Multi-Blind encodes points, truncated seconds, and misses in ranking order', () => {
  const attempts = [multi(3, 4, 20199), multi(2, 2, 20101), multi(3, 3, 25000)];
  assert.equal(scoring.score('BO3', attempts, '333mbf').bestCs, 960025000);
  assert.equal(scoring.score('BO2', attempts.slice(0, 2), '333mbf').bestCs, 970020100);
  assert.equal(scoring.score('BO2', [multi(2, 2, 20200), attempts[0]], '333mbf').bestCs, 970020101);
  assert.equal(scoring.score('BO1', [multi(2, 4, 20000)], '333mbf').bestCs, 990020002);
});

test('Multi-Blind classifies one solve or negative points as DNF', () => {
  for (const attempt of [multi(1, 2, 20100), multi(2, 5, 20100), multi(0, 2, 20100), dnf]) {
    assert.deepEqual(scoring.score('BO1', [attempt], '333mbf'), { averageCs: null, bestCs: null });
  }
});

test('scoring rejects malformed and cross-modality attempt fields', () => {
  for (const attempt of [fmc(0), fmc(81), fmc(2.5), { ...fmc(30), penalty: 'PLUS2' }, { ...fmc(30), timeCs: 100 }, time(1200)]) {
    assert.throws(() => scoring.score('BO1', [attempt as Attempt], '333fm'));
  }
  for (const attempt of [multi(1, 1, 100), multi(21, 21, 100), multi(3, 2, 100), multi(1.5, 2, 100), multi(2, 2, 120001), { ...multi(2, 6, 1200), penalty: 'PLUS2' }, { ...dnf, solved: 1 }, time(1200)]) {
    assert.throws(() => scoring.score('BO1', [attempt as Attempt], '333mbf'));
  }
  assert.throws(() => scoring.score('AO5', Array(5).fill({ ...time(2500), moves: 10 })));
});

test('result labels distinguish timed, FMC and Multi-Blind scores', () => {
  assert.equal(scoring.resultLabel('clock', 6234), '1:02,34');
  assert.equal(scoring.resultLabel('666', 60100), '10:01');
  assert.equal(scoring.resultLabel('333fm', 23), '23 movimentos');
  assert.equal(scoring.resultLabel('333mbf', 970020101), '3/4 em 3:21');
  assert.equal(scoring.resultLabel('333mbf', null), 'DNF');
});
