import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
    columnIndexToLetter,
    formatSheetRange,
    parseSheetLayout,
    resolveTargetUsuarioCol,
} from "../_shared/sheetParser.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

async function getGoogleAccessToken(): Promise<string> {
  const clientEmail = Deno.env.get("GOOGLE_CLIENT_EMAIL")!;
  const privateKey = Deno.env.get("GOOGLE_PRIVATE_KEY")!.replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const encode = (obj: object) =>
    btoa(JSON.stringify(obj))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const header = encode({ alg: "RS256", typ: "JWT" });
  const payload = encode(claim);
  const signingInput = `${header}.${payload}`;
  const keyData = privateKey
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binaryKey = Uint8Array.from(atob(keyData), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const encodedSig = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const jwt = `${signingInput}.${encodedSig}`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const tokenData = await tokenRes.json();
  return tokenData.access_token;
}

serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });

  try {
    const record = await req.json();
    const {
      lote,
      diametro,
      sku,
      sae,
      peso,
      colada,
      coil,
      verified_by,
      verified_at,
      observacion,
    } = record;
    const cleanObs =
      typeof observacion === "string" && observacion.trim() !== ""
        ? observacion.trim()
        : null;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // 1. Obtener el ID del Spreadsheet desde app_settings (Esquema Original)
    const { data: settings } = await supabase
      .from("app_settings")
      .select("active_spreadsheet_id")
      .eq("id", 1)
      .single();
    const spreadsheetId = settings?.active_spreadsheet_id;

    if (!spreadsheetId)
      throw new Error("No hay Spreadsheet configurado en app_settings");

    const accessToken = await getGoogleAccessToken();
    const sheetName = diametro || "Hoja1";

    // 2. Detectar estructura dinámica de la hoja en A1:O35
    const previewRange = formatSheetRange(sheetName, "A1:O35");
    const previewUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(previewRange)}`;
    const previewRes = await fetch(previewUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const previewData = await previewRes.json();
    const layout = previewData?.values
      ? parseSheetLayout(previewData.values)
      : null;

    let appendRange = formatSheetRange(sheetName, "A:J");
    let rowValues: any[];

    const verifiedAtVal = verified_at || new Date().toISOString();
    const verifiedByVal = verified_by || "MANUAL ENTRY";

    if (layout) {
      const { colIndex: usuarioColIndex, needsHeaderCreation } =
        resolveTargetUsuarioCol(layout);

      // Si falta la columna Usuario en la plantilla, crear su encabezado antes del append
      if (needsHeaderCreation) {
        const headerRange = formatSheetRange(
          sheetName,
          `${columnIndexToLetter(usuarioColIndex)}${layout.headerRowNumber}`,
        );
        const headerUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(headerRange)}?valueInputOption=USER_ENTERED`;
        await fetch(headerUrl, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ values: [["Usuario"]] }),
        });
      }

      const maxCol = Math.max(layout.maxUsedCol, usuarioColIndex);
      rowValues = new Array(maxCol + 1).fill("");

      if (layout.coreCols.lote !== undefined)
        rowValues[layout.coreCols.lote] = lote;
      if (layout.coreCols.sku !== undefined)
        rowValues[layout.coreCols.sku] = sku || "";
      if (layout.coreCols.coil !== undefined)
        rowValues[layout.coreCols.coil] = coil || "";
      if (layout.coreCols.sae !== undefined)
        rowValues[layout.coreCols.sae] = sae || "";
      if (layout.coreCols.peso !== undefined)
        rowValues[layout.coreCols.peso] = peso || 0;
      if (layout.coreCols.colada !== undefined)
        rowValues[layout.coreCols.colada] = colada || "";
      if (layout.coreCols.diametro !== undefined)
        rowValues[layout.coreCols.diametro] = diametro || "";

      if (layout.colCheckbox !== null) rowValues[layout.colCheckbox] = true;
      if (layout.colFecha !== null) rowValues[layout.colFecha] = verifiedAtVal;
      rowValues[usuarioColIndex] = verifiedByVal;
      if (layout.colObservaciones !== null && cleanObs) {
        rowValues[layout.colObservaciones] = cleanObs;
      }

      appendRange = formatSheetRange(
        sheetName,
        `A${layout.dataStartRow}:${columnIndexToLetter(maxCol)}`,
      );
    } else {
      // Fallback clásico A:J si la hoja aún está vacía
      rowValues = [
        lote,
        sku || "",
        coil || "",
        sae || "",
        peso || 0,
        colada || "",
        diametro,
        "TRUE",
        verifiedAtVal,
        verifiedByVal,
      ];
    }

    // 3. Escribir en la hoja del diámetro correspondiente
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED`;

    const appendRes = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: [rowValues] }),
    });

    const result = await appendRes.json();
    if (result.error) {
      throw new Error(
        `Google Sheets API Error: ${JSON.stringify(result.error)}`,
      );
    }

    // Extraer row_number si Google Sheets devolvió el rango actualizado (ej. '5.50 mm'!A25:L25)
    let appendedRowNumber: number | null = null;
    const updatedRange = result?.updates?.updatedRange;
    if (typeof updatedRange === "string") {
      const rowMatch = updatedRange.match(/![A-Z]+(\d+)(?::[A-Z]+\d+)?$/);
      if (rowMatch) {
        appendedRowNumber = parseInt(rowMatch[1], 10);
      }
    }

    // 4. Persistir atómicamente en Supabase para concurrencia multi-operario
    const dbPayload: Record<string, any> = {
      spreadsheet_id: spreadsheetId,
      sheet_name: sheetName,
      lote,
      sku: sku || null,
      coil: coil || null,
      sae: sae || null,
      peso: peso || null,
      colada: colada || null,
      diametro,
      observacion: cleanObs,
      is_verified: true,
      verified_at: verifiedAtVal,
      verified_by: verifiedByVal,
      last_sync: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (appendedRowNumber !== null) {
      dbPayload.row_number = appendedRowNumber;
    }

    await supabase.from("registros_importacion").upsert(dbPayload);

    return new Response(
      JSON.stringify({
        message: "Sincronización Manual y DB Local Exitosa (v4.1)",
        lote,
        sheet: sheetName,
        row_number: appendedRowNumber,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
