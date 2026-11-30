import { attemptCount, formatsFor, MULTI_CUBE_MAX, MULTI_CUBE_MIN, resultKind, type Format, type Puzzle } from './modalities.ts';
export { attemptCount } from './modalities.ts';
export type { Format } from './modalities.ts';

export type Attempt = {
  timeCs?: number | null;
  penalty: 'NONE' | 'PLUS2' | 'DNF';
  moves?: number;
  solved?: number;
  attempted?: number;
};

const MULTI_POINTS_FACTOR = 10_000_000;
const MULTI_SECONDS_FACTOR = 100;
const invalidAttempt = (): never => { throw new Error('Tentativa inválida.'); };
const isIntegerBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const isBestOf = (format: Format) => format.startsWith('BO');

function attemptValue({ timeCs, penalty, moves, solved, attempted }: Attempt, kind: ReturnType<typeof resultKind>): number {
  if (penalty !== 'NONE' && penalty !== 'PLUS2' && penalty !== 'DNF') return invalidAttempt();
  const dnf = penalty === 'DNF';
  if (kind === 'moves') {
    // E2d: competitors record solution length, not time. The move limit is 80 (ETM).
    if (timeCs != null || solved !== undefined || attempted !== undefined || penalty === 'PLUS2') return invalidAttempt();
    if (moves === undefined && dnf) return Infinity;
    if (!isIntegerBetween(moves, 1, 80)) return invalidAttempt();
    return dnf ? Infinity : moves;
  }
  if (kind === 'multi') {
    if (moves !== undefined || penalty === 'PLUS2') return invalidAttempt();
    if (dnf && solved === undefined && attempted === undefined && timeCs == null) return Infinity;
    if (!isIntegerBetween(attempted, MULTI_CUBE_MIN, MULTI_CUBE_MAX) ||
        !isIntegerBetween(solved, 0, attempted) ||
        !isIntegerBetween(timeCs, 1, Math.min(attempted, 6) * 60_000)) return invalidAttempt();
    const missed = attempted - solved;
    const points = solved - missed;
    // WCA 9f12c: more points, shorter whole-second time, then fewer misses.
    if (dnf || solved < 2 || points < 0) return Infinity;
    return (99 - points) * MULTI_POINTS_FACTOR + Math.floor(timeCs / 100) * MULTI_SECONDS_FACTOR + missed;
  }
  if (moves !== undefined || solved !== undefined || attempted !== undefined) return invalidAttempt();
  if (timeCs == null && dnf) return Infinity;
  if (!isIntegerBetween(timeCs, 1, 8_640_000)) return invalidAttempt();
  if (dnf) return Infinity;
  const penalized = timeCs + (penalty === 'PLUS2' ? 200 : 0);
  // WCA 9f1–2: centiseconds below 10 min, whole seconds at/above it.
  return penalized >= 60_000 ? Math.floor(penalized / 100) * 100 : penalized;
}

export function score(format: Format, attempts: readonly Attempt[], puzzle?: Puzzle) {
  const count = attemptCount(format);
  if (!Number.isInteger(count) || (puzzle !== undefined && !formatsFor(puzzle)?.includes(format))) {
    throw new Error('Formato inválido para a modalidade.');
  }
  if (attempts.length !== count) throw new Error('Quantidade de tentativas inválida.');
  const kind = resultKind(puzzle ?? '333');
  const values = attempts.map(a => attemptValue(a, kind)).sort((a, b) => a - b);
  const bestCs = Number.isFinite(values[0]) ? values[0] : null;
  if (isBestOf(format)) return { averageCs: null, bestCs };
  const selected = format === 'AO5' ? values.slice(1, -1) : values;
  const mean = selected.reduce((sum, value) => sum + value, 0) / selected.length;
  if (!Number.isFinite(mean)) return { averageCs: null, bestCs };
  if (kind === 'moves') return { averageCs: Math.round(mean * 100) / 100, bestCs };
  const precision = mean >= 60_000 ? 100 : 1;
  return { averageCs: Math.round(mean / precision) * precision, bestCs };
}

export function rankResults<T extends { averageCs: number | null; bestCs: number | null }>(results: readonly T[], format?: Format): (T & { rank: number })[] {
  const singleOnly = format !== undefined && isBestOf(format);
  const compareValues = (a: number | null, b: number | null) => a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;
  const compare = (a: T, b: T) =>
    (singleOnly ? 0 : compareValues(a.averageCs, b.averageCs)) || compareValues(a.bestCs, b.bestCs);
  let previous: T | undefined, rank = 0;
  return [...results].sort(compare).map((result, index) => {
    if (!previous || compare(previous, result) !== 0) rank = index + 1;
    previous = result;
    return { ...result, rank };
  });
}

const minuteClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function resultLabel(puzzle: Puzzle, value: number | null): string {
  if (value === null) return 'DNF';
  const kind = resultKind(puzzle);
  if (kind === 'moves') return `${value.toLocaleString('pt-BR')} ${value === 1 ? 'movimento' : 'movimentos'}`;
  if (kind === 'multi') {
    const points = 99 - Math.floor(value / MULTI_POINTS_FACTOR);
    const seconds = Math.floor(value % MULTI_POINTS_FACTOR / MULTI_SECONDS_FACTOR);
    const missed = value % MULTI_SECONDS_FACTOR;
    const solved = points + missed;
    return `${solved}/${solved + missed} em ${minuteClock(seconds)}`;
  }
  const seconds = Math.floor(value / 100);
  if (seconds >= 600) return minuteClock(seconds);
  return `${seconds >= 60 ? minuteClock(seconds) : seconds},${String(value % 100).padStart(2, '0')}`;
}
