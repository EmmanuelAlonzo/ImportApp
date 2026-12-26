import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  ExternalLink,
  Eye,
  Folder,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { sheetSyncService } from "../services/sheetSyncService";
import { supabase } from "../services/supabase";

function formatShortTime(timeStr) {
  if (!timeStr) return "--:--";
  return String(timeStr).slice(0, 5);
}

function isShiftCurrentlyActive(horaInicio, horaFin, now = new Date()) {
  if (!horaInicio || !horaFin) return false;
  const [ih, im = 0] = String(horaInicio).split(":").map(Number);
  const [fh, fm = 0] = String(horaFin).split(":").map(Number);
  if (Number.isNaN(ih) || Number.isNaN(fh)) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  const start = ih * 60 + im;
  const end = fh * 60 + fm;
  return start <= end
    ? current >= start && current <= end
    : current >= start || current <= end;
}

export default function AdminDashboardView() {
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState([]);
  const [activeSheets, setActiveSheets] = useState([]);
  const [settings, setSettings] = useState(null);

  // Formulario Usuario
  const [userName, setUserName] = useState("");
  const [userPin, setUserPin] = useState("");
  const [userRole, setUserRole] = useState("OPERADOR");
  const [editingUser, setEditingUser] = useState(null);

  // Configuración Google Sheet Activo (Carpeta de Drive / URL)
  const [driveFolderInput, setDriveFolderInput] = useState("");
  const [savingFolder, setSavingFolder] = useState(false);
  const [updatingSheet, setUpdatingSheet] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState(null);
  const [mode1Enabled, setMode1Enabled] = useState(() => {
    try {
      return localStorage.getItem("mode1_enabled") === "true";
    } catch {
      return false;
    }
  });
  const [requireOnboardingGlobal, setRequireOnboardingGlobal] = useState(false);
  const [crossShipEnabled, setCrossShipEnabled] = useState(false);
  const [crossShipSheetId, setCrossShipSheetId] = useState("");
  const [copiedServiceEmail, setCopiedServiceEmail] = useState(false);
  const SERVICE_ACCOUNT_EMAIL = "importapp-sync@importapp-492405.iam.gserviceaccount.com";

  const handleCopyServiceEmail = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(SERVICE_ACCOUNT_EMAIL);
      } else {
        const ta = document.createElement("textarea");
        ta.value = SERVICE_ACCOUNT_EMAIL;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedServiceEmail(true);
      setTimeout(() => setCopiedServiceEmail(false), 2000);
    } catch {}
  };

  useEffect(() => {
    const fetchMode1Config = async () => {
      try {
        const { data, error } = await supabase
          .from("app_config")
          .select("value")
          .eq("key", "mode1_enabled")
          .maybeSingle();
        if (!error && data && data.value !== undefined && data.value !== null) {
          const enabled = data.value === true || data.value === "true";
          setMode1Enabled(enabled);
          try {
            localStorage.setItem("mode1_enabled", enabled ? "true" : "false");
          } catch {}
        }
        const { data: onbData } = await supabase
          .from("app_config")
          .select("value")
          .eq("key", "require_onboarding_global")
          .maybeSingle();
        if (onbData && onbData.value !== undefined && onbData.value !== null) {
          setRequireOnboardingGlobal(onbData.value === true || onbData.value === "true");
        }
        const { data: csEn } = await supabase
          .from("app_config")
          .select("value")
          .eq("key", "cross_ship_enabled")
          .maybeSingle();
        if (csEn && csEn.value !== undefined) {
          setCrossShipEnabled(csEn.value === true || csEn.value === "true");
        }
        const { data: csId } = await supabase
          .from("app_config")
          .select("value")
          .eq("key", "cross_ship_spreadsheet_id")
          .maybeSingle();
        if (csId && csId.value) {
          setCrossShipSheetId(String(csId.value));
        }
      } catch {}
    };
    fetchMode1Config();
  }, []);

  const handleToggleCrossShip = async () => {
    const nextVal = !crossShipEnabled;
    setCrossShipEnabled(nextVal);
    try {
      await supabase.from("app_config").upsert(
        {
          key: "cross_ship_enabled",
          value: nextVal ? "true" : "false",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
    } catch {}
  };

  const handleSaveCrossShipSheet = async () => {
    try {
      await supabase.from("app_config").upsert(
        {
          key: "cross_ship_spreadsheet_id",
          value: crossShipSheetId.trim(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      setSuccessMsg("ID de Sheet para Barcos Cruzados guardado.");
    } catch {}
  };

  const handleToggleOnboardingGlobal = async () => {
    const nextVal = !requireOnboardingGlobal;
    setRequireOnboardingGlobal(nextVal);
    try {
      const { error } = await supabase.from("app_config").upsert(
        {
          key: "require_onboarding_global",
          value: nextVal ? "true" : "false",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      if (error) {
        setRequireOnboardingGlobal(!nextVal);
        setErrorMsg("Error al actualizar Modo Producción: " + error.message);
      }
    } catch {
      setRequireOnboardingGlobal(!nextVal);
      setErrorMsg("Error de red al actualizar Modo Producción.");
    }
  };

  const handleToggleMode1 = async () => {
    const nextVal = !mode1Enabled;
    setMode1Enabled(nextVal);
    try {
      localStorage.setItem("mode1_enabled", nextVal ? "true" : "false");
      window.dispatchEvent(new CustomEvent("mode1-toggle", { detail: nextVal }));
    } catch {}
    try {
      const { error } = await supabase.from("app_config").upsert(
        {
          key: "mode1_enabled",
          value: nextVal ? "true" : "false",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      if (error) {
        console.error("Error al guardar mode1_enabled en app_config:", error);
        setErrorMsg("Error al actualizar Secuencial: " + error.message);
        setMode1Enabled(!nextVal);
        try {
          localStorage.setItem("mode1_enabled", !nextVal ? "true" : "false");
          window.dispatchEvent(new CustomEvent("mode1-toggle", { detail: !nextVal }));
        } catch {}
      }
    } catch (err) {
      console.error("Excepción al guardar mode1_enabled en app_config:", err);
      setErrorMsg("Error de red al actualizar Secuencial.");
      setMode1Enabled(!nextVal);
      try {
        localStorage.setItem("mode1_enabled", !nextVal ? "true" : "false");
        window.dispatchEvent(new CustomEvent("mode1-toggle", { detail: !nextVal }));
      } catch {}
    }
  };

  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Contexto de autenticación y rol
  const { user } = useAuth();
  const userRoleVal = (user?.rol || "").toLowerCase().trim();
  const isAdmin = userRoleVal === "admin" || userRoleVal === "administrador";
  const isSupervisor = userRoleVal === "supervisor";
  const canResetPin = isAdmin || isSupervisor;

  // Modal para limpieza de embarque (Zona de Peligro)
  const [showClearShipmentModal, setShowClearShipmentModal] = useState(false);
  const [confirmDeleteInput, setConfirmDeleteInput] = useState("");
  const [clearingShipment, setClearingShipment] = useState(false);

  // Subpestaña y Turnos
  const [adminTab, setAdminTab] = useState("general"); // 'general' | 'turnos'
  const [shifts, setShifts] = useState([]);
  const [shiftAssignments, setShiftAssignments] = useState([]);
  const [shiftsError, setShiftsError] = useState("");
  const [shiftName, setShiftName] = useState("");
  const [shiftStart, setShiftStart] = useState("06:00");
  const [shiftEnd, setShiftEnd] = useState("18:00");
  const [editingShift, setEditingShift] = useState(null);
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [savingShift, setSavingShift] = useState(false);
  const [invertingShiftId, setInvertingShiftId] = useState(null);

  const roles = [
    "OPERADOR",
    "ADMINISTRADOR",
    "VERIFICADOR",
    "SUPERVISOR",
    "DIGITADOR",
    "AUXILIAR",
  ];

  useEffect(() => {
    fetchInitialData();
  }, []);

  // Soporte de tecla Escape para cerrar modal o cancelar edición
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== "Escape") return;
      if (showClearShipmentModal && !clearingShipment) {
        setShowClearShipmentModal(false);
        setConfirmDeleteInput("");
        return;
      }
      if (editingUser) {
        setEditingUser(null);
        setUserName("");
        setUserPin("");
        setUserRole("OPERADOR");
      }
      if (editingShift) {
        resetShiftForm();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showClearShipmentModal, clearingShipment, editingUser, editingShift]);

  const fetchInitialData = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      await Promise.all([fetchUsers(), fetchAppSettings(), fetchShifts()]);
    } catch (err) {
      console.error("Error fetching admin data:", err.message);
      setErrorMsg("Fallo al sincronizar datos administrativos.");
    } finally {
      setLoading(false);
    }
  };

  const fetchUsers = async () => {
    const { data, error } = await supabase
      .from("usuarios_app")
      .select("id, nombre, rol, activo, requires_pin_reset")
      .order("nombre", { ascending: true });
    if (error) throw error;
    setUsers(data || []);
  };

  const fetchAppSettings = async () => {
    const { data, error } = await supabase
      .from("app_settings")
      .select("*")
      .eq("id", 1)
      .single();

    if (error) throw error;
    if (data) {
      setSettings(data);
      localStorage.setItem(
        "active_spreadsheet_id",
        data.active_spreadsheet_id || "",
      );

      const savedFolder =
        data.drive_folder_id ||
        data.active_sheet_name ||
        sheetSyncService.getDriveFolderId() ||
        "";
      setDriveFolderInput(savedFolder);
      if (savedFolder) {
        sheetSyncService.saveDriveFolderId(savedFolder);
      }

      let list = [];
      if (Array.isArray(data.active_sheets)) {
        list = data.active_sheets;
      } else {
        try {
          list = JSON.parse(data.active_sheets || "[]");
        } catch (e) {
          list = [];
        }
      }
      const normalized = list.map((s) =>
        typeof s === "string" ? { name: s, visible: true } : s,
      );
      setActiveSheets(normalized);
    }
  };

  const fetchShifts = async () => {
    setShiftsError("");
    try {
      const [
        { data: shiftData, error: shiftError },
        { data: assignmentData, error: assignmentError },
      ] = await Promise.all([
        supabase
          .from("turnos")
          .select("*")
          .order("hora_inicio", { ascending: true }),
        supabase.from("turno_usuarios").select("*"),
      ]);

      if (shiftError) throw shiftError;
      if (assignmentError) throw assignmentError;

      const list = shiftData || [];
      setShifts(list);
      setShiftAssignments(assignmentData || []);

      setSelectedShiftId((prev) => {
        if (prev && list.some((s) => String(s.id) === String(prev))) {
          return prev;
        }
        return list[0]?.id || "";
      });
    } catch (err) {
      console.warn("Aviso cargando turnos:", err.message);
      setShiftsError(
        err.message ||
          "Las tablas de turnos aún no están disponibles en Supabase.",
      );
    }
  };

  // Guardar configuración de Carpeta o Enlace de Drive en app_settings
  const handleSaveDriveFolder = async (e) => {
    if (e) e.preventDefault();
    setSavingFolder(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const folderVal = driveFolderInput.trim();
      sheetSyncService.saveDriveFolderId(folderVal);

      let saveError = null;
      try {
        const { error } = await supabase
          .from("app_settings")
          .update({
            drive_folder_id: folderVal,
            active_sheet_name: folderVal,
            updated_at: new Date().toISOString(),
          })
          .eq("id", 1);
        saveError = error;
      } catch (err) {
        saveError = err;
      }

      if (
        saveError &&
        (saveError.code === "PGRST204" ||
          saveError.message?.includes("drive_folder_id"))
      ) {
        const { error: fallbackError } = await supabase
          .from("app_settings")
          .update({
            active_sheet_name: folderVal,
            updated_at: new Date().toISOString(),
          })
          .eq("id", 1);
        if (fallbackError) throw fallbackError;
      } else if (saveError) {
        throw saveError;
      }

      setSuccessMsg(
        "Carpeta / Enlace de Drive guardado correctamente en configuración.",
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      console.error("Error guardando configuración de Drive:", err);
      setErrorMsg(`Error al guardar configuración: ${err.message}`);
    } finally {
      setSavingFolder(false);
    }
  };

  // Sincronizar importación desde Drive mediante la Edge Function import-sheet
  const handleSyncFromDrive = async () => {
    setUpdatingSheet(true);
    setErrorMsg("");
    setSuccessMsg("");
    setSyncFeedback(null);
    try {
      const folderVal =
        driveFolderInput.trim() ||
        settings?.drive_folder_id ||
        settings?.active_sheet_name ||
        sheetSyncService.getDriveFolderId();

      if (!folderVal) {
        throw new Error(
          "Ingrese el ID o enlace de la Carpeta de Drive (o URL del archivo) antes de sincronizar.",
        );
      }

      sheetSyncService.saveDriveFolderId(folderVal);

      const data = await sheetSyncService.syncImportFromDrive(folderVal);

      const msg = `Sincronizado: "${data.spreadsheet_name || "Spreadsheet"}" (${data.total || 0} bobinas/lotes importados)`;
      setSuccessMsg(msg);
      setSyncFeedback({
        type: "success",
        title: "Sincronización Exitosa",
        message: msg,
        spreadsheetId: data.spreadsheet_id,
        spreadsheetName: data.spreadsheet_name,
        total: data.total,
      });

      await fetchAppSettings();
      setTimeout(() => setSuccessMsg(""), 6000);
    } catch (err) {
      console.error("Error en sincronización desde Drive:", err);
      const msg =
        err.message || "Error desconocido al conectar con Google Drive.";
      setErrorMsg(`Alerta: ${msg}`);
      setSyncFeedback({
        type: "error",
        title: "Error de Sincronización",
        message: msg,
      });
    } finally {
      setUpdatingSheet(false);
    }
  };

  // Guardar/Actualizar Usuario
  const handleSaveUser = async (e) => {
    e.preventDefault();
    const cleanPin = userPin.trim();
    if (!userName.trim()) {
      setErrorMsg("Complete el nombre del operario.");
      return;
    }
    if (!editingUser && !cleanPin) {
      setErrorMsg("Ingrese el PIN inicial de 4 dígitos para el nuevo operario.");
      return;
    }
    if (cleanPin && (cleanPin.length !== 4 || isNaN(cleanPin))) {
      setErrorMsg("El PIN debe ser estrictamente de 4 dígitos numéricos.");
      return;
    }

    const userData = {
      nombre: userName.toUpperCase().trim(),
      rol: userRole,
      activo: true,
    };
    if (cleanPin) {
      userData.pin = cleanPin;
      userData.requires_pin_reset = false;
    }

    try {
      if (editingUser) {
        const { error } = await supabase
          .from("usuarios_app")
          .update(userData)
          .eq("id", editingUser.id);
        if (error) throw error;
        setSuccessMsg(`Operario ${userData.nombre} actualizado.`);
      } else {
        const { error } = await supabase
          .from("usuarios_app")
          .insert([userData]);
        if (error) throw error;
        setSuccessMsg(`Operario ${userData.nombre} registrado con éxito.`);
      }

      setUserName("");
      setUserPin("");
      setUserRole("OPERADOR");
      setEditingUser(null);
      fetchUsers();
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setErrorMsg(`Error al guardar operario: ${err.message}`);
      setTimeout(() => setErrorMsg(""), 5000);
    }
  };

  // Toggle Suspensión de Personal
  const handleToggleUserStatus = async (targetUser) => {
    const nuevoEstado = !targetUser.activo;
    try {
      const { error } = await supabase
        .from("usuarios_app")
        .update({ activo: nuevoEstado })
        .eq("id", targetUser.id)
        .select();

      if (error) {
        alert("Error al cambiar estado en base de datos: " + error.message);
        return;
      }

      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id ? { ...u, activo: nuevoEstado } : u,
        ),
      );
      setSuccessMsg(
        `Operario ${targetUser.nombre || targetUser.Nombre || ""} ${nuevoEstado ? "reactivado" : "suspendido"} exitosamente.`,
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      alert("Error al cambiar estado en base de datos: " + err.message);
    }
  };

  // Reseteo de PIN a '0000' y cambio obligatorio
  const handleResetPin = async (targetUser) => {
    const targetName =
      targetUser.nombre || targetUser.Nombre || "este operario";
    if (
      !window.confirm(
        `¿Seguro que deseas restablecer el PIN de "${targetName}"?\nEl operario estará obligado a definir un nuevo PIN en su próximo inicio de sesión.`,
      )
    ) {
      return;
    }

    try {
      let resetError = null;
      try {
        const { error } = await supabase
          .from("usuarios_app")
          .update({
            pin: "0000",
            requires_pin_reset: true,
          })
          .eq("id", targetUser.id);
        resetError = error;
      } catch (err) {
        resetError = err;
      }

      if (
        resetError &&
        (resetError.code === "PGRST204" ||
          resetError.message?.includes("requires_pin_reset"))
      ) {
        const { error: fallbackErr } = await supabase
          .from("usuarios_app")
          .update({ pin: "0000" })
          .eq("id", targetUser.id);
        if (fallbackErr) throw fallbackErr;
      } else if (resetError) {
        throw resetError;
      }

      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? { ...u, requires_pin_reset: true }
            : u,
        ),
      );
      setSuccessMsg(
        `PIN de "${targetName}" restablecido (cambio obligatorio en próximo inicio).`,
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setErrorMsg(`No se pudo resetear el PIN: ${err.message}`);
      setTimeout(() => setErrorMsg(""), 5000);
    }
  };

  // Limpiar Datos de Embarque (Solo Administrador)
  const handleClearShipmentData = async () => {
    if (confirmDeleteInput.trim().toUpperCase() !== "BORRAR") return;
    setClearingShipment(true);
    setErrorMsg("");
    try {
      const { error: delError } = await supabase
        .from("registros_importacion")
        .delete()
        .not("id", "is", null);

      if (delError) throw delError;

      setShowClearShipmentModal(false);
      setConfirmDeleteInput("");
      setSuccessMsg(
        "Datos del embarque eliminados exitosamente. El sistema está listo para un nuevo embarque.",
      );
      setTimeout(() => setSuccessMsg(""), 6000);
    } catch (err) {
      setErrorMsg(`Fallo al vaciar embarque: ${err.message}`);
    } finally {
      setClearingShipment(false);
    }
  };

  // Eliminar Personal
  const handleDeleteUser = async (userId) => {
    if (!window.confirm("¿Seguro que deseas eliminar a este usuario?")) return;

    try {
      const { error } = await supabase
        .from("usuarios_app")
        .delete()
        .eq("id", userId)
        .select();

      if (error) {
        alert("No se pudo eliminar el usuario: " + error.message);
        return;
      }

      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setShiftAssignments((prev) =>
        prev.filter((a) => String(a.usuario_id) !== String(userId)),
      );
      setSuccessMsg("Usuario eliminado exitosamente.");
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      alert("No se pudo eliminar el usuario: " + (err?.message || err));
    }
  };

  // Toggle Visibilidad del Diámetro
  const handleToggleDiameterVisibility = async (index, currentVal) => {
    try {
      const updatedSheets = [...activeSheets];
      updatedSheets[index] = {
        ...updatedSheets[index],
        visible: !currentVal,
      };

      const { error } = await supabase
        .from("app_settings")
        .update({ active_sheets: updatedSheets })
        .eq("id", 1);

      if (error) throw error;

      setActiveSheets(updatedSheets);
      setSuccessMsg("Visibilidad de diámetros actualizada en planta.");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      setErrorMsg(`Fallo al cambiar visibilidad de diámetro: ${err.message}`);
    }
  };

  // --- Gestión de Turnos y Horarios ---
  const resetShiftForm = () => {
    setEditingShift(null);
    setShiftName("");
    setShiftStart("06:00");
    setShiftEnd("18:00");
  };

  // Invertir hora_inicio <-> hora_fin en el formulario
  const handleInvertFormHours = () => {
    setShiftStart(shiftEnd);
    setShiftEnd(shiftStart);
  };

  const [mode18hActive, setMode18hActive] = useState(false);
  const [mode18hModalOpen, setMode18hModalOpen] = useState(false);
  const [mode18hStartShiftId, setMode18hStartShiftId] = useState('');
  const [mode18hBackup, setMode18hBackup] = useState([]);

  const handleToggleMode18h = async () => {
    if (mode18hActive) {
      try {
        for (const b of mode18hBackup) {
          await supabase
            .from('turnos')
            .update({ hora_inicio: b.hora_inicio, hora_fin: b.hora_fin })
            .eq('id', b.id);
        }
        setMode18hActive(false);
        setMode18hBackup([]);
        if (typeof fetchShifts === 'function') await fetchShifts();
      } catch (err) {
        console.error('Error restaurando turnos base:', err);
      }
      return;
    }

    const nightShift =
      shifts.find((s) => String(s.nombre || '').toLowerCase().includes('noct')) ||
      shifts.find((s) => String(s.hora_inicio || '') >= '18:00') ||
      shifts[0];
    setMode18hStartShiftId(nightShift ? String(nightShift.id) : '');
    setMode18hModalOpen(true);
  };

  const handleConfirmMode18h = async () => {
    const startShift = shifts.find((s) => String(s.id) === String(mode18hStartShiftId));
    if (!startShift) {
      setMode18hModalOpen(false);
      return;
    }
    const oppositeShift = shifts.find((s) => String(s.id) !== String(startShift.id)) || null;
    const backup = [startShift, oppositeShift]
      .filter(Boolean)
      .map((s) => ({ id: s.id, hora_inicio: s.hora_inicio, hora_fin: s.hora_fin }));

    const [hh, mm] = String(startShift.hora_inicio || '18:00').split(':').map(Number);
    const newEnd = `${String((hh + 18) % 24).padStart(2, '0')}:${String(mm || 0).padStart(2, '0')}`;

    try {
      await supabase
        .from('turnos')
        .update({ hora_fin: newEnd })
        .eq('id', startShift.id);

      setMode18hBackup(backup);
      setMode18hActive(true);
      setMode18hModalOpen(false);
      if (typeof fetchShifts === 'function') await fetchShifts();
    } catch (err) {
      console.error('Error activando Modo 18h:', err);
    }
  };

  // Invertir hora_inicio <-> hora_fin de un turno ya creado en Supabase
  const handleInvertShiftHours = async (shift) => {
    const newStart = formatShortTime(shift.hora_fin);
    const newEnd = formatShortTime(shift.hora_inicio);
    setInvertingShiftId(shift.id);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const nowIso = new Date().toISOString();
      const { data: updated, error } = await supabase
        .from("turnos")
        .update({
          hora_inicio: newStart,
          hora_fin: newEnd,
          updated_at: nowIso,
        })
        .eq("id", shift.id)
        .select()
        .single();

      if (error) throw error;

      setShifts((prev) =>
        prev.map((s) =>
          s.id === shift.id
            ? updated || { ...s, hora_inicio: newStart, hora_fin: newEnd }
            : s,
        ),
      );
      if (editingShift?.id === shift.id) {
        setShiftStart(newStart);
        setShiftEnd(newEnd);
      }
      setSuccessMsg(
        `Horario de "${shift.nombre}" invertido: ${newStart} - ${newEnd}.`,
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setErrorMsg(`No se pudo invertir el horario: ${err.message}`);
    } finally {
      setInvertingShiftId(null);
    }
  };

  // Guardar/Actualizar Turno
  const handleSaveShift = async (e) => {
    e.preventDefault();
    const nombre = shiftName.trim();
    if (!nombre || !shiftStart || !shiftEnd) {
      setErrorMsg("Complete nombre, hora de inicio y hora de fin del turno.");
      return;
    }

    setSavingShift(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const payload = {
        nombre,
        hora_inicio: shiftStart,
        hora_fin: shiftEnd,
        updated_at: new Date().toISOString(),
      };
      if (editingShift) {
        const { error } = await supabase
          .from("turnos")
          .update(payload)
          .eq("id", editingShift.id);
        if (error) throw error;
        setSuccessMsg(`Turno "${nombre}" actualizado.`);
      } else {
        const { data, error } = await supabase
          .from("turnos")
          .insert([{ ...payload, activo: true }])
          .select()
          .single();
        if (error) throw error;
        if (data?.id) setSelectedShiftId(data.id);
        setSuccessMsg(`Turno "${nombre}" creado.`);
      }
      resetShiftForm();
      await fetchShifts();
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      setErrorMsg(`No se pudo guardar el turno: ${err.message}`);
    } finally {
      setSavingShift(false);
    }
  };

  // Eliminar Turno
  const handleDeleteShift = async (shiftId) => {
    if (!window.confirm("¿Seguro que deseas eliminar este turno?")) return;

    try {
      const { error } = await supabase
        .from("turnos")
        .delete()
        .eq("id", shiftId)
        .select();

      if (error) {
        alert("No se pudo eliminar el turno: " + error.message);
        return;
      }

      setShifts((prev) => prev.filter((s) => s.id !== shiftId));
      setShiftAssignments((prev) => prev.filter((a) => a.turno_id !== shiftId));
      if (selectedShiftId === shiftId) setSelectedShiftId("");
      setSuccessMsg("Turno eliminado exitosamente.");
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      alert("No se pudo eliminar el turno: " + (err?.message || err));
    }
  };

  // Toggle estado de Turno (Activo/Inactivo)
  const handleToggleShiftStatus = async (shift) => {
    const nuevoEstado = !shift.activo;
    try {
      const { error } = await supabase
        .from("turnos")
        .update({ activo: nuevoEstado, updated_at: new Date().toISOString() })
        .eq("id", shift.id)
        .select();

      if (error) {
        alert("Error al cambiar estado en base de datos: " + error.message);
        return;
      }

      setShifts((prev) =>
        prev.map((s) =>
          s.id === shift.id ? { ...s, activo: nuevoEstado } : s,
        ),
      );
      setSuccessMsg(
        `Turno "${shift.nombre}" ${nuevoEstado ? "activado" : "desactivado"} exitosamente.`,
      );
      setTimeout(() => setSuccessMsg(""), 4000);
    } catch (err) {
      alert("Error al cambiar estado en base de datos: " + err.message);
    }
  };

  const handleToggleShiftUser = async (shiftId, targetUser) => {
    const existing = shiftAssignments.find(
      (assignment) =>
        assignment.turno_id === shiftId &&
        String(assignment.usuario_id) === String(targetUser.id),
    );
    try {
      if (existing) {
        const { error } = await supabase
          .from("turno_usuarios")
          .delete()
          .eq("turno_id", shiftId)
          .eq("usuario_id", targetUser.id);
        if (error) throw error;
        setShiftAssignments((prev) =>
          prev.filter((item) => item.id !== existing.id),
        );
      } else {
        const { data, error } = await supabase
          .from("turno_usuarios")
          .insert([{ turno_id: shiftId, usuario_id: targetUser.id }])
          .select()
          .single();
        if (error) throw error;
        setShiftAssignments((prev) => [...prev, data]);
      }
    } catch (err) {
      setErrorMsg(`No se pudo actualizar la asignación: ${err.message}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Mensajes de estado */}
      {errorMsg && (
        <div className="bg-red-950/40 border border-red-500/50 p-3.5 rounded-2xl text-red-400 text-xs font-bold shadow-lg flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg("")}
            className="text-red-400 hover:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 rounded px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}
      {successMsg && (
        <div className="bg-emerald-950/40 border border-emerald-500/50 p-3.5 rounded-2xl text-emerald-400 text-xs font-bold shadow-lg flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg("")}
            className="text-emerald-400 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Subpestañas únicas de administración */}
      <nav
        className="flex flex-wrap items-center gap-2 bg-slate-950 p-1.5 rounded-2xl border border-slate-800"
        aria-label="Secciones de administración"
      >
        <button
          type="button"
          onClick={() => setAdminTab("general")}
          className={`px-4 py-2 rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer flex items-center gap-1.5 ${
            adminTab === "general"
              ? "bg-slate-800 text-sky-400 border border-slate-700 shadow-sm"
              : "text-slate-400 hover:text-white hover:bg-slate-900"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>PERSONAL Y CONFIGURACIÓN</span>
        </button>
        <button
          type="button"
          onClick={() => setAdminTab("turnos")}
          className={`px-4 py-2 rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer flex items-center gap-1.5 ${
            adminTab === "turnos"
              ? "bg-slate-800 text-emerald-400 border border-slate-700 shadow-sm"
              : "text-slate-400 hover:text-white hover:bg-slate-900"
          }`}
        >
          <CalendarClock className="w-3.5 h-3.5" />
          <span>TURNOS Y HORARIOS ({shifts.length})</span>
        </button>
      </nav>

      {loading ? (
        <div className="p-10 text-center text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3 text-sky-400" />
          <span className="text-xs font-mono tracking-widest uppercase">
            Cargando Panel de Control...
          </span>
        </div>
      ) : adminTab === "general" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Col 1 & 2: Alta/Edición y Catálogo de Personal */}
            <div className="lg:col-span-2 space-y-4">
              {/* Formulario Operario */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl">
                <div className="border-b border-slate-700 pb-2.5 mb-3 flex justify-between items-center">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <Users className="w-4 h-4 mr-2 text-sky-400" />
                    {editingUser ? "Modificar Operario" : "Alta de Nuevo Operario"}
                  </h3>
                  {editingUser && (
                    <span className="text-[10px] bg-yellow-950/60 border border-yellow-500/40 text-yellow-400 px-2 py-0.5 rounded font-bold">
                      MODO EDICIÓN
                    </span>
                  )}
                </div>

                <form
                  onSubmit={handleSaveUser}
                  className="grid grid-cols-1 md:grid-cols-3 gap-3"
                >
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      NOMBRE COMPLETO
                    </label>
                    <input
                      type="text"
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      placeholder="Ej. JUAN PÉREZ"
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-bold focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 uppercase transition"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      {editingUser ? "NUEVO PIN (OPCIONAL)" : "PIN ACCESO (4 DÍGITOS)"}
                    </label>
                    <input
                      type="password"
                      maxLength={4}
                      value={userPin}
                      onChange={(e) =>
                        setUserPin(e.target.value.replace(/\D/g, ""))
                      }
                      placeholder={editingUser ? "Dejar vacío para mantener" : "••••"}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-mono font-bold tracking-widest text-center placeholder:tracking-normal placeholder:text-xs placeholder:font-sans focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 transition"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      ROL / PRIVILEGIO
                    </label>
                    <select
                      value={userRole}
                      onChange={(e) => setUserRole(e.target.value)}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-bold focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 appearance-none cursor-pointer transition"
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-3 flex justify-end gap-2 pt-1">
                    {editingUser && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUser(null);
                          setUserName("");
                          setUserPin("");
                          setUserRole("OPERADOR");
                        }}
                        className="px-4 py-2 border border-slate-600 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                      >
                        CANCELAR
                      </button>
                    )}
                    <button
                      type="submit"
                      className="px-5 py-2 bg-sky-500 hover:bg-sky-400 text-slate-900 rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 shadow-lg shadow-sky-500/10 cursor-pointer"
                    >
                      {editingUser ? "GUARDAR CAMBIOS" : "REGISTRAR OPERARIO"}
                    </button>
                  </div>
                </form>
              </div>

              {/* Lista de Personal */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 overflow-hidden shadow-xl">
                <div className="px-4 py-3 bg-slate-950/40 border-b border-slate-700 flex items-center justify-between">
                  <span className="text-[10px] font-black text-slate-400 tracking-widest uppercase">
                    CATÁLOGO DE PERSONAL ({users.length})
                  </span>
                </div>
                <div className="divide-y divide-slate-700/50 max-h-80 overflow-y-auto">
                  {users.map((item) => {
                    const role = (item.rol || "").toUpperCase();
                    const isSuspended =
                      role === "SUSPENDIDO" || item.activo === false;

                    return (
                      <div
                        key={item.id}
                        className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-900/30 transition ${
                          isSuspended
                            ? "bg-red-950/15 border-l-4 border-red-600"
                            : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span
                              className={`font-bold text-sm truncate ${isSuspended ? "text-slate-400 line-through" : "text-white"}`}
                            >
                              {item.nombre || item.Nombre}
                            </span>
                            {isSuspended && (
                              <span className="text-[8px] bg-red-950 border border-red-500/40 text-red-400 px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                BAJA
                              </span>
                            )}
                            {item.requires_pin_reset && (
                              <span className="text-[8px] bg-amber-950 border border-amber-500/40 text-amber-300 px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                PIN RESET PENDIENTE
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                            {isSuspended ? "Rango Suspendido" : role}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUser(item);
                              setUserName(item.nombre || item.Nombre || "");
                              setUserPin("");
                              setUserRole(
                                role === "SUSPENDIDO" ? "OPERADOR" : role,
                              );
                            }}
                            className="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-200 text-[10px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                          >
                            EDITAR
                          </button>

                          {canResetPin && (
                            <button
                              type="button"
                              onClick={() => handleResetPin(item)}
                              className="px-2.5 py-1.5 bg-amber-950/40 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 rounded-lg text-[10px] font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer flex items-center space-x-1"
                              title="Restablecer PIN (cambio obligatorio)"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>PIN</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(item)}
                            className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                              isSuspended
                                ? "bg-emerald-600/25 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-600/40"
                                : "bg-red-600/25 border border-red-500/50 text-red-400 hover:bg-red-600/40"
                            }`}
                          >
                            {isSuspended ? "ACTIVAR" : "SUSPENDER"}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteUser(item.id)}
                            className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-900 rounded-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 cursor-pointer"
                            title="Eliminar operario"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Col 3: Google Sheet Activo y Control de Diámetros */}
            <div className="space-y-4">
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl space-y-3">
                <div className="border-b border-slate-700 pb-2.5 flex justify-between items-center">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <Database className="w-4 h-4 mr-2 text-sky-400" />
                    Google Sheet Activo
                  </h3>
                  {settings?.active_spreadsheet_id && (
                    <span className="text-[9px] font-mono bg-emerald-950/60 border border-emerald-500/40 text-emerald-400 px-2 py-0.5 rounded font-bold">
                      VINCULADO
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider flex items-center justify-between">
                    <span className="flex items-center">
                      <Folder className="w-3.5 h-3.5 mr-1.5 text-sky-400" />
                      Carpeta / URL de Drive
                    </span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={driveFolderInput}
                      onChange={(e) => setDriveFolderInput(e.target.value)}
                      placeholder="ID de carpeta o URL..."
                      className="flex-1 min-w-0 bg-slate-950 text-white text-xs rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 font-mono focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 placeholder-slate-600 transition"
                    />
                    <button
                      type="button"
                      onClick={handleSaveDriveFolder}
                      disabled={savingFolder}
                      className="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-xl text-xs font-bold tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 flex items-center space-x-1.5 shrink-0 cursor-pointer"
                      title="Guardar ID en base de datos"
                    >
                      {savingFolder ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden sm:inline">GUARDAR</span>
                    </button>
                  </div>
                  <div className="pt-2 border-t border-slate-700/70 space-y-1.5">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">
                      Cuenta de servicio (compartir en Google Sheets)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={SERVICE_ACCOUNT_EMAIL}
                        onClick={(e) => e.target.select()}
                        className="flex-1 min-w-0 bg-slate-950 text-slate-300 text-xs rounded-xl border border-slate-800 p-2.5 font-mono focus:outline-none select-all"
                      />
                      <button
                        type="button"
                        onClick={handleCopyServiceEmail}
                        className={`px-3 py-2 rounded-xl text-xs font-bold tracking-wider transition flex items-center space-x-1.5 shrink-0 cursor-pointer border ${
                          copiedServiceEmail
                            ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                            : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                        }`}
                        title="Copiar correo de cuenta de servicio"
                      >
                        {copiedServiceEmail ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Copiar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-700/70 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-black text-slate-200 block">
                      Secuencial
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      {mode1Enabled
                        ? "Visible para operarios en el panel de verificación"
                        : "Oculto (desactivado por defecto)"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleMode1}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black tracking-wider transition cursor-pointer border ${
                      mode1Enabled
                        ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                        : "bg-slate-800 border-slate-600 text-slate-400 hover:text-white"
                    }`}
                  >
                    {mode1Enabled ? "ACTIVADO" : "DESACTIVADO"}
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-700/70 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-black text-slate-200 block">
                      Modo Producción: Exigir Correo y Cambio de PIN
                    </span>
                    <span className="text-[10px] text-slate-400 block">
                      {requireOnboardingGlobal
                        ? "Activo: usuarios sin correo o con PIN reseteado deben configurarlos"
                        : "Desactivado: acceso directo para pruebas"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleOnboardingGlobal}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black tracking-wider transition cursor-pointer border shrink-0 ${
                      requireOnboardingGlobal
                        ? "bg-amber-500/20 border-amber-400 text-amber-300"
                        : "bg-slate-800 border-slate-600 text-slate-400 hover:text-white"
                    }`}
                  >
                    {requireOnboardingGlobal ? "ACTIVADO" : "DESACTIVADO"}
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-700/70 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-xs font-black text-slate-200 block">
                        Barcos Cruzados
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Habilita tabla dedicada y destino de Google Sheets
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleCrossShip}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black tracking-wider transition cursor-pointer border shrink-0 ${
                        crossShipEnabled
                          ? "bg-sky-500/20 border-sky-400 text-sky-300"
                          : "bg-slate-800 border-slate-600 text-slate-400 hover:text-white"
                      }`}
                    >
                      {crossShipEnabled ? "ACTIVADO" : "DESACTIVADO"}
                    </button>
                  </div>
                  {crossShipEnabled && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={crossShipSheetId}
                        onChange={(e) => setCrossShipSheetId(e.target.value)}
                        placeholder="ID de Google Sheet cruzado..."
                        className="flex-1 min-w-0 bg-slate-950 text-white text-xs rounded-xl border border-slate-700 p-2 font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleSaveCrossShipSheet}
                        className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-xl text-xs font-black cursor-pointer shrink-0"
                      >
                        Guardar
                      </button>
                    </div>
                  )}
                </div>

                {settings?.active_spreadsheet_id && (
                  <div className="bg-slate-950/70 border border-slate-700/70 rounded-xl p-2.5 text-[10px] font-mono text-slate-300 break-all flex items-center justify-between gap-2">
                    <span className="truncate">
                      ID: {settings.active_spreadsheet_id}
                    </span>
                    <a
                      href={`https://docs.google.com/spreadsheets/d/${settings.active_spreadsheet_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-400 hover:text-sky-300 shrink-0 flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded p-0.5"
                      title="Abrir Google Sheet"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}

                {syncFeedback && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      syncFeedback.type === "success"
                        ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
                        : "bg-red-950/40 border-red-500/40 text-red-300"
                    }`}
                  >
                    <div className="font-bold flex items-center space-x-1.5">
                      {syncFeedback.type === "success" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                      )}
                      <span>{syncFeedback.title}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed">
                      {syncFeedback.message}
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSyncFromDrive}
                  disabled={updatingSheet}
                  className="w-full py-3 bg-sky-500 hover:bg-sky-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 rounded-xl text-xs font-black tracking-widest transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 flex items-center justify-center space-x-2 shadow-lg shadow-sky-500/10 cursor-pointer disabled:cursor-not-allowed"
                >
                  {updatingSheet ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>SINCRONIZANDO...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      <span>SINCRONIZAR DESDE DRIVE</span>
                    </>
                  )}
                </button>
              </div>

              {/* Control de Diámetros */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl space-y-3">
                <div className="border-b border-slate-700 pb-2.5 flex justify-between items-center">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <Eye className="w-4 h-4 mr-2 text-sky-400" />
                    Control de Diámetros
                  </h3>
                </div>

                <div className="divide-y divide-slate-700/50 max-h-60 overflow-y-auto pr-1">
                  {activeSheets.map((sheet, index) => {
                    const isVisible = sheet.visible !== false;
                    return (
                      <div
                        key={index}
                        className="py-2.5 flex justify-between items-center gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-slate-200 block text-xs truncate">
                            {sheet.name} MM
                          </span>
                          <span className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">
                            HOJA DE PRODUCCIÓN
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleToggleDiameterVisibility(index, isVisible)
                          }
                          className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0 ${
                            isVisible
                              ? "bg-sky-500 justify-end"
                              : "bg-slate-950 justify-start border border-slate-700"
                          }`}
                          aria-label={`Alternar visibilidad ${sheet.name}`}
                        >
                          <div className="bg-white w-4 h-4 rounded-full shadow-md" />
                        </button>
                      </div>
                    );
                  })}
                  {activeSheets.length === 0 && (
                    <div className="py-4 text-center text-xs text-slate-500 uppercase tracking-widest font-black">
                      Sin diámetros cargados
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Zona de Peligro: Gestión y Limpieza de Embarque (Solo Administrador) */}
          {isAdmin && (
            <div className="bg-red-950/20 border border-red-900/60 rounded-2xl p-4 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center space-x-2 text-red-400">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <h3 className="text-xs font-black tracking-widest uppercase">
                    Zona de Peligro — Limpiar Datos de Embarque
                  </h3>
                </div>
                <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
                  Elimina permanentemente los registros de{" "}
                  <code className="text-red-300">registros_importacion</code>{" "}
                  antes de cargar un nuevo embarque.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteInput("");
                  setShowClearShipmentModal(true);
                }}
                className="px-4 py-2.5 bg-red-600/20 hover:bg-red-600 border border-red-500/60 hover:border-red-500 text-red-400 hover:text-white rounded-xl text-xs font-black tracking-wider transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 flex items-center justify-center space-x-2 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>LIMPIAR EMBARQUE</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Pestaña TURNOS Y HORARIOS */
        <div className="space-y-4">
          {shiftsError && (
            <div className="bg-amber-950/50 border border-amber-500/50 p-3.5 rounded-2xl text-amber-200 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {shiftsError} (Ejecuta{" "}
                <code>20260908_turnos_y_asignaciones.sql</code> en Supabase).
              </span>
            </div>
          )}

          {/* Grid compacto: Izquierda Formulario + Turnos | Derecha Asignación + Cobertura Activa */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Columna Izquierda: Crear/Editar Turno + Lista de Turnos */}
            <div className="space-y-4">
              {/* Formulario de Turno con botón Invertir Horario */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl">
                <div className="border-b border-slate-700 pb-2.5 mb-3 flex justify-between items-center gap-2">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <Clock className="w-4 h-4 mr-2 text-emerald-400" />
                    {editingShift ? "Modificar Turno" : "Nuevo Turno"}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleInvertFormHours}
                      className="px-2.5 py-1 bg-slate-900 hover:bg-slate-700 border border-slate-600 text-sky-300 rounded-lg text-[10px] font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 flex items-center gap-1 cursor-pointer"
                      title="Intercambiar hora de inicio y fin (ej. 06:00 ↔ 18:00)"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                      <span>Invertir horario</span>
                    </button>
                    {editingShift && (
                      <span className="text-[10px] bg-yellow-950/60 border border-yellow-500/40 text-yellow-400 px-2 py-0.5 rounded font-bold">
                        EDICIÓN
                      </span>
                    )}
                  </div>
                </div>

                <form
                  onSubmit={handleSaveShift}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3"
                >
                  <div className="sm:col-span-3 md:col-span-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      NOMBRE DEL TURNO
                    </label>
                    <input
                      type="text"
                      value={shiftName}
                      onChange={(e) => setShiftName(e.target.value)}
                      placeholder="Ej. TURNO DÍA"
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-bold focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 uppercase transition"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      HORA INICIO
                    </label>
                    <input
                      type="time"
                      value={shiftStart}
                      onChange={(e) => setShiftStart(e.target.value)}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-mono focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 transition"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                      HORA FIN
                    </label>
                    <input
                      type="time"
                      value={shiftEnd}
                      onChange={(e) => setShiftEnd(e.target.value)}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2.5 text-sm font-mono focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 transition"
                    />
                  </div>

                  <div className="sm:col-span-3 flex justify-end gap-2 pt-1">
                    {editingShift && (
                      <button
                        type="button"
                        onClick={resetShiftForm}
                        className="px-4 py-2 border border-slate-600 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                      >
                        CANCELAR
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={savingShift}
                      className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 shadow-lg shadow-emerald-500/10 cursor-pointer disabled:opacity-50"
                    >
                      {savingShift
                        ? "GUARDANDO..."
                        : editingShift
                          ? "GUARDAR CAMBIOS"
                          : "CREAR TURNO"}
                    </button>
                  </div>
                </form>
              </div>

              {/* Lista de Turnos Registrados */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 overflow-hidden shadow-xl">
                <div className="px-4 py-3 bg-slate-950/40 border-b border-slate-700 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black text-slate-400 tracking-widest uppercase">
                    TURNOS REGISTRADOS ({shifts.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleMode18h}
                    disabled={shifts.length === 0}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black tracking-wider uppercase border transition cursor-pointer disabled:opacity-40 flex items-center gap-1 ${
                      mode18hActive
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-900 hover:bg-slate-700 text-amber-300 border-slate-600'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    <span>{mode18hActive ? 'Modo 18h: ON' : 'Modo 18h'}</span>
                  </button>
                </div>
                {mode18hModalOpen && (
                  <div className="p-4 bg-slate-900/90 border-b border-amber-500/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-amber-300 uppercase tracking-wider">
                        Configurar rotación Modo 18h
                      </span>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        ¿Con qué turno comienzan las 18h?
                      </label>
                      <select
                        value={mode18hStartShiftId}
                        onChange={(e) => setMode18hStartShiftId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                      >
                        {shifts.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nombre} ({s.hora_inicio} - {s.hora_fin})
                          </option>
                        ))}
                      </select>
                    </div>
                    {(() => {
                      const relief = shifts.find((s) => String(s.id) !== String(mode18hStartShiftId));
                      return relief ? (
                        <p className="text-[11px] text-slate-300">
                          Relevo (turno opuesto): <span className="font-bold text-white">{relief.nombre}</span> ({relief.hora_inicio} - {relief.hora_fin})
                        </p>
                      ) : null;
                    })()}
                    <p className="text-[11px] text-amber-200/90 bg-amber-950/50 border border-amber-500/30 rounded-xl p-2.5">
                      Regla: sábado nocturno → domingo 12:00 cruce a nocturno → cierre lunes 06:00.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setMode18hModalOpen(false)}
                        className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold uppercase cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmMode18h}
                        className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black uppercase cursor-pointer"
                      >
                        Activar 18h
                      </button>
                    </div>
                  </div>
                )}
                <div className="divide-y divide-slate-700/50 max-h-80 overflow-y-auto">
                  {shifts.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500 font-bold uppercase">
                      No hay turnos registrados todavía.
                    </p>
                  ) : (
                    shifts.map((shift) => {
                      const isActive = shift.activo !== false;
                      const isActiveNow =
                        isActive &&
                        isShiftCurrentlyActive(
                          shift.hora_inicio,
                          shift.hora_fin,
                        );
                      const assignedCount = shiftAssignments.filter(
                        (a) => a.turno_id === shift.id,
                      ).length;
                      const isInverting = invertingShiftId === shift.id;

                      return (
                        <div
                          key={shift.id}
                          className={`p-3.5 flex flex-col gap-2.5 hover:bg-slate-900/30 transition ${
                            !isActive
                              ? "bg-red-950/15 border-l-4 border-red-600"
                              : isActiveNow
                                ? "bg-emerald-950/15 border-l-4 border-emerald-500"
                                : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`font-bold text-sm ${!isActive ? "text-slate-400 line-through" : "text-white"}`}
                                >
                                  {shift.nombre}
                                </span>
                                {isActiveNow && (
                                  <span className="text-[9px] bg-emerald-950 border border-emerald-500/40 text-emerald-300 px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                    ACTIVO AHORA
                                  </span>
                                )}
                                {!isActive && (
                                  <span className="text-[9px] bg-red-950 border border-red-500/40 text-red-400 px-1.5 py-0.5 rounded font-black tracking-wider uppercase">
                                    INACTIVO
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-400 font-mono font-bold">
                                {formatShortTime(shift.hora_inicio)} →{" "}
                                {formatShortTime(shift.hora_fin)} •{" "}
                                {assignedCount} asignados
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleInvertShiftHours(shift)}
                                disabled={isInverting}
                                className="px-2.5 py-1.5 bg-sky-950/50 hover:bg-sky-900/60 border border-sky-500/40 text-sky-300 rounded-lg text-[10px] font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer flex items-center gap-1 disabled:opacity-50"
                                title="Invertir hora de inicio y fin"
                              >
                                {isInverting ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <ArrowLeftRight className="w-3 h-3" />
                                )}
                                <span>Invertir horario</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setEditingShift(shift);
                                  setShiftName(shift.nombre);
                                  setShiftStart(
                                    formatShortTime(shift.hora_inicio),
                                  );
                                  setShiftEnd(formatShortTime(shift.hora_fin));
                                }}
                                className="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-200 text-[10px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                              >
                                EDITAR
                              </button>

                              <button
                                type="button"
                                onClick={() => handleToggleShiftStatus(shift)}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                                  isActive
                                    ? "bg-red-600/20 border border-red-500/40 text-red-300 hover:bg-red-600/35"
                                    : "bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/35"
                                }`}
                              >
                                {isActive ? "DESACTIVAR" : "ACTIVAR"}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteShift(shift.id)}
                                className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-900 rounded-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 cursor-pointer"
                                title="Eliminar turno"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Columna Derecha: Asignación de Usuarios y Horarios Activos */}
            <div className="space-y-4">
              {/* Asignar usuarios al turno seleccionado */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl space-y-3">
                <div className="border-b border-slate-700 pb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <UserPlus className="w-4 h-4 mr-2 text-emerald-400" />
                    Asignar Usuarios a Turno
                  </h3>
                  <select
                    value={selectedShiftId || ""}
                    onChange={(e) => setSelectedShiftId(e.target.value)}
                    className="bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 px-3 py-1.5 text-xs font-bold focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
                  >
                    <option value="">Selecciona un turno</option>
                    {shifts.map((shift) => (
                      <option key={shift.id} value={shift.id}>
                        {shift.nombre} ({formatShortTime(shift.hora_inicio)} -{" "}
                        {formatShortTime(shift.hora_fin)})
                      </option>
                    ))}
                  </select>
                </div>

                {!selectedShiftId ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    Selecciona un turno para asignar o quitar usuarios.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-700/50 max-h-72 overflow-y-auto pr-1">
                    {users.map((item) => {
                      const assigned = shiftAssignments.some(
                        (assignment) =>
                          assignment.turno_id === selectedShiftId &&
                          String(assignment.usuario_id) === String(item.id),
                      );
                      const assignedShift = shifts.find(
                        (shift) => shift.id === selectedShiftId,
                      );
                      const usuarioActivoAhora =
                        assigned &&
                        assignedShift?.activo !== false &&
                        isShiftCurrentlyActive(
                          assignedShift?.hora_inicio,
                          assignedShift?.hora_fin,
                        );
                      return (
                        <div
                          key={item.id}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs sm:text-sm font-bold text-white truncate">
                                {item.nombre || item.Nombre}
                              </span>
                              {usuarioActivoAhora && (
                                <span className="text-[8px] font-black px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300 uppercase">
                                  En turno ahora
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-400 uppercase">
                              {item.rol || "OPERADOR"} •{" "}
                              {item.activo === false ? "Suspendido" : "Activo"}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleShiftUser(selectedShiftId, item)
                            }
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer shrink-0 ${
                              assigned
                                ? "bg-red-600/20 border border-red-500/40 text-red-300 hover:bg-red-600/35"
                                : "bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/35"
                            }`}
                          >
                            {assigned ? "QUITAR" : "ASIGNAR"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Resumen visual de Horarios Activos y Personal en Turno */}
              <div className="bg-slate-800 rounded-2xl border border-slate-700 p-4 shadow-xl space-y-3">
                <div className="border-b border-slate-700 pb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-300 tracking-widest uppercase flex items-center">
                    <CalendarClock className="w-4 h-4 mr-2 text-sky-400" />
                    Horarios Activos y Cobertura
                  </h3>
                  <span className="text-[10px] font-mono text-slate-400">
                    Hora actual:{" "}
                    {new Date().toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>

                {shifts.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    Crea al menos un turno para visualizar su cobertura horaria.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {shifts.map((shift) => {
                      const isActive = shift.activo !== false;
                      const isNow =
                        isActive &&
                        isShiftCurrentlyActive(
                          shift.hora_inicio,
                          shift.hora_fin,
                        );
                      const assignedUsers = shiftAssignments
                        .filter((a) => a.turno_id === shift.id)
                        .map((a) =>
                          users.find(
                            (u) => String(u.id) === String(a.usuario_id),
                          ),
                        )
                        .filter(Boolean);

                      return (
                        <div
                          key={shift.id}
                          className={`p-3 rounded-xl border text-xs space-y-2 ${
                            isNow
                              ? "bg-emerald-950/30 border-emerald-500/40"
                              : "bg-slate-950/50 border-slate-800"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-black text-white">
                              {shift.nombre}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sky-300 font-bold">
                                {formatShortTime(shift.hora_inicio)} -{" "}
                                {formatShortTime(shift.hora_fin)}
                              </span>
                              <span
                                className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                                  isNow
                                    ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                                    : isActive
                                      ? "bg-slate-800 border-slate-700 text-slate-400"
                                      : "bg-red-950/60 border-red-500/40 text-red-400"
                                }`}
                              >
                                {isNow
                                  ? "En curso"
                                  : isActive
                                    ? "Programado"
                                    : "Inactivo"}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {assignedUsers.length === 0 ? (
                              <span className="text-[11px] text-slate-500 italic">
                                Sin usuarios asignados
                              </span>
                            ) : (
                              assignedUsers.map((u) => (
                                <span
                                  key={u.id}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                                    isNow
                                      ? "bg-emerald-950/70 border-emerald-500/40 text-emerald-200"
                                      : "bg-slate-900 border-slate-700 text-slate-300"
                                  }`}
                                >
                                  {u.nombre || u.Nombre} ({u.rol || "OP"})
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Confirmación Estricta: Limpiar Embarque */}
      {showClearShipmentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex justify-center items-center p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-slate-800 border-2 border-red-600/60 rounded-3xl p-6 shadow-2xl space-y-5 my-auto">
            <div className="w-12 h-12 bg-red-950 border border-red-500/60 rounded-2xl flex items-center justify-center mx-auto text-red-400">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center space-y-2">
              <h3 className="text-base font-black text-white tracking-wide uppercase">
                ¿LIMPIAR DATOS DE EMBARQUE?
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Esta acción eliminará todos los rollos y registros de
                verificación de la base de datos. Esta operación{" "}
                <span className="text-red-400 font-bold">
                  NO SE PUEDE DESHACER
                </span>
                .
              </p>
              <p className="text-xs text-slate-400 pt-1">
                Para confirmar, escribe{" "}
                <strong className="text-red-400 font-black">BORRAR</strong>:
              </p>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={confirmDeleteInput}
                onChange={(e) => setConfirmDeleteInput(e.target.value)}
                placeholder="Escribe BORRAR"
                autoFocus
                className="w-full bg-slate-950 text-white text-center text-sm font-black tracking-widest rounded-xl border border-red-500/50 p-3 focus:border-red-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 placeholder-slate-600 uppercase"
              />

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowClearShipmentModal(false);
                    setConfirmDeleteInput("");
                  }}
                  disabled={clearingShipment}
                  className="py-2.5 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-xl text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                >
                  CANCELAR
                </button>

                <button
                  type="button"
                  onClick={handleClearShipmentData}
                  disabled={
                    confirmDeleteInput.trim().toUpperCase() !== "BORRAR" ||
                    clearingShipment
                  }
                  className="py-2.5 bg-red-600 hover:bg-red-500 disabled:bg-slate-800 disabled:text-slate-600 disabled:border-slate-700 border border-red-500 text-white rounded-xl text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 cursor-pointer disabled:cursor-not-allowed shadow-lg shadow-red-600/30 flex items-center justify-center space-x-1"
                >
                  {clearingShipment ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin mr-1" />
                      <span>BORRANDO...</span>
                    </>
                  ) : (
                    <span>CONFIRMAR Y VACIAR</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
