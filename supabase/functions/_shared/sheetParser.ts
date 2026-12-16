export type CoreColumnKey =
  | "lote"
  | "sku"
  | "coil"
  | "sae"
  | "peso"
  | "colada"
  | "diametro";

export interface SheetLayout {
  headerRowIndex: number; // 0-based index inside A1:O35
  headerRowNumber: number; // 1-based row number in Google Sheets
  dataStartRow: number; // 1-based first data row
  coreCols: Partial<Record<CoreColumnKey, number>>;
  minCoreCol: number;
  maxCoreCol: number;
  colFecha: number | null;
  colObservaciones: number | null;
  colUsuario: number | null;
  colCheckbox: number | null;
  maxUsedCol: number;
  isLegacyFormat: boolean;
}

const CORE_KEYS: CoreColumnKey[] = [
  "lote",
  "coil",
  "peso",
  "sku",
  "colada",
  "sae",
  "diametro",
];

/**
 * Convierte un índice de columna 0-based (0 -> A, 10 -> K, 11 -> L) a letra A1.
 */
export function columnIndexToLetter(index: number): string {
  if (index < 0) {
    throw new Error(`Índice de columna inválido: ${index}`);
  }
  let n = index;
  let letter = "";
  while (n >= 0) {
    letter = String.fromCharCode((n % 26) + 65) + letter;
    n = Math.floor(n / 26) - 1;
  }
  return letter;
}

/**
 * Formatea una referencia de hoja + rango A1 escapando comillas simples.
 */
export function formatSheetRange(sheetName: string, a1Range: string): string {
  const safeName = String(sheetName || "Hoja1").replace(/'/g, "''");
  return `'${safeName}'!${a1Range}`;
}

/**
 * Normaliza un encabezado quitando tildes, paréntesis de unidades y signos extra.
 */
export function normalizeHeader(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  return String(raw)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9\s/_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchCoreHeader(norm: string): CoreColumnKey | null {
  if (!norm) return null;

  if (
    norm === "lote" ||
    norm === "lot" ||
    norm === "no lote" ||
    norm === "nro lote" ||
    norm === "numero de lote" ||
    norm.startsWith("lote ")
  ) {
    return "lote";
  }

  if (norm === "sku" || norm === "codigo sku" || norm === "cod sku") {
    return "sku";
  }

  if (
    norm === "coil" ||
    norm === "rollo" ||
    norm === "coil / rollo" ||
    norm === "coil/rollo" ||
    norm === "coil/bundle" ||
    norm === "bundle" ||
    norm === "no rollo" ||
    norm === "nro rollo" ||
    norm.startsWith("coil ")
  ) {
    return "coil";
  }

  if (
    norm === "sae" ||
    norm === "sae / mat" ||
    norm === "sae/mat" ||
    norm === "calidad" ||
    norm === "grado" ||
    norm === "tipo acero" ||
    norm === "tipo de acero" ||
    norm === "acero" ||
    norm.startsWith("sae ")
  ) {
    return "sae";
  }

  if (
    norm === "peso" ||
    norm === "peso neto" ||
    norm === "peso bruto" ||
    norm === "peso kg" ||
    norm === "weight" ||
    norm.startsWith("peso ")
  ) {
    return "peso";
  }

  if (
    norm === "colada" ||
    norm === "heat" ||
    norm === "no colada" ||
    norm === "nro colada" ||
    norm.startsWith("colada ")
  ) {
    return "colada";
  }

  if (
    norm === "diametro" ||
    norm === "diam" ||
    norm === "calibre" ||
    norm === "medida" ||
    norm.startsWith("diametro ")
  ) {
    return "diametro";
  }

  return null;
}

function matchMetaHeader(
  norm: string,
): "fecha" | "observaciones" | "usuario" | "checkbox" | null {
  if (!norm) return null;

  if (
    norm === "fecha" ||
    norm === "fecha verificacion" ||
    norm === "fecha de verificacion" ||
    norm === "verified_at" ||
    norm === "verified at" ||
    norm.startsWith("fecha ")
  ) {
    return "fecha";
  }

  if (
    norm === "observaciones" ||
    norm === "observacion" ||
    norm === "obs" ||
    norm === "notas" ||
    norm === "nota" ||
    norm === "comentario" ||
    norm === "comentarios"
  ) {
    return "observaciones";
  }

  if (
    norm === "usuario" ||
    norm === "operador" ||
    norm === "operario" ||
    norm === "verificador" ||
    norm === "verificado por" ||
    norm === "verified_by" ||
    norm === "verified by"
  ) {
    return "usuario";
  }

  if (
    norm === "verificado" ||
    norm === "verificacion" ||
    norm === "check" ||
    norm === "checkbox" ||
    norm === "is_verified" ||
    norm === "ok"
  ) {
    return "checkbox";
  }

  return null;
}

function isBooleanCell(val: unknown): boolean {
  if (val === true || val === false) return true;
  if (typeof val !== "string") return false;
  const trimmed = val.trim().toUpperCase();
  return trimmed === "TRUE" || trimmed === "FALSE";
}

/**
 * Analiza un rango de vista previa (A1:O35) para detectar dinámicamente:
 * - La fila de encabezados (exigiendo >= 4 columnas núcleo para ignorar cuadros resumen)
 * - Las columnas núcleo (lote, sku, coil, sae, peso, colada, diametro)
 * - Las columnas operativas (colFecha, colObservaciones, colUsuario, colCheckbox)
 */
export function parseSheetLayout(previewRows: any[][]): SheetLayout | null {
  if (!Array.isArray(previewRows) || previewRows.length === 0) {
    return null;
  }

  const maxRowScan = Math.min(previewRows.length, 35);
  let bestRowIndex = -1;
  let bestCoreCount = 0;
  let bestCoreCols: Partial<Record<CoreColumnKey, number>> = {};

  for (let r = 0; r < maxRowScan; r++) {
    const row = previewRows[r];
    if (!Array.isArray(row)) continue;

    const foundCols: Partial<Record<CoreColumnKey, number>> = {};
    const maxColScan = Math.min(row.length, 15); // A..O (0..14)

    for (let c = 0; c < maxColScan; c++) {
      const norm = normalizeHeader(row[c]);
      const key = matchCoreHeader(norm);
      // Conservar la primera ocurrencia más a la izquierda para ignorar resúmenes laterales
      if (key && foundCols[key] === undefined) {
        foundCols[key] = c;
      }
    }

    const coreCount = CORE_KEYS.filter((k) => foundCols[k] !== undefined).length;
    if (coreCount >= 4 && coreCount > bestCoreCount) {
      bestCoreCount = coreCount;
      bestRowIndex = r;
      bestCoreCols = foundCols;
    }
  }

  if (bestRowIndex === -1) {
    return null;
  }

  const headerRow = previewRows[bestRowIndex] || [];
  const coreIndices = Object.values(bestCoreCols).filter(
    (v): v is number => typeof v === "number",
  );
  const minCoreCol = Math.min(...coreIndices);
  const maxCoreCol = Math.max(...coreIndices);

  let colFecha: number | null = null;
  let colObservaciones: number | null = null;
  let colUsuario: number | null = null;
  let colCheckbox: number | null = null;

  const maxHeaderScan = Math.min(headerRow.length, 15);
  for (let c = 0; c < maxHeaderScan; c++) {
    const norm = normalizeHeader(headerRow[c]);
    const meta = matchMetaHeader(norm);
    if (!meta) continue;

    if (meta === "fecha" && colFecha === null) colFecha = c;
    if (meta === "observaciones" && colObservaciones === null)
      colObservaciones = c;
    if (meta === "usuario" && colUsuario === null) colUsuario = c;
    if (meta === "checkbox" && colCheckbox === null) colCheckbox = c;
  }

  // Detectar columna de checkbox sin encabezado inspeccionando filas de datos (TRUE/FALSE)
  if (colCheckbox === null) {
    const dataPreviewLimit = Math.min(previewRows.length, bestRowIndex + 20);
    const knownMetaCols = new Set(
      [colFecha, colObservaciones, colUsuario].filter(
        (v): v is number => v !== null,
      ),
    );

    for (let c = maxCoreCol + 1; c < 15; c++) {
      if (knownMetaCols.has(c)) continue;
      // Si la celda de encabezado tiene texto distinto a vacío, evitar confundir columnas ajenas
      const headerText = normalizeHeader(headerRow[c]);
      if (headerText !== "" && matchMetaHeader(headerText) !== "checkbox") {
        continue;
      }

      let hasBoolean = false;
      for (let r = bestRowIndex + 1; r < dataPreviewLimit; r++) {
        const val = previewRows[r]?.[c];
        if (isBooleanCell(val)) {
          hasBoolean = true;
          break;
        }
      }

      if (hasBoolean) {
        colCheckbox = c;
        break;
      }
    }
  }

  // Compatibilidad con formato clásico sin encabezados en H:J (fila 1, columnas A:G)
  const headerRowNumber = bestRowIndex + 1;
  const isLegacyCandidate =
    headerRowNumber === 1 &&
    colFecha === null &&
    colObservaciones === null &&
    colUsuario === null;

  if (isLegacyCandidate) {
    const baseCheckbox = colCheckbox ?? maxCoreCol + 1; // H (7)
    colCheckbox = baseCheckbox;
    colFecha = baseCheckbox + 1; // I (8)
    colUsuario = baseCheckbox + 2; // J (9)
  } else if (colCheckbox === null) {
    // Fallback estructural para plantilla nueva con datos vacíos en vista previa
    if (colObservaciones !== null) {
      let candidate = colObservaciones + 1;
      while (candidate === colFecha || candidate === colUsuario) {
        candidate++;
      }
      colCheckbox = candidate;
    } else {
      let candidate = Math.max(maxCoreCol, colFecha ?? -1) + 1;
      while (candidate === colFecha || candidate === colUsuario) {
        candidate++;
      }
      colCheckbox = candidate;
    }
  }

  const allCols = [
    maxCoreCol,
    colFecha ?? -1,
    colObservaciones ?? -1,
    colUsuario ?? -1,
    colCheckbox ?? -1,
  ];
  const maxUsedCol = Math.max(...allCols);

  return {
    headerRowIndex: bestRowIndex,
    headerRowNumber,
    dataStartRow: headerRowNumber + 1,
    coreCols: bestCoreCols,
    minCoreCol,
    maxCoreCol,
    colFecha,
    colObservaciones,
    colUsuario,
    colCheckbox,
    maxUsedCol,
    isLegacyFormat: isLegacyCandidate,
  };
}

/**
 * Calcula la columna destino para el encabezado "Usuario" cuando no existe en la hoja.
 */
export function resolveTargetUsuarioCol(layout: SheetLayout): {
  colIndex: number;
  needsHeaderCreation: boolean;
} {
  if (layout.colUsuario !== null) {
    return { colIndex: layout.colUsuario, needsHeaderCreation: false };
  }
  const colIndex =
    Math.max(
      layout.maxCoreCol,
      layout.colFecha ?? -1,
      layout.colObservaciones ?? -1,
      layout.colCheckbox ?? -1,
    ) + 1;
  return { colIndex, needsHeaderCreation: true };
}

/**
 * Lee y limpia el texto de una celda por índice de columna.
 */
export function getCellText(row: any[], colIndex: number | undefined): string | null {
  if (colIndex === undefined || colIndex < 0 || !Array.isArray(row)) {
    return null;
  }
  const val = row[colIndex];
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  return str === "" ? null : str;
}

/**
 * Parsea un peso numérico desde cadena con comas/espacios.
 */
export function parsePesoValue(raw: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned) return null;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}
