CREATE TABLE organizer_applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 reason text NOT NULL DEFAULT '',
 decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decided_at timestamptz,
 CHECK ((status = 'PENDING' AND decided_at IS NULL AND decided_by IS NULL AND reason = '' AND revision = 1)
     OR (status <> 'PENDING' AND decided_at IS NOT NULL AND revision = 2)),
 CHECK (status <> 'REJECTED' OR length(btrim(reason)) > 0)
);
CREATE INDEX organizer_applications_queue_idx ON organizer_applications(status,created_at DESC);
