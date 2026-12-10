BEGIN;
-- A reservation refusal stays visible across instances for this budget period.
CREATE TABLE idk.budget_exhaustion (
  period_start date PRIMARY KEY,
  observed_at timestamptz NOT NULL
);
REVOKE ALL ON idk.budget_exhaustion FROM PUBLIC;
ALTER TABLE idk.budget_exhaustion ENABLE ROW LEVEL SECURITY;
ALTER TABLE idk.budget_exhaustion FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON idk.budget_exhaustion TO idk_app;
CREATE POLICY spend_exhaustion ON idk.budget_exhaustion TO idk_app
  USING (idk.actor() = 'service:ask-spend') WITH CHECK (idk.actor() = 'service:ask-spend');
COMMIT;
