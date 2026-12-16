import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Faltan variables de entorno VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY.",
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

/**
 * Libera todas las reservas activas (no verificadas) de un operario en registros_importacion.
 */
export const releaseOperatorReservations = async (operatorName) => {
  const op = operatorName ? String(operatorName).trim() : "";
  if (!op) return;
  try {
    await supabase
      .from("registros_importacion")
      .update({ reserved_by: null, reserved_at: null })
      .eq("reserved_by", op)
      .or("is_verified.is.null,is_verified.eq.false");
  } catch (err) {
    console.warn("Aviso al liberar reservas del operario:", err);
  }
};
