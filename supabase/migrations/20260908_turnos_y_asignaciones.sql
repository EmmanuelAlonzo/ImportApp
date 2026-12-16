-- Migración: Gestión de turnos, horarios y asignación de usuarios
-- Archivo: supabase/migrations/20260908_turnos_y_asignaciones.sql

-- 1. Tabla de turnos operativos
CREATE TABLE IF NOT EXISTS public.turnos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre TEXT NOT NULL UNIQUE,
    hora_inicio TIME NOT NULL,
    hora_fin TIME NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_turnos_activo ON public.turnos(activo);

-- 2. Tabla puente public.turno_usuarios alineada dinámicamente al tipo real de public.usuarios_app(id)
DO $$
DECLARE
    v_user_id_type TEXT;
BEGIN
    SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_user_id_type
    FROM pg_attribute a
    JOIN pg_class c ON a.attrelid = c.oid
    JOIN pg_namespace n ON c.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND c.relname = 'usuarios_app'
      AND a.attname = 'id'
      AND NOT a.attisdropped;

    IF v_user_id_type IS NULL THEN
        v_user_id_type := 'TEXT';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'turno_usuarios'
    ) THEN
        IF v_user_id_type <> 'TEXT' THEN
            EXECUTE format(
                'CREATE TABLE public.turno_usuarios (
                    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    turno_id UUID NOT NULL REFERENCES public.turnos(id) ON DELETE CASCADE,
                    usuario_id %s NOT NULL REFERENCES public.usuarios_app(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    UNIQUE (turno_id, usuario_id)
                )',
                v_user_id_type
            );
        ELSE
            CREATE TABLE public.turno_usuarios (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                turno_id UUID NOT NULL REFERENCES public.turnos(id) ON DELETE CASCADE,
                usuario_id TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                UNIQUE (turno_id, usuario_id)
            );
        END IF;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_turno_usuarios_turno_id ON public.turno_usuarios(turno_id);
CREATE INDEX IF NOT EXISTS idx_turno_usuarios_usuario_id ON public.turno_usuarios(usuario_id);

-- 3. Habilitar RLS y políticas compatibles con el esquema actual de la app
ALTER TABLE public.turnos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.turno_usuarios ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'turnos' AND policyname = 'allow_all_turnos'
    ) THEN
        CREATE POLICY "allow_all_turnos" ON public.turnos
        FOR ALL USING (true) WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'turno_usuarios' AND policyname = 'allow_all_turno_usuarios'
    ) THEN
        CREATE POLICY "allow_all_turno_usuarios" ON public.turno_usuarios
        FOR ALL USING (true) WITH CHECK (true);
    END IF;
END $$;

GRANT ALL ON TABLE public.turnos TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.turno_usuarios TO anon, authenticated, service_role;
