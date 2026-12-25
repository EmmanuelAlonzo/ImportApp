import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  columnIndexToLetter,
  formatSheetRange,
  parseSheetLayout,
  resolveTargetUsuarioCol,
  type SheetLayout,
} from "../_shared/sheetParser.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// Convierte una clave privada en formato PKCS#1 a envoltorio PKCS#8 para WebCrypto si fuese necesario
function pkcs1ToPkcs8(pkcs1Bytes: Uint8Array): Uint8Array {
  const algorithmIdentifier = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
    0x01, 0x05, 0x00,
  ]);

  function encodeLength(len: number): Uint8Array {
    if (len < 128) return new Uint8Array([len]);
    if (len < 256) return new Uint8Array([0x81, len]);
    return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
  }

  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const octetStringHeader = new Uint8Array([
    0x04,
    ...encodeLength(pkcs1Bytes.length),
  ]);

  const inner = new Uint8Array([
    ...version,
    ...algorithmIdentifier,
    ...octetStringHeader,
    ...pkcs1Bytes,
  ]);

  const sequenceHeader = new Uint8Array([0x30, ...encodeLength(inner.length)]);
  return new Uint8Array([...sequenceHeader, ...inner]);
}

// Sanitiza y decodifica robustamente el PEM de GOOGLE_PRIVATE_KEY a Uint8Array
function cleanPrivateKey(rawKey: string): Uint8Array {
  if (!rawKey) {
    throw new Error("GOOGLE_PRIVATE_KEY no está configurada.");
  }

  let key = rawKey.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }

  key = key.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
  key = key
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, "")
    .replace(/-----END (?:RSA )?PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");

  key = key.replace(/[^A-Za-z0-9+/=_-]/g, "");
  key = key.replace(/-/g, "+").replace(/_/g, "/");

  const remainder = key.length % 4;
  if (remainder === 2) {
    key += "==";
  } else if (remainder === 3) {
    key += "=";
  }

  try {
    const binaryString = atob(key);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  } catch (err: any) {
    throw new Error(
      `Fallo al decodificar base64 de GOOGLE_PRIVATE_KEY: ${err.message}`,
    );
  }
}

async function getGoogleAccessToken(): Promise<string> {
  const clientEmail = Deno.env.get("GOOGLE_CLIENT_EMAIL")!;
  const rawKey = Deno.env.get("GOOGLE_PRIVATE_KEY")!;

  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: clientEmail,
    scope:
      "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive",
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

  const binaryKey = cleanPrivateKey(rawKey);

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      binaryKey.buffer as ArrayBuffer,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch (pkcs8Err: any) {
    try {
      const pkcs8Wrapped = pkcs1ToPkcs8(binaryKey);
      cryptoKey = await crypto.subtle.importKey(
        "pkcs8",
        pkcs8Wrapped.buffer as ArrayBuffer,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
      );
    } catch {
      throw new Error(`Error importando la clave privada: ${pkcs8Err.message}`);
    }
  }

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
  if (!tokenData.access_token)
    throw new Error(`Auth failed: ${JSON.stringify(tokenData)}`);
  return tokenData.access_token;
}

// Descubrimiento autónomo global mediante Google Drive API v3
async function discoverActiveSheet(accessToken: string): Promise<string> {
  const query = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=modifiedTime desc&pageSize=10&fields=files(id,name,modifiedTime,createdTime)`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (data.error) {
    throw new Error(`Google Drive API Error: ${JSON.stringify(data.error)}`);
  }
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }
  throw new Error(
    "No se encontró ningún archivo de Google Sheets activo en la cuenta de servicio de Google Drive.",
  );
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json();

    let recordsToProcess: any[] = [];

    // Caso 1: Sincronización masiva forzada de todos los verificados pendientes en DB
    if (body.sync_all_pending === true) {
      const supabaseClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
      let query = supabaseClient
        .from("registros_importacion")
        .select("*")
        .eq("is_verified", true)
        .not("row_number", "is", null);

      if (!body.force_all) {
        query = query.is("last_sync", null);
      }

      const { data: dbRecords, error: dbErr } = await query;

      if (dbErr) {
        throw new Error(
          `Error consultando registros en Supabase: ${dbErr.message}`,
        );
      }
      const dbList = dbRecords || [];
      const dbIds = new Set(dbList.map((r) => r.id));
      const extraUnchecks = Array.isArray(body.records)
        ? body.records.filter(
            (r) => r && r.is_verified === false && (!r.id || !dbIds.has(r.id)),
          )
        : [];
      recordsToProcess = [...dbList, ...extraUnchecks];
    } else if (Array.isArray(body.records)) {
      // Caso 2: Lote explícito de registros (batch de 10)
      recordsToProcess = body.records;
    } else if (Array.isArray(body)) {
      recordsToProcess = body;
    } else {
      // Caso 3: Registro individual (webhook o llamada directa)
      const record = body.record || body;
      const oldRecord = body.old_record || {};

      // Protección frente a múltiples triggers concurrentes si viene de webhook
      if (
        body.type === "UPDATE" &&
        oldRecord.is_verified === record.is_verified
      ) {
        return new Response(
          JSON.stringify({ message: "Ignorado: Sin cambio en verificación" }),
          {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
      recordsToProcess = [record];
    }

    // Filtrar registros con row_number (incluyendo desmarques explícitos is_verified: false)
    const validRecords = recordsToProcess.filter(
      (r) =>
        r &&
        r.row_number &&
        (r.is_verified === true || r.is_verified === false),
    );

    if (validRecords.length === 0) {
      return new Response(
        JSON.stringify({
          message:
            "Nada que escribir (no hay registros verificados con row_number)",
          count: 0,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const accessToken = await getGoogleAccessToken();

    // 1. Resolver spreadsheet_id
    let spreadsheet_id = validRecords[0]?.spreadsheet_id || body.spreadsheet_id;

    if (!spreadsheet_id) {
      try {
        const supabaseClient = createClient(
          Deno.env.get("SUPABASE_URL")!,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
        );
        const { data: settings, error: settingsError } = await supabaseClient
          .from("app_settings")
          .select("active_spreadsheet_id")
          .eq("id", 1)
          .single();

        if (!settingsError && settings?.active_spreadsheet_id) {
          spreadsheet_id = settings.active_spreadsheet_id;
        }
      } catch (dbErr: any) {
        console.error("Error consultando app_settings en DB:", dbErr.message);
      }
    }

    // 2. Si sigue sin existir, descubrir dinámicamente vía Drive API (último modificado)
    if (!spreadsheet_id) {
      console.log(
        "Resolviendo spreadsheet_id de forma autónoma desde Google Drive...",
      );
      spreadsheet_id = await discoverActiveSheet(accessToken);
    }

    if (!spreadsheet_id) {
      throw new Error(
        "No se pudo resolver el spreadsheet_id para la escritura en Sheets.",
      );
    }

    // 3. Detectar dinámicamente encabezados y columnas por cada hoja involucrada
    // Consultar pestañas reales del libro en Google Sheets
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const metaJson = await metaRes.json();
    const existingSheets = new Set<string>(
      (metaJson?.sheets || [])
        .map((s: any) => s?.properties?.title)
        .filter(Boolean),
    );

    const activeRecords =
      existingSheets.size > 0
        ? validRecords.filter((r) => existingSheets.has(r.sheet_name || "Hoja1"))
        : validRecords;
    const skippedRecords =
      existingSheets.size > 0
        ? validRecords.filter((r) => !existingSheets.has(r.sheet_name || "Hoja1"))
        : [];
    const skippedSheets = [
      ...new Set(skippedRecords.map((r) => r.sheet_name || "Hoja1")),
    ];

    if (activeRecords.length === 0) {
      return new Response(
        JSON.stringify({
          message: "Ninguna pestaña de los registros existe en el libro activo.",
          spreadsheet_id,
          count: 0,
          synced_ids: [],
          skipped_sheets: skippedSheets,
          skipped_count: skippedRecords.length,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const uniqueSheets = [
      ...new Set(activeRecords.map((item) => item.sheet_name || "Hoja1")),
    ];

    const layoutBySheet = new Map<
      string,
      {
        layout: SheetLayout;
        usuarioColIndex: number;
        needsHeaderCreation: boolean;
      }
    >();

    for (const sheetName of uniqueSheets) {
      const previewRange = formatSheetRange(sheetName, "A1:O35");
      const previewUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values/${encodeURIComponent(previewRange)}`;
      const previewRes = await fetch(previewUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const previewData = await previewRes.json();

      if (previewData.error) {
        throw new Error(
          `Error leyendo encabezados de '${sheetName}': ${JSON.stringify(previewData.error)}`,
        );
      }

      const layout = parseSheetLayout(previewData.values || []);
      if (!layout) {
        throw new Error(
          `No se detectó fila de encabezados válida en '${sheetName}' (rango A1:O35).`,
        );
      }

      const { colIndex: usuarioColIndex, needsHeaderCreation } =
        resolveTargetUsuarioCol(layout);

      layoutBySheet.set(sheetName, {
        layout,
        usuarioColIndex,
        needsHeaderCreation,
      });
    }

    // 4. Construir actualizaciones no contiguas por celda (Checkbox, Fecha, Usuario y Observaciones opcional)
    const updateRanges: Array<{ range: string; values: any[][] }> = [];
    const headerWrittenSheets = new Set<string>();
    const syncedRecordIds: any[] = [];
    let syncedCount = 0;
    let verifiedCount = 0;
    let uncheckedCount = 0;

    for (const item of activeRecords) {
      const sheetName = item.sheet_name || "Hoja1";
      const sheetInfo = layoutBySheet.get(sheetName);
      if (!sheetInfo) continue;

      const { layout, usuarioColIndex, needsHeaderCreation } = sheetInfo;

      // Si no existía columna "Usuario", crear el encabezado una sola vez por hoja en la fila de encabezados
      if (needsHeaderCreation && !headerWrittenSheets.has(sheetName)) {
        updateRanges.push({
          range: formatSheetRange(
            sheetName,
            `${columnIndexToLetter(usuarioColIndex)}${layout.headerRowNumber}`,
          ),
          values: [["Usuario"]],
        });
        headerWrittenSheets.add(sheetName);
      }

      const date = new Date(item.verified_at || Date.now());
      const yyyy = date.getFullYear();
      const mm = String(date.getMonth() + 1).padStart(2, "0");
      const dd = String(date.getDate()).padStart(2, "0");
      const hh = String(date.getHours()).padStart(2, "0");
      const min = String(date.getMinutes()).padStart(2, "0");
      const ss = String(date.getSeconds()).padStart(2, "0");
      const formattedDate = `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;

      const isUncheck = item.is_verified === false;
      const rowNum = item.row_number;
      const verifiedBy = isUncheck ? "" : item.verified_by || "Operador";
      const observacionVal = isUncheck
        ? ""
        : typeof item.observacion === "string"
          ? item.observacion.trim()
          : "";

      if (layout.colCheckbox !== null) {
        updateRanges.push({
          range: formatSheetRange(
            sheetName,
            `${columnIndexToLetter(layout.colCheckbox)}${rowNum}`,
          ),
          values: [[isUncheck ? false : true]],
        });
      }

      if (layout.colFecha !== null) {
        updateRanges.push({
          range: formatSheetRange(
            sheetName,
            `${columnIndexToLetter(layout.colFecha)}${rowNum}`,
          ),
          values: [[isUncheck ? "" : formattedDate]],
        });
      }

      updateRanges.push({
        range: formatSheetRange(
          sheetName,
          `${columnIndexToLetter(usuarioColIndex)}${rowNum}`,
        ),
        values: [[verifiedBy]],
      });

      // Escribir Observaciones si tiene valor, o limpiar si es desmarque
      if (
        layout.colObservaciones !== null &&
        (isUncheck || observacionVal !== "")
      ) {
        updateRanges.push({
          range: formatSheetRange(
            sheetName,
            `${columnIndexToLetter(layout.colObservaciones)}${rowNum}`,
          ),
          values: [[observacionVal]],
        });
      }

      if (isUncheck) {
        uncheckedCount++;
      } else {
        verifiedCount++;
        if (item.id) {
          syncedRecordIds.push(item.id);
        }
      }
      syncedCount++;
    }

    if (updateRanges.length === 0) {
      return new Response(
        JSON.stringify({
          message: "No se generaron rangos de actualización válidos.",
          spreadsheet_id,
          count: 0,
          synced_ids: [],
          skipped_sheets: skippedSheets,
          skipped_count: skippedRecords.length,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // 5. Ejecutar batchUpdate en Google Sheets
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values:batchUpdate`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: updateRanges,
      }),
    });

    const result = await res.json();
    if (result.error) {
      throw new Error(
        `Google Sheets API Error: ${JSON.stringify(result.error)}`,
      );
    }

    // 6. Actualizar last_sync = NOW() en Supabase únicamente para los IDs verificados confirmados
    if (syncedRecordIds.length > 0) {
      try {
        const supabaseClient = createClient(
          Deno.env.get("SUPABASE_URL")!,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
        );
        const nowIso = new Date().toISOString();
        await supabaseClient
          .from("registros_importacion")
          .update({
            last_sync: nowIso,
            updated_at: nowIso,
          })
          .in("id", syncedRecordIds);
      } catch (dbErr: any) {
        console.warn(
          "Aviso actualizando last_sync en Supabase:",
          dbErr.message,
        );
      }
    }

    return new Response(
      JSON.stringify({
        message: `Sincronización con Google Sheets exitosa. ${verifiedCount} verificados, ${uncheckedCount} desmarques.`,
        spreadsheet_id,
        count: verifiedCount,
        verified_count: verifiedCount,
        unchecked_count: uncheckedCount,
        total_operations: syncedCount,
        synced_ids: syncedRecordIds,
        updatedCells:
          result.totalUpdatedCells || result.responses?.[0]?.updatedCells,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    console.error("Error fatal en write-verification:", err.message);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
