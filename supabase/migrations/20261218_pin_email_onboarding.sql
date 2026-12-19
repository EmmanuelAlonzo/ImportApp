-- Migración: PIN flexible (4 o 6 dígitos), correo opcional, onboarding y códigos de recuperación
ALTER TABLE IF EXISTS usuarios_app
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS pin_length INT DEFAULT 4,
  ADD COLUMN IF NOT EXISTS require_onboarding BOOLEAN DEFAULT false;

CREATE TABLE IF NOT EXISTS pin_reset_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES usuarios_app(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pin_reset_codes_user_code
  ON pin_reset_codes(user_id, code)
  WHERE used = false;

ALTER TABLE pin_reset_codes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'pin_reset_codes' AND policyname = 'allow_all_pin_reset_codes'
  ) THEN
    CREATE POLICY "allow_all_pin_reset_codes"
      ON pin_reset_codes FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

GRANT ALL ON TABLE pin_reset_codes TO anon, authenticated, service_role;

INSERT INTO app_config (key, value)
VALUES ('require_onboarding_global', 'false')
ON CONFLICT (key) DO NOTHING;
