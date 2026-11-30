export const PUZZLE_IDS = [
  '333', '222', '444', '555', '666', '777', '333bf', '333fm', '333oh',
  'clock', 'minx', 'pyram', 'skewb', 'sq1', '444bf', '555bf', '333mbf',
] as const;
export type Puzzle = typeof PUZZLE_IDS[number];

export const FORMAT_IDS = ['AO5', 'MO3', 'BO1', 'BO2', 'BO3', 'BO5'] as const;
export type Format = typeof FORMAT_IDS[number];
export const formatName: Readonly<Record<Format, string>> = {
  AO5: 'Média de 5', MO3: 'Média de 3', BO1: 'Melhor de 1',
  BO2: 'Melhor de 2', BO3: 'Melhor de 3', BO5: 'Melhor de 5',
};
const attemptCounts: Readonly<Record<Format, number>> = { AO5: 5, MO3: 3, BO1: 1, BO2: 2, BO3: 3, BO5: 5 };
export const attemptCount = (format: Format) => attemptCounts[format];
export const MULTI_CUBE_MIN = 2;
export const MULTI_CUBE_MAX = 20;

export const puzzleName: Readonly<Record<Puzzle, string>> = {
  '333': 'Cubo 3×3', '222': 'Cubo 2×2', '444': 'Cubo 4×4', '555': 'Cubo 5×5',
  '666': 'Cubo 6×6', '777': 'Cubo 7×7', '333bf': '3×3 Vendado', '333fm': '3×3 Menos Movimentos',
  '333oh': '3×3 com Uma Mão', clock: 'Clock', minx: 'Megaminx', pyram: 'Pyraminx',
  skewb: 'Skewb', sq1: 'Square-1', '444bf': '4×4 Vendado', '555bf': '5×5 Vendado',
  '333mbf': '3×3 Múltiplos Cubos Vendado',
};

// WCA 9b full-round formats. Mo3 on 333, 222 and pyram is a local legacy option.
const fullFormats: Readonly<Record<Puzzle, readonly Format[]>> = {
  '333': ['AO5', 'MO3'], '222': ['AO5', 'MO3'], '444': ['AO5'], '555': ['AO5'],
  '666': ['MO3'], '777': ['MO3'], '333bf': ['BO5'], '333fm': ['MO3', 'BO1', 'BO2'],
  '333oh': ['AO5'], clock: ['AO5'], minx: ['AO5'], pyram: ['AO5', 'MO3'],
  skewb: ['AO5'], sq1: ['AO5'], '444bf': ['BO3'], '555bf': ['BO3'],
  '333mbf': ['BO1', 'BO2', 'BO3'],
};
export const formatsFor = (puzzle: Puzzle): readonly Format[] => fullFormats[puzzle];
export const resultKind = (puzzle: Puzzle): 'time' | 'moves' | 'multi' =>
  puzzle === '333fm' ? 'moves' : puzzle === '333mbf' ? 'multi' : 'time';
