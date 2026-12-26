-- Migración: Generar código temporal con prefijo S- y 3 dígitos directamente en la RPC
-- Archivo: supabase/migrations/20261225_generar_codigo_temporal_s_prefix.sql

CREATE OR REPLACE FUNCTION generar_codigo_temporal_bobina(
    p_sheet_name TEXT,
    p_operator_id TEXT,
    p_peso NUMERIC DEFAULT NULL
)
RETURNS rollos_sin_etiqueta
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_tag TEXT;
    v_prefix TEXT;
    v_next_val INT;
    v_next_code TEXT;
    v_record rollos_sin_etiqueta%ROWTYPE;
BEGIN
    IF p_sheet_name IS NULL OR TRIM(p_sheet_name) = '' THEN
        RAISE EXCEPTION 'El calibre (p_sheet_name) es requerido.';
    END IF;

    IF p_operator_id IS NULL OR TRIM(p_operator_id) = '' THEN
        RAISE EXCEPTION 'El identificador del operario (p_operator_id) es requerido.';
    END IF;

    IF LOWER(p_sheet_name) LIKE '%drawing%' THEN
        v_tag := 'DA';
    ELSE
        v_tag := COALESCE((regexp_match(p_sheet_name, '(\d+)'))[1], '00');
    END IF;

    v_prefix := 'S-' || v_tag || '-';

    -- Bloqueo transaccional advisory para serializar la generación del correlativo por prefijo
    PERFORM pg_advisory_xact_lock(hashtext('rollos_sin_etiqueta_' || v_prefix));

    -- Obtener el correlativo secuencial más alto sobre los códigos S- existentes
    SELECT COALESCE(
        MAX(
            NULLIF(REGEXP_REPLACE(SUBSTRING(codigo_temporal FROM LENGTH(v_prefix) + 1), '[^0-9]', '', 'g'), '')::INTEGER
        ), 0
    ) + 1
    INTO v_next_val
    FROM rollos_sin_etiqueta
    WHERE codigo_temporal LIKE v_prefix || '%';

    -- Formatear con al menos 3 dígitos (ej. S-DA-001, S-12-001)
    v_next_code := v_prefix || LPAD(v_next_val::TEXT, 3, '0');

    INSERT INTO rollos_sin_etiqueta (
        sheet_name,
        codigo_temporal,
        peso_patio,
        created_by,
        created_at,
        status
    ) VALUES (
        p_sheet_name,
        v_next_code,
        p_peso,
        p_operator_id,
        NOW(),
        'pendiente'
    )
    RETURNING * INTO v_record;

    RETURN v_record;
END;
$$;
