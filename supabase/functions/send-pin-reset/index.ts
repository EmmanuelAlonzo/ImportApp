import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { user_id, nombre } = await req.json();
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const brevoApiKey = Deno.env.get("BREVO_API_KEY");
    const brevoSenderEmail = Deno.env.get("BREVO_SENDER_EMAIL");

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    let query = supabase.from("usuarios_app").select("id, nombre, email");
    if (user_id) {
      query = query.eq("id", user_id);
    } else if (nombre) {
      query = query.eq("nombre", nombre);
    } else {
      return new Response(
        JSON.stringify({ ok: false, message: "Falta user_id o nombre." }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const { data: user, error: userErr } = await query.maybeSingle();
    if (userErr || !user) {
      return new Response(
        JSON.stringify({ ok: false, message: "Usuario no encontrado." }),
        {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const email = String(user.email || "").trim();
    if (!email) {
      return new Response(
        JSON.stringify({
          ok: false,
          no_email: true,
          message:
            "No tienes un correo registrado. Solicita al administrador o supervisor que restablezca tu PIN.",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { error: insertErr } = await supabase.from("pin_reset_codes").insert({
      user_id: user.id,
      code,
      expires_at: expiresAt,
      used: false,
    });

    if (insertErr) {
      throw new Error(
        "No se pudo guardar el código de recuperación: " + insertErr.message,
      );
    }

    if (!brevoApiKey || !brevoSenderEmail) {
      throw new Error("Faltan secretos BREVO_API_KEY o BREVO_SENDER_EMAIL.");
    }

    const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoApiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: "ImportApp", email: brevoSenderEmail },
        to: [{ email, name: user.nombre || "Operador" }],
        subject: "Código de recuperación de PIN - ImportApp",
        htmlContent: `<p>Hola <strong>${user.nombre || "Operador"}</strong>,</p><p>Tu código de recuperación de PIN es: <strong style="font-size:20px;letter-spacing:3px;">${code}</strong></p><p>Este código vence en 15 minutos.</p>`,
      }),
    });

    if (!brevoRes.ok) {
      const errText = await brevoRes.text();
      throw new Error("Error enviando correo con Brevo: " + errText);
    }

    return new Response(
      JSON.stringify({ ok: true, message: "Código enviado a tu correo." }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, message: err?.message || "Error interno." }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
