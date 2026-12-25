import {
    AlertTriangle,
    ArrowRight,
    Check,
    CheckCircle,
    Flame,
    Loader2,
    Pencil,
    RefreshCw,
    Sparkles,
    X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import ObservationSelector from "../components/ObservationSelector";
import { useAuth } from "../context/AuthContext";
import { sheetSyncService } from "../services/sheetSyncService";
import { supabase, releaseOperatorReservations } from "../services/supabase";

const isRollVerified = (item) => item?.is_verified === true;

const hasActiveReservation = (item) =>
  item?.reserved_by !== null &&
  item?.reserved_by !== undefined &&
  String(item.reserved_by).trim() !== "";

const isRollAvailable = (item) =>
  !isRollVerified(item) && !hasActiveReservation(item);

const parseRowOrder = (val) => {
  if (val === null || val === undefined || val === "") return Infinity;
  const num = Number(val);
  return Number.isFinite(num) ? num : Infinity;
};

const compareRollsByRowAndId = (a, b) => {
  const rowDiff = parseRowOrder(a?.row_number) - parseRowOrder(b?.row_number);
  if (rowDiff !== 0) return rowDiff;

  const aId = Number(a?.id);
  const bId = Number(b?.id);
  if (Number.isFinite(aId) && Number.isFinite(bId)) {
    return aId - bId;
  }
  return String(a?.id || "").localeCompare(String(b?.id || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
};

export default function Mode2CoilSearch({ selectedDiam, onVerifySuccess }) {
  const { user, operatorId: authOperatorId } = useAuth();
  const operatorId =
    authOperatorId ||
    user?.id ||
    user?.nombre ||
    (typeof localStorage !== "undefined"
      ? localStorage.getItem("device_session_id")
      : null) ||
    "operador";

  // Catálogo de rollos y coladas existentes del calibre activo
  const [diameterRolls, setDiameterRolls] = useState([]);
  const [loadingColadas, setLoadingColadas] = useState(false);

  // Selección exclusiva por colada
  const [selectedColada, setSelectedColada] = useState("");
  const [searching, setSearching] = useState(false);

  // Bobina seleccionada y apartada
  const [selectedRoll, setSelectedRoll] = useState(null);
  const [observacion, setObservacion] = useState(null);
  const [confirming, setConfirming] = useState(false);

  // Edición en línea de colada sobre el rollo seleccionado
  const [isEditingColada, setIsEditingColada] = useState(false);
  const [editedColada, setEditedColada] = useState("");
  const [savingColada, setSavingColada] = useState(false);

  // Coladas cruzadas (C001, C002, C003...)
  const [crossColadas, setCrossColadas] = useState([]);
  const [activeCrossCode, setActiveCrossCode] = useState(null);
  const [savingCross, setSavingCross] = useState(false);

  // Menú desplegable personalizado de coladas
  const [coladaMenuOpen, setColadaMenuOpen] = useState(false);
  const coladaDropdownRef = useRef(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [selectedWeight, setSelectedWeight] = useState("");

  const coladaWeights = useMemo(() => {
    if (!selectedColada) return [];
    const set = new Set();
    diameterRolls.forEach((r) => {
      if (String(r.colada || "").trim() === selectedColada && r.peso !== null && r.peso !== undefined && r.peso !== "") {
        const num = Number(r.peso);
        if (Number.isFinite(num)) set.add(String(num));
      }
    });
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [diameterRolls, selectedColada]);

  useEffect(() => {
    setSelectedWeight("");
  }, [selectedColada]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (coladaDropdownRef.current && !coladaDropdownRef.current.contains(e.target)) {
        setColadaMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Mensajes de retroalimentación
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Referencia de reserva activa en Supabase
  const activeReservationIdRef = useRef(null);

  const getOperatorIdentifier = () =>
    user?.id ? String(user.id) : String(operatorId);

  // Liberar bobina apartada por este operario en Supabase
  const releaseReservation = async (rollId) => {
    if (!rollId) return;
    try {
      await supabase
        .from("registros_importacion")
        .update({ reserved_by: null, reserved_at: null })
        .eq("id", rollId)
        .eq("reserved_by", getOperatorIdentifier());
    } catch (e) {
      console.warn("Aviso: Error liberando bobina en Supabase:", e);
    }
  };

  // Cargar todas las coladas y rollos existentes del calibre activo
  const fetchDiameterCatalog = async (advanceToFirst = false) => {
    if (!selectedDiam) {
      setDiameterRolls([]);
      return [];
    }
    setLoadingColadas(true);
    try {
      let { data, error: qErr } = await supabase
        .from("registros_importacion")
        .select("*")
        .eq("sheet_name", selectedDiam)
        .order("row_number", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(2000);

      if (qErr) throw qErr;

      const catalog = (Array.isArray(data) ? data : [])
        .slice()
        .sort(compareRollsByRowAndId);
      setDiameterRolls(catalog);

      if (advanceToFirst) {
        const targetColada = selectedColada
          ? String(selectedColada).trim()
          : String(
              catalog.find((item) => {
                const colada = String(item.colada || "").trim();
                return colada && isRollAvailable(item);
              })?.colada || "",
            ).trim();

        if (targetColada) {
          setSelectedColada(targetColada);
          await handleNextAvailable(targetColada, {
            preserveSuccess: false,
            prefetchedRows: catalog,
          });
        }
      }
      return catalog;
    } catch (err) {
      console.error("Error cargando catálogo de coladas:", err);
      setError(
        `Error de red o base de datos al cargar coladas: ${err.message}`,
      );
      return [];
    } finally {
      setLoadingColadas(false);
    }
  };

  // Agrupar coladas únicas existentes para el calibre activo (misma regla que el apartado)
  const coladaCatalog = useMemo(() => {
    const map = new Map();
    for (const item of diameterRolls) {
      const coladaStr = String(item.colada || "").trim();
      if (!coladaStr) continue;
      if (!map.has(coladaStr)) {
        map.set(coladaStr, {
          colada: coladaStr,
          totalCount: 0,
          availableCount: 0,
          verifiedCount: 0,
        });
      }
      const entry = map.get(coladaStr);
      entry.totalCount += 1;
      if (isRollVerified(item)) {
        entry.verifiedCount += 1;
      } else if (!hasActiveReservation(item)) {
        entry.availableCount += 1;
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.availableCount > 0 && b.availableCount === 0) return -1;
      if (a.availableCount === 0 && b.availableCount > 0) return 1;
      return a.colada.localeCompare(b.colada, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
  }, [diameterRolls]);

  // Limpieza al desmontar componente
  useEffect(() => {
    return () => {
      if (activeReservationIdRef.current) {
        const idToFree = activeReservationIdRef.current;
        activeReservationIdRef.current = null;
        releaseReservation(idToFree);
      }
    };
  }, []);

  const fetchCrossColadas = async () => {
    if (!selectedDiam) {
      setCrossColadas([]);
      return;
    }
    try {
      const { data } = await supabase
        .from("rollos_sin_etiqueta")
        .select("id, codigo_temporal, sheet_name, created_at")
        .eq("sheet_name", selectedDiam)
        .like("codigo_temporal", "C%")
        .order("created_at", { ascending: true });
      const grouped = new Map();
      (data || []).forEach((row) => {
        const code = String(row.codigo_temporal || "").trim();
        if (!code) return;
        if (!grouped.has(code)) {
          grouped.set(code, { code, colada: row.sheet_name || "", count: 0 });
        }
        grouped.get(code).count += 1;
      });
      setCrossColadas(Array.from(grouped.values()));
    } catch {}
  };

  const handleNewCrossColada = async () => {
    const input = window.prompt("Ingresa la colada cruzada (ej. 9-12 dígitos):");
    if (!input || !input.trim()) return;
    const coladaVal = input.trim();
    setSavingCross(true);
    setError("");
    try {
      const { data: allC } = await supabase
        .from("rollos_sin_etiqueta")
        .select("codigo_temporal")
        .like("codigo_temporal", "C%");
      let maxNum = 0;
      (allC || []).forEach((r) => {
        const m = String(r.codigo_temporal || "").match(/^C(\d+)$/i);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      });
      const nextCode = `C${String(maxNum + 1).padStart(3, "0")}`;
      const { error: insErr } = await supabase
        .from("rollos_sin_etiqueta")
        .insert({
          sheet_name: selectedDiam,
          codigo_temporal: nextCode,
          status: "pendiente",
          created_by: getOperatorIdentifier(),
        });
      if (insErr) throw insErr;
      setActiveCrossCode({ code: nextCode, colada: coladaVal });
      setSuccessMsg(`Colada cruzada ${nextCode} (${coladaVal}) registrada. Marca ${nextCode} en la etiqueta.`);
      await fetchCrossColadas();
    } catch (err) {
      setError("Error al registrar colada cruzada: " + err.message);
    } finally {
      setSavingCross(false);
    }
  };

  const handleQuickCrossRoll = async (item) => {
    setSavingCross(true);
    setError("");
    try {
      const uniqueSuffix = String(Date.now()).slice(-4);
      const { error: insErr } = await supabase
        .from("rollos_sin_etiqueta")
        .insert({
          sheet_name: selectedDiam,
          codigo_temporal: `${item.code}-${uniqueSuffix}`,
          status: "pendiente",
          created_by: getOperatorIdentifier(),
        });
      if (insErr) throw insErr;
      setActiveCrossCode({ code: item.code, colada: item.colada });
      setSuccessMsg(`Rollo registrado bajo ${item.code} (${item.colada}). Marca ${item.code} en la etiqueta.`);
      await fetchCrossColadas();
    } catch (err) {
      setError("Error al registrar rollo de colada cruzada: " + err.message);
    } finally {
      setSavingCross(false);
    }
  };

  // Limpieza y carga inicial al cambiar de calibre
  useEffect(() => {
    if (activeReservationIdRef.current) {
      const idToFree = activeReservationIdRef.current;
      activeReservationIdRef.current = null;
      releaseReservation(idToFree);
    }
    setSelectedRoll(null);
    setObservacion(null);
    setIsEditingColada(false);
    setEditedColada("");
    setError("");
    setSuccessMsg("");
    setActiveCrossCode(null);
    setSelectedColada("");

    fetchDiameterCatalog(false);
    fetchCrossColadas();
  }, [selectedDiam]);

  // Suscripción en tiempo real para mantener actualizada la lista de coladas existentes
  useEffect(() => {
    if (!selectedDiam) return;
    const channel = supabase
      .channel(`mode2_coladas_${selectedDiam}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "registros_importacion",
        },
        (payload) => {
          const affectedSheet =
            payload.new?.sheet_name || payload.old?.sheet_name;
          if (!affectedSheet || affectedSheet === selectedDiam) {
            fetchDiameterCatalog(false);
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedDiam]);

  // Intentar apartar atómicamente un candidato específico respetando is_verified (false|null) y reserved_by (null|"")
  const tryClaimCandidate = async (candidate) => {
    const operatorIdentifier = getOperatorIdentifier();
    await releaseOperatorReservations(operatorIdentifier);
    const nowIso = new Date().toISOString();

    const buildClaimQuery = () => {
      let q = supabase
        .from("registros_importacion")
        .update({
          reserved_by: operatorIdentifier,
          reserved_at: nowIso,
        })
        .eq("id", candidate.id);

      q =
        candidate.is_verified === null || candidate.is_verified === undefined
          ? q.is("is_verified", null)
          : q.eq("is_verified", false);

      q =
        candidate.reserved_by === ""
          ? q.eq("reserved_by", "")
          : q.is("reserved_by", null);

      return q.select();
    };

    let { data: updateData, error: updateError } = await buildClaimQuery();

    if (
      updateError &&
      (updateError.code === "23505" ||
        String(updateError.message || "").includes(
          "idx_one_active_reservation_per_operator",
        ))
    ) {
      await releaseOperatorReservations(operatorIdentifier);
      const retryRes = await buildClaimQuery();
      updateData = retryRes.data;
      updateError = retryRes.error;
    }

    if (updateError) {
      throw new Error(
        `Error de red o base de datos al apartar rollo: ${updateError.message}`,
      );
    }

    if (!updateData || updateData.length === 0) {
      return null;
    }

    return updateData[0];
  };

  // Al seleccionar una colada: liberar cualquier reserva previa y apartar el próximo disponible
  const handleSelectColada = async (coladaVal) => {
    setError("");
    setSuccessMsg("");
    await releaseOperatorReservations(getOperatorIdentifier());
    activeReservationIdRef.current = null;

    if (!coladaVal) {
      setSelectedColada("");
      setSelectedRoll(null);
      setObservacion(null);
      setIsEditingColada(false);
      return;
    }

    setSelectedColada(coladaVal);
    await handleNextAvailable(coladaVal, { preserveSuccess: false });
  };

  // Avance secuencial: libera el rollo actual y aparta el siguiente disponible de la colada
  const handleNextAvailable = async (
    coladaVal = selectedColada,
    {
      preserveSuccess = false,
      completedMessage = "",
      prefetchedRows = null,
      weightFilter = selectedWeight,
    } = {},
  ) => {
    const normalizedTarget = String(coladaVal || "").trim();
    if (!normalizedTarget || !selectedDiam) return;

    if (activeReservationIdRef.current) {
      const idToFree = activeReservationIdRef.current;
      activeReservationIdRef.current = null;
      await releaseReservation(idToFree);
    }

    setSelectedRoll(null);
    setObservacion(null);
    setIsEditingColada(false);
    setSearching(true);
    setError("");
    if (!preserveSuccess) {
      setSuccessMsg("");
    }

    try {
      let rows = prefetchedRows;
      if (!Array.isArray(rows)) {
        const { data, error: catalogError } = await supabase
          .from("registros_importacion")
          .select("*")
          .eq("sheet_name", selectedDiam)
          .order("row_number", { ascending: true, nullsFirst: false })
          .order("id", { ascending: true })
          .limit(2000);

        if (catalogError) {
          throw new Error(
            `Error de red o base de datos al consultar rollos: ${catalogError.message}`,
          );
        }
        rows = (Array.isArray(data) ? data : [])
          .slice()
          .sort(compareRollsByRowAndId);
        setDiameterRolls(rows);
      }

      const candidates = rows
        .filter((item) => {
          if (String(item.colada || "").trim() !== normalizedTarget) return false;
          if (!isRollAvailable(item)) return false;
          if (weightFilter !== "" && weightFilter !== null && weightFilter !== undefined) {
            return Number(item.peso) === Number(weightFilter);
          }
          return true;
        })
        .sort(compareRollsByRowAndId);

      if (candidates.length === 0) {
        if (completedMessage) {
          setSuccessMsg(
            `${completedMessage} La colada "${normalizedTarget}" ya no tiene rollos pendientes.`,
          );
        } else {
          setError(
            `La colada "${normalizedTarget}" ya no tiene rollos pendientes por verificar.`,
          );
        }
        return;
      }

      // Intentar apartar secuencialmente por si otro operario tomó el primero en paralelo
      let claimedRoll = null;
      for (const candidate of candidates) {
        const claimed = await tryClaimCandidate(candidate);
        if (claimed) {
          claimedRoll = claimed;
          break;
        }
      }

      if (!claimedRoll) {
        await fetchDiameterCatalog(false);
        setError(
          `Los rollos libres de la colada "${normalizedTarget}" fueron apartados o verificados por otro operario.`,
        );
        return;
      }

      activeReservationIdRef.current = claimedRoll.id;
      setSelectedRoll(claimedRoll);
      setObservacion(claimedRoll.observacion || null);
      setEditedColada(String(claimedRoll.colada || "").trim());
      setSelectedColada(String(claimedRoll.colada || "").trim());
      setError("");

      if (navigator.vibrate) {
        try {
          navigator.vibrate(50);
        } catch (vibErr) {}
      }
    } catch (err) {
      console.error("Error en handleNextAvailable:", err);
      setError(
        err?.message ||
          "Error de conexión o base de datos al consultar el próximo rollo.",
      );
    } finally {
      setSearching(false);
    }
  };

  // Guardar modificación de Colada en Supabase
  const handleSaveColada = async () => {
    if (!selectedRoll) return;
    const nextColada = editedColada.trim();
    if (!nextColada) {
      setError("La colada no puede quedar vacía.");
      return;
    }

    const currentColada = String(selectedRoll.colada || "").trim();
    if (nextColada === currentColada) {
      setIsEditingColada(false);
      return;
    }

    setSavingColada(true);
    setError("");
    setSuccessMsg("");

    try {
      const nowIso = new Date().toISOString();
      const updateFields = {
        colada: nextColada,
        updated_at: nowIso,
      };
      if (selectedRoll.is_verified === true) {
        updateFields.last_sync = null;
      }

      const { data: updatedRow, error: coladaErr } = await supabase
        .from("registros_importacion")
        .update(updateFields)
        .eq("id", selectedRoll.id)
        .select()
        .single();

      if (coladaErr) {
        throw coladaErr;
      }

      const finalRoll = updatedRow || { ...selectedRoll, ...updateFields };
      setSelectedRoll(finalRoll);
      setSelectedColada(nextColada);
      setIsEditingColada(false);

      setDiameterRolls((prev) =>
        prev.map((r) =>
          r.id === finalRoll.id ? { ...r, colada: nextColada } : r,
        ),
      );
      fetchDiameterCatalog(false);

      setSuccessMsg(`Colada actualizada a "${nextColada}" correctamente.`);
    } catch (err) {
      console.error("Error al actualizar colada:", err);
      setError(
        `Error de red o base de datos al modificar colada: ${err.message}`,
      );
    } finally {
      setSavingColada(false);
    }
  };

  // Liberar rollo apartado manualmente
  const handleCancelSelection = async () => {
    if (activeReservationIdRef.current) {
      const idToFree = activeReservationIdRef.current;
      activeReservationIdRef.current = null;
      await releaseReservation(idToFree);
    }
    setSelectedRoll(null);
    setObservacion(null);
    setIsEditingColada(false);
    setError("");
  };

  // Confirmar y guardar verificación (avanzando automáticamente al siguiente disponible de la colada)
  const handleVerify = async () => {
    if (!selectedRoll) return;

    setConfirming(true);
    setError("");
    setSuccessMsg("");

    const targetId = selectedRoll.id;
    const coladaVal = String(
      selectedColada || selectedRoll.colada || "",
    ).trim();
    const verifyTimestamp = new Date().toISOString();
    const operatorName = user?.nombre || "Operador";

    if (navigator.vibrate) {
      try {
        navigator.vibrate(100);
      } catch (e) {}
    }

    try {
      const cleanObs =
        observacion && String(observacion).trim() !== "" ? observacion : null;

      // Caso A: Rollo ya verificado -> actualizar observación y re-encolar con last_sync: null
      if (selectedRoll.is_verified === true) {
        const { error: obsUpdateErr } = await supabase
          .from("registros_importacion")
          .update({
            observacion: cleanObs,
            last_sync: null,
            updated_at: verifyTimestamp,
          })
          .eq("id", targetId);

        if (obsUpdateErr) {
          setError(
            `Error de base de datos al actualizar observación: ${obsUpdateErr.message}`,
          );
          return;
        }

        const updatedRecord = {
          ...selectedRoll,
          observacion: cleanObs,
          last_sync: null,
          updated_at: verifyTimestamp,
          sheet_name: selectedRoll.sheet_name || selectedDiam,
          spreadsheet_id: selectedRoll.spreadsheet_id,
        };

        sheetSyncService.addToQueue(updatedRecord);
        if (onVerifySuccess) onVerifySuccess(updatedRecord);

        const doneMsg = `¡Observación de Lote ${selectedRoll.lote || ""} actualizada y encolada para Google Sheets!`;
        activeReservationIdRef.current = null;
        setSelectedRoll(null);
        setObservacion(null);
        setIsEditingColada(false);
        setSuccessMsg(doneMsg);
        const freshRows = await fetchDiameterCatalog(false);
        await handleNextAvailable(coladaVal, {
          preserveSuccess: true,
          completedMessage: doneMsg,
          prefetchedRows: freshRows,
        });
        return;
      }

      // Caso B: Rollo pendiente -> verificación normal + observación
      const updatePayload = {
        is_verified: true,
        verified_at: verifyTimestamp,
        verified_by: operatorName,
        verification_mode: "Modo 2",
        observacion: cleanObs,
        reserved_by: null,
        reserved_at: null,
        updated_at: verifyTimestamp,
      };

      let { error: updateError } = await supabase
        .from("registros_importacion")
        .update(updatePayload)
        .eq("id", targetId);

      if (
        updateError &&
        (updateError.code === "PGRST204" ||
          updateError.message?.includes("verification_mode"))
      ) {
        delete updatePayload.verification_mode;
        const { error: fallbackErr } = await supabase
          .from("registros_importacion")
          .update(updatePayload)
          .eq("id", targetId);
        updateError = fallbackErr;
      }

      if (updateError) {
        setError(
          `Error de base de datos al guardar verificación: ${updateError.message}`,
        );
        return;
      }

      const verifiedRecord = {
        ...selectedRoll,
        is_verified: true,
        verified_at: verifyTimestamp,
        verified_by: operatorName,
        verification_mode: "Modo 2",
        observacion: cleanObs,
        sheet_name: selectedRoll.sheet_name || selectedDiam,
        spreadsheet_id: selectedRoll.spreadsheet_id,
      };

      sheetSyncService.addToQueue(verifiedRecord);
      sheetSyncService.flushQueue().catch(() => {});
      if (onVerifySuccess) onVerifySuccess(verifiedRecord);

      const doneMsg = `¡Coil #${selectedRoll.coil || selectedRoll.lote || ""} confirmado con éxito!`;
      activeReservationIdRef.current = null;
      setSelectedRoll(null);
      setObservacion(null);
      setIsEditingColada(false);
      setSuccessMsg(doneMsg);
      const freshRows = await fetchDiameterCatalog(false);
      await handleNextAvailable(coladaVal, {
        preserveSuccess: true,
        completedMessage: doneMsg,
        prefetchedRows: freshRows,
      });
    } catch (err) {
      console.error("Error al confirmar en Modo 2:", err);
      setError(`Error de red o base de datos al confirmar: ${err.message}`);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-1.5 sm:space-y-2.5">
      {/* Selector exclusivo de Coladas Existentes */}
      <div
        onKeyDown={(e) => {
          if (e.key === "Escape" && selectedColada && !isEditingColada) {
            handleSelectColada("");
          }
        }}
        className="bg-slate-900/90 border border-slate-800 rounded-2xl p-2 sm:p-3 shadow-xl space-y-1.5 sm:space-y-2"
      >

        <div className="flex flex-col sm:flex-row sm:items-end gap-2">
          <div className="flex-1 space-y-1" ref={coladaDropdownRef}>
            <div className="flex items-center justify-between gap-2">
              <span className="block text-[10px] font-black text-slate-300 tracking-wider uppercase">
                Coladas Existentes ({coladaCatalog.length})
              </span>
              {selectedColada && (
                <button
                  type="button"
                  onClick={() => {
                    setColadaMenuOpen(false);
                    handleSelectColada("");
                  }}
                  className="text-[10px] font-bold text-slate-400 hover:text-white rounded px-1.5 py-0.5 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>
            <div className="relative">
              {(() => {
                const activeStats = coladaCatalog.find(
                  (c) => c.colada === selectedColada,
                );
                return (
                  <button
                    type="button"
                    disabled={searching || confirming || loadingColadas}
                    onClick={() => setColadaMenuOpen((o) => !o)}
                    className="flex items-center justify-between w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 py-2.5 px-3 font-bold text-xs sm:text-sm focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 transition cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2 min-w-0 truncate">
                      <Flame className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="font-bold truncate">
                        {loadingColadas
                          ? "Cargando coladas..."
                          : selectedColada
                            ? selectedColada
                            : coladaCatalog.length === 0
                              ? "Sin coladas para este calibre"
                              : `Selecciona una colada (${coladaCatalog.length})`}
                      </span>
                    </span>
                    {activeStats && (
                      <span className="flex items-center gap-2 text-[11px] font-mono shrink-0 ml-2">
                        <span className="text-amber-400 font-semibold">
                          {activeStats.availableCount} pend.
                        </span>
                        <span className="text-slate-600">·</span>
                        <span className="text-emerald-400 font-semibold">
                          {activeStats.verifiedCount} verif.
                        </span>
                      </span>
                    )}
                  </button>
                );
              })()}

              {coladaMenuOpen && coladaCatalog.length > 0 && (
                <div className="absolute z-50 mt-1 w-full max-h-60 overflow-y-auto bg-slate-950 border border-slate-700 rounded-xl shadow-2xl divide-y divide-slate-800/80">
                  {coladaCatalog.map((c) => {
                    const isSelected = c.colada === selectedColada;
                    const isCross = /^C\d+/i.test(String(c.colada || ""));
                    return (
                      <button
                        key={c.colada}
                        type="button"
                        onClick={() => {
                          setColadaMenuOpen(false);
                          handleSelectColada(c.colada);
                        }}
                        className={`flex items-center justify-between w-full px-3 py-2.5 text-left text-xs sm:text-sm transition cursor-pointer ${
                          isSelected
                            ? "bg-sky-500/20 text-white"
                            : "hover:bg-slate-800/80 text-slate-200"
                        }`}
                      >
                        <span className="font-bold truncate flex items-center gap-1.5">
                          {isCross && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] font-mono">
                              CRUZADA
                            </span>
                          )}
                          <span>{c.colada}</span>
                        </span>
                        <span className="flex items-center gap-2 text-[11px] font-mono shrink-0 ml-2">
                          <span className="text-amber-400 font-semibold">
                            {c.availableCount} pend.
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-emerald-400 font-semibold">
                            {c.verifiedCount} verif.
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {selectedColada && coladaWeights.length > 0 && (
            <div className="sm:w-36 shrink-0">
              <select
                value={selectedWeight}
                onChange={(e) => {
                  const nextW = e.target.value;
                  setSelectedWeight(nextW);
                  handleNextAvailable(selectedColada, {
                    preserveSuccess: false,
                    weightFilter: nextW,
                  });
                }}
                disabled={searching || confirming}
                className="w-full bg-slate-950 text-emerald-400 text-xs font-black rounded-xl border border-slate-700 px-2.5 py-2.5 focus:outline-none focus:border-sky-400 cursor-pointer disabled:opacity-50"
                title="Filtrar por peso de la colada"
              >
                <option value="">Todos los pesos</option>
                {coladaWeights.map((w) => (
                  <option key={w} value={w}>
                    {parseFloat(w).toLocaleString()} KG
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleNewCrossColada}
              disabled={savingCross || !selectedDiam}
              className="px-2.5 py-2.5 bg-amber-950/70 hover:bg-amber-900/70 border border-amber-400/60 text-amber-300 rounded-xl text-[11px] sm:text-xs font-black transition active:scale-95 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              <span>+ Nueva colada cruzada</span>
            </button>
            <button
              type="button"
              onClick={() => handleNextAvailable(selectedColada)}
              disabled={
                confirming || savingColada || searching || !selectedColada
              }
              className="px-3 py-2.5 bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-[11px] sm:text-xs uppercase tracking-wider rounded-xl transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              title="Apartar el próximo rollo disponible de la colada seleccionada"
            >
            {searching ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowRight className="w-4 h-4" />
            )}
            <span>Siguiente disponible</span>
          </button>
          </div>
        </div>

        {crossColadas.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[10px] font-black text-amber-400 uppercase mr-1">
              Cruzadas:
            </span>
            {crossColadas.map((c) => (
              <button
                key={c.code}
                type="button"
                disabled={savingCross}
                onClick={() => handleQuickCrossRoll(c)}
                className="px-2.5 py-1 rounded-lg bg-amber-950/50 hover:bg-amber-900/60 border border-amber-500/40 text-amber-200 text-xs font-mono font-bold transition active:scale-95 cursor-pointer"
                title={`1 clic para registrar rollo de ${c.colada}`}
              >
                {c.code} · {c.colada} ({c.count})
              </button>
            ))}
            {activeCrossCode && (
              <span className="ml-auto px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-xs font-black font-mono">
                MARCAR: {activeCrossCode.code}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Alerta de Error / Sin pendientes */}
      {error && (
        <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs sm:text-sm px-4 py-3 rounded-xl text-center font-bold tracking-wide flex items-center justify-center space-x-2 shadow-lg">
          <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Alerta de Éxito */}
      {successMsg && (
        <div className="bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-xs sm:text-sm px-4 py-3 rounded-xl text-center font-bold tracking-wide flex items-center justify-center space-x-2 shadow-lg">
          <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* TARJETA DEL PRÓXIMO ROLLO DISPONIBLE */}
      {searching && !selectedRoll ? (
        <div className="bg-slate-900/60 rounded-3xl border border-slate-800 p-10 text-center flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-8 h-8 text-sky-400 animate-spin" />
          <p className="text-xs font-black text-slate-400 uppercase tracking-wider">
            Apartando próximo rollo disponible de la colada...
          </p>
        </div>
      ) : selectedRoll ? (
        <div className="bg-slate-800/90 rounded-3xl border-2 border-sky-500/40 shadow-2xl overflow-hidden flex flex-col transition-all">
          <div className="bg-slate-950 p-2 border-b border-slate-800 flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <span className="text-[9px] leading-none font-black tracking-widest text-sky-400 block uppercase truncate">
                {selectedRoll.is_verified
                  ? "ROLLO YA VERIFICADO — EDITAR COLADA U OBSERVACIÓN"
                  : "PRÓXIMO ROLLO DISPONIBLE APARTADO"}
              </span>
              <span className="text-base sm:text-lg leading-tight font-black tracking-wider text-white block truncate mt-0.5">
                Lote {selectedRoll.lote || "S/N"}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCancelSelection}
              disabled={confirming || savingColada}
              className="shrink-0 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white rounded-lg text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 flex items-center space-x-1 cursor-pointer"
              title="Liberar este rollo"
            >
              <X className="w-3.5 h-3.5" />
              <span>Liberar</span>
            </button>
          </div>

          <div className="p-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-900/30">
            <div className="space-y-0.5 bg-slate-900/60 p-1.5 rounded-lg border border-slate-800">
              <span className="text-[9px] tracking-tight font-bold text-slate-400 block uppercase">
                COIL
              </span>
              <span className="text-xs sm:text-sm leading-tight font-black text-white block">
                {selectedRoll.coil || "S/N"}
              </span>
            </div>

            {/* Campo Colada con opción de modificar y persistir en Supabase */}
            <div className="space-y-1 bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider block uppercase">
                  COLADA
                </span>
                {!isEditingColada && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditedColada(String(selectedRoll.colada || "").trim());
                      setIsEditingColada(true);
                    }}
                    disabled={confirming || savingColada}
                    className="text-[10px] font-black text-sky-400 hover:text-sky-300 hover:bg-slate-800 px-1.5 py-0.5 rounded flex items-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                    title="Modificar colada"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Modificar</span>
                  </button>
                )}
              </div>

              {isEditingColada ? (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={editedColada}
                    onChange={(e) => setEditedColada(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSaveColada();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setIsEditingColada(false);
                        setEditedColada(
                          String(selectedRoll.colada || "").trim(),
                        );
                      }
                    }}
                    disabled={savingColada}
                    placeholder="Nueva colada..."
                    className="w-full bg-slate-950 text-white text-sm font-mono font-bold rounded-lg border border-sky-500/60 px-2.5 py-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleSaveColada}
                      disabled={savingColada || !editedColada.trim()}
                      className="flex-1 py-1 px-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg text-[10px] font-black uppercase flex items-center justify-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 cursor-pointer disabled:opacity-50"
                    >
                      {savingColada ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      <span>Guardar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingColada(false);
                        setEditedColada(
                          String(selectedRoll.colada || "").trim(),
                        );
                      }}
                      disabled={savingColada}
                      className="py-1 px-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[10px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <span className="text-base sm:text-lg font-black text-sky-300 block break-all">
                  {selectedRoll.colada || "S/N"}
                </span>
              )}
            </div>

            <div className="space-y-0.5 bg-slate-900/60 p-1.5 rounded-lg border border-slate-800">
              <span className="text-[9px] tracking-tight font-bold text-slate-400 block uppercase">
                PESO DE ETIQUETA
              </span>
              <div className="flex items-baseline space-x-1">
                <span className="text-xs sm:text-sm leading-tight font-black text-emerald-400">
                  {selectedRoll.peso
                    ? parseFloat(selectedRoll.peso).toLocaleString()
                    : "0.00"}
                </span>
                <span className="text-[9px] font-bold text-slate-400">KG</span>
              </div>
            </div>

            <div className="space-y-0.5 bg-slate-900/60 p-1.5 rounded-lg border border-slate-800">
              <span className="text-[9px] tracking-tight font-bold text-slate-400 block uppercase">
                TIPO DE ACERO
              </span>
              <span className="text-xs sm:text-sm leading-tight font-black text-slate-200 block">
                {selectedRoll.sae || "Acero Estándar"}
              </span>
            </div>

            {selectedRoll.sku && (
              <div className="col-span-2 sm:col-span-4 bg-slate-900/40 py-1 px-2 rounded-lg border border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>
                  SKU:{" "}
                  <strong className="text-slate-200">{selectedRoll.sku}</strong>
                </span>
                <span>
                  Fila:{" "}
                  <strong className="text-slate-200">
                    #{selectedRoll.row_number || "---"}
                  </strong>
                </span>
              </div>
            )}
          </div>

          <div className="px-2.5 sm:px-5 py-2 sm:py-3.5 bg-slate-900/60 border-t border-slate-800">
            <ObservationSelector
              value={observacion}
              onChange={setObservacion}
              disabled={confirming}
            />
          </div>

          <div className="p-2.5 sm:p-5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:pb-5 bg-slate-950 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              disabled={confirming || savingColada}
              className="w-full py-4 rounded-2xl text-sm sm:text-base font-black tracking-widest bg-sky-400 hover:bg-sky-300 text-slate-950 transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 duration-150 flex items-center justify-center space-x-3 shadow-xl shadow-sky-500/20 cursor-pointer disabled:opacity-50"
            >
              {confirming ? (
                <>
                  <Loader2 className="w-5 h-5 text-slate-950 animate-spin" />
                  <span>GUARDANDO...</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-5 h-5 sm:w-6 sm:h-6 text-slate-950" />
                  <span>
                    {selectedRoll.is_verified
                      ? "Actualizar Observación"
                      : "Confirmar y Avanzar"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        /* Tarjeta de Espera Limpia */
        <div className="bg-slate-900/40 rounded-3xl border border-slate-800/80 p-8 sm:p-10 text-center flex flex-col items-center justify-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-slate-700/80 flex items-center justify-center text-sky-400">
            <Sparkles className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-black text-slate-300 uppercase tracking-wider">
            Selección Secuencial por Colada
          </h4>
          <p className="text-xs text-slate-500 max-w-md leading-relaxed">
            Selecciona una colada de la lista disponible para apartar y mostrar
            automáticamente el próximo rollo pendiente de verificar.
          </p>
        </div>
      )}
      {showConfirmModal && selectedRoll && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-5 w-full max-w-sm space-y-4 shadow-2xl">
            <h3 className="text-sm font-black text-white uppercase tracking-wider">
              Confirmar Toma de Material
            </h3>
            <p className="text-xs text-slate-300">
              ¿Confirmar <strong>Lote {selectedRoll.lote || "S/N"}</strong> · Colada{" "}
              <strong className="text-sky-300">{selectedRoll.colada || "S/N"}</strong>?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-black uppercase cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowConfirmModal(false);
                  handleVerify();
                }}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase cursor-pointer"
              >
                Aceptar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
