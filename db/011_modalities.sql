-- Widen the puzzle/format catalog without changing any existing round or attempt.
ALTER TABLE rounds
  DROP CONSTRAINT rounds_puzzle_check,
  DROP CONSTRAINT rounds_format_check,
  DROP CONSTRAINT rounds_check1,
  ADD COLUMN multi_cube_count smallint NOT NULL DEFAULT 2 CHECK (multi_cube_count BETWEEN 2 AND 20),
  ADD CONSTRAINT rounds_puzzle_check CHECK (puzzle IN (
    '333','222','444','555','666','777','333bf','333fm','333oh',
    'clock','minx','pyram','skewb','sq1','444bf','555bf','333mbf'
  )),
  ADD CONSTRAINT rounds_format_check CHECK (format IN ('AO5','MO3','BO1','BO2','BO3','BO5')),
  ADD CONSTRAINT rounds_puzzle_format_check CHECK (CASE
    -- Keep both formats already allowed for the three original modalities.
    WHEN puzzle IN ('333','222','pyram') THEN format IN ('AO5','MO3')
    WHEN puzzle IN ('444','555','333oh','clock','minx','skewb','sq1') THEN format = 'AO5'
    WHEN puzzle IN ('666','777') THEN format = 'MO3'
    WHEN puzzle = '333bf' THEN format = 'BO5'
    WHEN puzzle = '333fm' THEN format IN ('BO1','BO2','MO3')
    WHEN puzzle IN ('444bf','555bf') THEN format = 'BO3'
    WHEN puzzle = '333mbf' THEN format IN ('BO1','BO2','BO3')
    ELSE false
  END),
  ADD CONSTRAINT rounds_scramble_count_check CHECK (CASE WHEN jsonb_typeof(scrambles) = 'array' THEN
    jsonb_array_length(scrambles) = CASE format
      WHEN 'AO5' THEN 5 WHEN 'MO3' THEN 3 WHEN 'BO1' THEN 1
      WHEN 'BO2' THEN 2 WHEN 'BO3' THEN 3 WHEN 'BO5' THEN 5
    END
    ELSE false
  END);

ALTER TABLE submissions
  DROP CONSTRAINT submissions_attempts_check,
  ADD CONSTRAINT submissions_attempts_check CHECK (CASE WHEN jsonb_typeof(attempts) = 'array' THEN
    jsonb_array_length(attempts) IN (1,2,3,5) ELSE false END),
  -- Keeps legacy integer centiseconds exact and permits fractional FMC means in moves.
  ALTER COLUMN average_cs TYPE double precision,
  ADD CONSTRAINT submissions_average_finite_check CHECK (average_cs < 'Infinity'::double precision);
