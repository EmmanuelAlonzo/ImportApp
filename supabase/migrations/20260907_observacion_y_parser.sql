-- Migración: Soporte de observaciones de patio y valor por defecto de verificación
-- Archivo: supabase/migrations/20260907_observacion_y_parser.sql

-- 1. Agregar columna observacion a registros_importacion con restricción CHECK
ALTER TABLE IF EXISTS registros_importacion
ADD COLUMN IF NOT EXISTS observacion TEXT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'registros_importacion_observacion_check'
    ) THEN
        ALTER TABLE registros_importacion
        ADD CONSTRAINT registros_importacion_observacion_check
        CHECK (observacion IS NULL OR observacion IN ('Rollo dañado', 'Nueva colada', 'Colada repetida'));
    END IF;
END $$;

-- Asegurar valor por defecto FALSE en is_verified para inserciones parciales de import-sheet
ALTER TABLE IF EXISTS registros_importacion
ALTER COLUMN is_verified SET DEFAULT FALSE;

-- 2. Agregar columna observacion a rollos_sin_etiqueta con restricción CHECK
ALTER TABLE IF EXISTS rollos_sin_etiqueta
ADD COLUMN IF NOT EXISTS observacion TEXT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'rollos_sin_etiqueta_observacion_check'
    ) THEN
        ALTER TABLE rollos_sin_etiqueta
        ADD CONSTRAINT rollos_sin_etiqueta_observacion_check
        CHECK (observacion IS NULL OR observacion IN ('Rollo dañado', 'Nueva colada', 'Colada repetida'));
    END IF;
END $$;
