-- Migración: PIN flexible (4 o 6 dígitos), correo opcional, onboarding y códigos de recuperación
ALTER TABLE IF EXISTS usuarios_app
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS pin_length INT DEFAULT 4,
  ADD COLUMN IF NOT EXISTS require_onboarding BOOLEAN DEFAULT false;

CREATE TABLE IF NOT EXISTS pin_reset_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES usuarios_app(id) ON DELETE CASCADE,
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

CREATE OR REPLACE FUNCTION public.reset_pin_with_code(
  p_user_id UUID,
  p_code TEXT,
  p_new_pin TEXT,
  p_pin_length INT DEFAULT 4
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code_id UUID;
BEGIN
  SELECT id INTO v_code_id
  FROM pin_reset_codes
  WHERE user_id = p_user_id
    AND code = TRIM(p_code)
    AND used = false
    AND expires_at > NOW()
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_code_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Código inválido o expirado.');
  END IF;

  UPDATE usuarios_app
  SET pin = TRIM(p_new_pin),
      pin_length = p_pin_length,
      require_onboarding = false
  WHERE id = p_user_id;

  UPDATE pin_reset_codes
  SET used = true
  WHERE id = v_code_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_pin_with_code(UUID, TEXT, TEXT, INT) TO anon, authenticated, service_role;
