import { randomScrambleForEvent } from 'cubing/scramble';
import { setSearchDebug } from 'cubing/search';
import { attemptCount, formatsFor, MULTI_CUBE_MAX, MULTI_CUBE_MIN, type Format, type Puzzle } from './modalities.ts';

setSearchDebug({ logPerf: false });

export async function generateScrambles(puzzle: Puzzle, format: Format, multiCubeCount = MULTI_CUBE_MIN): Promise<string[]> {
  if (!formatsFor(puzzle)?.includes(format)) throw new Error('Formato inválido para a modalidade.');
  if (puzzle === '333mbf' && (!Number.isInteger(multiCubeCount) || multiCubeCount < MULTI_CUBE_MIN || multiCubeCount > MULTI_CUBE_MAX)) {
    throw new Error('Quantidade de cubos inválida.');
  }
  const count = attemptCount(format);
  const cubesPerAttempt = puzzle === '333mbf' ? multiCubeCount : 1;
  const scrambles: string[] = [];
  for (let attempt = 0; attempt < count; attempt++) {
    const cubes: string[] = [];
    for (let cube = 0; cube < cubesPerAttempt; cube++) {
      cubes.push((await randomScrambleForEvent(puzzle)).toString());
    }
    scrambles.push(cubes.join('\n'));
  }
  return scrambles;
}
