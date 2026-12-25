-- Migración: Reglas de salto de lote (SOBRANTE), auditoría y tabla de barcos cruzados
ALTER TABLE IF EXISTS registros_importacion
  ADD COLUMN IF NOT EXISTS es_sobrante BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS edited_by TEXT,
  ADD COLUMN IF NOT EXISTS edit_reason TEXT;

CREATE TABLE IF NOT EXISTS lot_sequence_config (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  sheet_name TEXT NOT NULL UNIQUE,
  current_prefix TEXT NOT NULL DEFAULT 'I',
  current_number INT NOT NULL DEFAULT 0,
  max_number INT NOT NULL DEFAULT 999,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.next_sobrante_lot(p_sheet_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row lot_sequence_config%ROWTYPE;
  v_next_num INT;
  v_lot TEXT;
BEGIN
  INSERT INTO lot_sequence_config (sheet_name, current_prefix, current_number, max_number)
  VALUES (p_sheet_name, 'I', 0, 999)
  ON CONFLICT (sheet_name) DO NOTHING;

  SELECT * INTO v_row
  FROM lot_sequence_config
  WHERE sheet_name = p_sheet_name
  FOR UPDATE;

  IF v_row.current_number >= v_row.max_number THEN
    v_next_num := 1;
  ELSE
    v_next_num := v_row.current_number + 1;
  END IF;

  UPDATE lot_sequence_config
  SET current_number = v_next_num,
      updated_at = NOW()
  WHERE id = v_row.id;

  v_lot := v_row.current_prefix || LPAD(v_next_num::TEXT, 3, '0');
  RETURN jsonb_build_object('ok', true, 'lote', v_lot, 'es_sobrante', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.next_sobrante_lot(TEXT) TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS registros_importacion_cruzados (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  sheet_name TEXT NOT NULL,
  colada TEXT,
  coil TEXT,
  lote TEXT,
  peso NUMERIC,
  sae TEXT,
  sku TEXT,
  spreadsheet_id TEXT,
  is_verified BOOLEAN DEFAULT false,
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE registros_importacion_cruzados ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'registros_importacion_cruzados' AND policyname = 'allow_all_cruzados'
  ) THEN
    CREATE POLICY "allow_all_cruzados"
      ON registros_importacion_cruzados FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

GRANT ALL ON TABLE registros_importacion_cruzados TO anon, authenticated, service_role;

INSERT INTO app_config (key, value)
VALUES
  ('cross_ship_enabled', 'false'),
  ('cross_ship_spreadsheet_id', '')
ON CONFLICT (key) DO NOTHING;
