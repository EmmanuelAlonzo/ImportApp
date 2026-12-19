-- Migración: Soporte de sesión única real en usuarios_app
ALTER TABLE IF EXISTS usuarios_app
  ADD COLUMN IF NOT EXISTS session_token TEXT,
  ADD COLUMN IF NOT EXISTS session_updated_at TIMESTAMPTZ;
