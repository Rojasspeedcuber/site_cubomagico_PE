-- Planos gerados por administradores não consomem crédito, então credit_id pode ser nulo.
ALTER TABLE training_plans ALTER COLUMN credit_id DROP NOT NULL;
