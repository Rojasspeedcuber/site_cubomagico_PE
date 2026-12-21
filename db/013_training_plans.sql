-- Plano de treino pago (Mercado Pago) gerado por IA. Um pedido aprovado concede um crédito; cada crédito gera um plano.
CREATE TABLE training_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PAID','REJECTED')),
 amount_cents integer NOT NULL CHECK (amount_cents > 0),
 mp_preference_id text NOT NULL DEFAULT '',
 mp_payment_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 paid_at timestamptz
);
CREATE INDEX training_orders_user_idx ON training_orders(user_id, created_at DESC);

CREATE TABLE training_credits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 order_id uuid NOT NULL UNIQUE REFERENCES training_orders(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','RESERVED','USED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX training_credits_user_idx ON training_credits(user_id, status);

CREATE TABLE training_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 credit_id uuid NOT NULL UNIQUE REFERENCES training_credits(id) ON DELETE CASCADE,
 input jsonb NOT NULL,
 diagnosis jsonb NOT NULL,
 plan jsonb NOT NULL,
 model text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX training_plans_user_idx ON training_plans(user_id, created_at DESC);
