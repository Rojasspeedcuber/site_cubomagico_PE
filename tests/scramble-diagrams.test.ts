import assert from 'node:assert/strict';
import test from 'node:test';
import { randomScrambleForEvent } from 'cubing/scramble';
import { setSearchDebug } from 'cubing/search';
import { loadScrambleDiagram } from '../lib/scramble-diagram.ts';

setSearchDebug({ logPerf: false });

// Keep this list independent of the renderer so missing event aliases fail.
const puzzleByEvent = {
  '222': '2x2x2', '333': '3x3x3', '444': '4x4x4', '555': '5x5x5',
  '666': '6x6x6', '777': '7x7x7', '333bf': '3x3x3', '333fm': '3x3x3',
  '333oh': '3x3x3', clock: 'clock', minx: 'megaminx', pyram: 'pyraminx',
  skewb: 'skewb', sq1: 'square1', '444bf': '4x4x4', '555bf': '5x5x5',
  '333mbf': '3x3x3',
};

for (const [event, puzzleId] of Object.entries(puzzleByEvent)) {
  test(`${event}: a real generated scramble produces a drawable ${puzzleId} state`, async () => {
    const alg = await randomScrambleForEvent(event);
    const { pattern, svg } = await loadScrambleDiagram(event, alg.toString());
    assert.equal(pattern.kpuzzle.name().toLowerCase().replaceAll('-', ''), puzzleId);
    assert.match(svg, /<svg\b/);
    // Clock's y2 is self-inverse, but its KPuzzle does not accept the spelling y2'.
    const inverse = pattern.kpuzzle.algToTransformation(alg).invert();
    assert.equal(pattern.applyTransformation(inverse).isIdentical(pattern.kpuzzle.defaultPattern()), true);
  });
}

test('diagram rejects unsupported events and bad moves instead of returning a solved puzzle', async () => {
  await assert.rejects(loadScrambleDiagram('constructor', 'R'));
  await assert.rejects(loadScrambleDiagram('333', 'BOGUS'));
  await assert.rejects(loadScrambleDiagram('333mbf', 'R\nU'));
});
