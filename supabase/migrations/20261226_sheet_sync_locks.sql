-- Migración: Tabla de locks distribuidos para serializar escrituras en tabla lateral NO_LABEL
-- Archivo: supabase/migrations/20261226_sheet_sync_locks.sql

CREATE TABLE IF NOT EXISTS public.sheet_sync_locks (
    spreadsheet_id TEXT NOT NULL,
    sheet_name TEXT NOT NULL,
    owner_token TEXT NOT NULL,
    acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (spreadsheet_id, sheet_name)
);

CREATE INDEX IF NOT EXISTS idx_sheet_sync_locks_expires_at
    ON public.sheet_sync_locks (expires_at);

ALTER TABLE public.sheet_sync_locks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sheet_sync_locks FROM PUBLIC;
GRANT ALL ON TABLE public.sheet_sync_locks TO service_role;

CREATE OR REPLACE FUNCTION public.adquirir_lock_sheet(
    p_spreadsheet_id TEXT,
    p_sheet_name TEXT,
    p_owner_token TEXT,
    p_ttl_seconds INT DEFAULT 30
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := NOW();
    v_expires TIMESTAMPTZ := v_now + make_interval(secs => GREATEST(COALESCE(p_ttl_seconds, 30), 5));
    v_rows INT := 0;
    v_spreadsheet_id TEXT := TRIM(p_spreadsheet_id);
    v_sheet_name TEXT := TRIM(p_sheet_name);
BEGIN
    IF p_spreadsheet_id IS NULL OR v_spreadsheet_id = '' THEN
        RAISE EXCEPTION 'p_spreadsheet_id es requerido.';
    END IF;
    IF p_sheet_name IS NULL OR v_sheet_name = '' THEN
        RAISE EXCEPTION 'p_sheet_name es requerido.';
    END IF;
    IF p_owner_token IS NULL OR TRIM(p_owner_token) = '' THEN
        RAISE EXCEPTION 'p_owner_token es requerido.';
    END IF;

    INSERT INTO public.sheet_sync_locks (
        spreadsheet_id,
        sheet_name,
        owner_token,
        acquired_at,
        expires_at,
        updated_at
    ) VALUES (
        v_spreadsheet_id,
        v_sheet_name,
        p_owner_token,
        v_now,
        v_expires,
        v_now
    )
    ON CONFLICT (spreadsheet_id, sheet_name) DO UPDATE
    SET
        owner_token = EXCLUDED.owner_token,
        acquired_at = v_now,
        expires_at = v_expires,
        updated_at = v_now
    WHERE public.sheet_sync_locks.expires_at <= v_now
       OR public.sheet_sync_locks.owner_token = EXCLUDED.owner_token;

    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.liberar_lock_sheet(
    p_spreadsheet_id TEXT,
    p_sheet_name TEXT,
    p_owner_token TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deleted INT := 0;
BEGIN
    DELETE FROM public.sheet_sync_locks
    WHERE spreadsheet_id = TRIM(p_spreadsheet_id)
      AND sheet_name = TRIM(p_sheet_name)
      AND owner_token = p_owner_token;

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.adquirir_lock_sheet(TEXT, TEXT, TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.liberar_lock_sheet(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.adquirir_lock_sheet(TEXT, TEXT, TEXT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.liberar_lock_sheet(TEXT, TEXT, TEXT) TO service_role;
