-- Existing rounds remain independent. No previously granted round access is revoked.
ALTER TABLE rounds
 ADD COLUMN number smallint NOT NULL DEFAULT 1 CHECK (number BETWEEN 1 AND 4),
 ADD COLUMN previous_round_id uuid,
 ADD COLUMN advancement jsonb,
 ADD CONSTRAINT rounds_event_puzzle_id_unique UNIQUE (event_id,puzzle,id),
 ADD CONSTRAINT rounds_previous_fk FOREIGN KEY (event_id,puzzle,previous_round_id)
   REFERENCES rounds(event_id,puzzle,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT rounds_advancement_check CHECK (
   (number=1 AND previous_round_id IS NULL AND advancement IS NULL) OR
   (number>1 AND previous_round_id IS NOT NULL AND previous_round_id<>id AND advancement IS NOT NULL AND
     jsonb_typeof(advancement)='object' AND advancement ? 'type' AND advancement ? 'value' AND
     advancement->>'type' IN ('RANK','RESULT') AND jsonb_typeof(advancement->'value')='number' AND
     ((advancement->>'value')::numeric BETWEEN 1 AND 2147483647) AND
     mod((advancement->>'value')::numeric,1)=0)
 );
CREATE UNIQUE INDEX rounds_one_successor_idx ON rounds(previous_round_id) WHERE previous_round_id IS NOT NULL;

CREATE TABLE modality_registrations (
 event_id uuid NOT NULL, user_id uuid NOT NULL, puzzle text NOT NULL,
 PRIMARY KEY (event_id,user_id,puzzle),
 FOREIGN KEY (event_id,user_id) REFERENCES participants(event_id,user_id) ON DELETE CASCADE
);
INSERT INTO modality_registrations(event_id,user_id,puzzle)
SELECT DISTINCT reg.event_id,reg.user_id,round.puzzle
FROM registrations reg JOIN rounds round ON round.id=reg.round_id;
CREATE INDEX modality_registrations_user_idx ON modality_registrations(user_id,event_id);

-- Preserve published positions when a participant exercises their right to erasure.
ALTER TABLE submissions ADD COLUMN published_rank integer CHECK (published_rank>0);
WITH ranked AS (
 SELECT s.id, rank() OVER (PARTITION BY s.round_id ORDER BY s.average_cs NULLS LAST,s.best_cs NULLS LAST) AS position
 FROM submissions s JOIN rounds r ON r.id=s.round_id
 WHERE r.published AND s.status='APPROVED'
)
UPDATE submissions s SET published_rank=ranked.position FROM ranked WHERE ranked.id=s.id;
