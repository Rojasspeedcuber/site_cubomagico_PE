import assert from 'node:assert/strict';
import test from 'node:test';
import { Alg } from 'cubing/alg';
import { PUZZLE_IDS, attemptCount, formatsFor } from '../lib/modalities.ts';
import { generateScrambles } from '../lib/scrambles.ts';

test('generates a valid cubing.js scramble series for every catalog event', { timeout: 60000 }, async () => {
  for (const puzzle of PUZZLE_IDS) {
    const format = formatsFor(puzzle)[0];
    const scrambles = await generateScrambles(puzzle, format);
    assert.equal(scrambles.length, attemptCount(format), puzzle);
    for (const scramble of scrambles) {
      assert.ok(scramble.trim().length > 5, puzzle);
      assert.doesNotThrow(() => Alg.fromString(scramble), puzzle);
      if (puzzle === '333fm') assert.match(scramble, /^R' U' F .+ R' U' F$/);
      if (puzzle === 'clock') assert.match(scramble, /\by2\b/);
      if (puzzle === 'minx') assert.equal(scramble.split('\n').length, 7);
    }
  }
});

test('Multi-Blind generates one independent 333mbf scramble per cube per attempt', async () => {
  const scrambles = await generateScrambles('333mbf', 'BO2', 3);
  assert.equal(scrambles.length, 2);
  for (const scramble of scrambles) {
    const cubes = scramble.split('\n');
    assert.equal(cubes.length, 3);
    for (const cube of cubes) assert.match(cube, /^(?:[URFDLB]w?[2']? )+[URFDLB]w?[2']?$/);
  }
  assert.equal(new Set(scrambles.flatMap(attempt => attempt.split('\n'))).size, 6);
  assert.equal((await generateScrambles('333mbf', 'BO1'))[0].split('\n').length, 2);
});

test('generation rejects unsupported combinations and unbounded Multi-Blind workloads', async () => {
  await assert.rejects(generateScrambles('clock', 'BO2'));
  for (const count of [1, 21, 2.5]) await assert.rejects(generateScrambles('333mbf', 'BO1', count));
});
