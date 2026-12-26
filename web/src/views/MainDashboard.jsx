import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase, releaseOperatorReservations } from '../services/supabase';
import { isObviousPin } from '../utils/pinValidation';
import { sheetSyncService } from '../services/sheetSyncService';
import Mode1SequentialView from './Mode1SequentialView';
import Mode2CoilSearch from './Mode2CoilSearch';
import Mode3NoLabelView from './Mode3NoLabelView';
import ExportView from './ExportView';
import AdminDashboardView from './AdminDashboardView';
import ShiftHistoryView from './ShiftHistoryView';
import ErrorBoundary from '../components/ErrorBoundary';
import ReconciledRollsBoard from './ReconciledRollsBoard';
import { LogOut, RefreshCw, Shield, Layers, Search, CheckCircle, CheckCircle2, Loader2, AlertCircle, AlertTriangle, Send, FileSpreadsheet, Settings, UploadCloud, Clock, ShieldCheck, Database, Tag, ClipboardList, Play, Square } from 'lucide-react';

export default function MainDashboard() {
  const { user, operatorId, logout, checkPermission } = useAuth();
  
  // Vistas activas: 'verification' | 'shift_history' | 'reports' | 'admin'
  const [activeView, setActiveView] = useState('verification');
  
  // Estados de Verificación (Modo 1 & 2)
  const [selectedDiam, setSelectedDiam] = useState('');
  const [diameters, setDiameters] = useState([]);
  const [mode1Enabled, setMode1Enabled] = useState(() => {
    try {
      return localStorage.getItem('mode1_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [mode, setMode] = useState(() => {
    try {
      return localStorage.getItem('mode1_enabled') === 'true' ? 'sequential' : 'search';
    } catch {
      return 'search';
    }
  }); // 'sequential' (Modo 1) o 'search' (Modo 2)

  useEffect(() => {
    const syncMode1 = (nextVal) => {
      const enabled = Boolean(nextVal);
      setMode1Enabled(enabled);
      if (!enabled && mode === 'sequential') {
        releaseOperatorReservations(operatorId);
        setMode('search');
      }
    };
    const onCustomToggle = (e) => syncMode1(e?.detail);
    const onStorage = (e) => {
      if (e.key === 'mode1_enabled') syncMode1(e.newValue === 'true');
    };
    window.addEventListener('mode1-toggle', onCustomToggle);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('mode1-toggle', onCustomToggle);
      window.removeEventListener('storage', onStorage);
    };
  }, [mode, operatorId]);
  const [history, setHistory] = useState([]);
  
  // Estado de sincronización en vivo
  const [queueLength, setQueueLength] = useState(sheetSyncService.getQueueLength());
  
  // Estados de Carga y Feedback
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [showFinalizeTurnModal, setShowFinalizeTurnModal] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [finalizingTurn, setFinalizingTurn] = useState(false);
  const [loadingDiams, setLoadingDiams] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [finalizeError, setFinalizeError] = useState('');
  const [finalizeSuccessMsg, setFinalizeSuccessMsg] = useState('');

  // Estado Global de Importación
  const [importacionActiva, setImportacionActiva] = useState(true);

  // Visor Público de Reetiquetado de Rollos
  const [showReconciledBoard, setShowReconciledBoard] = useState(false);
  const [reconciledCount, setReconciledCount] = useState(0);

  // Configuración de usuario (correo + cambio de PIN 4/6 dígitos + onboarding)
  const [showUserConfig, setShowUserConfig] = useState(false);
  const [onboardingForced, setOnboardingForced] = useState(false);
  const [cfgEmail, setCfgEmail] = useState(user?.email || '');
  const [cfgCurrentPin, setCfgCurrentPin] = useState('');
  const [cfgPinLength, setCfgPinLength] = useState(user?.pin_length === 6 ? 6 : 4);
  const [cfgNewPin, setCfgNewPin] = useState('');
  const [cfgConfirmPin, setCfgConfirmPin] = useState('');
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgError, setCfgError] = useState('');
  const [cfgSuccess, setCfgSuccess] = useState('');
  const [cfgSection, setCfgSection] = useState(null); // null | 'email' | 'pin'

  useEffect(() => {
    if (!user?.id) return;
    setCfgEmail(user.email || '');
    setCfgPinLength(user.pin_length === 6 ? 6 : 4);
    const checkOnboarding = async () => {
      try {
        const { data } = await supabase
          .from('app_config')
          .select('value')
          .eq('key', 'require_onboarding_global')
          .maybeSingle();
        const globalReq = data?.value === true || data?.value === 'true';
        if (globalReq && (!user.email || user.require_onboarding)) {
          setOnboardingForced(true);
          setShowUserConfig(true);
        }
      } catch {}
    };
    checkOnboarding();
  }, [user?.id]);

  const handleSaveUserConfig = async (e) => {
    e.preventDefault();
    setCfgError('');
    setCfgSuccess('');
    const cleanEmail = cfgEmail.trim();
    if (onboardingForced && !cleanEmail) {
      setCfgError('Ingresa tu correo personal para continuar.');
      return;
    }
    const wantsPinChange = cfgNewPin.length > 0 || cfgConfirmPin.length > 0 || onboardingForced;
    if (wantsPinChange) {
      if (!onboardingForced && !cfgCurrentPin.trim()) {
        setCfgError('Ingresa tu PIN actual.');
        return;
      }
      if (cfgNewPin.length !== cfgPinLength) {
        setCfgError(`El nuevo PIN debe tener ${cfgPinLength} dígitos.`);
        return;
      }
      if (cfgNewPin !== cfgConfirmPin) {
        setCfgError('Los nuevos PINs no coinciden.');
        return;
      }
      if (isObviousPin(cfgNewPin)) {
        setCfgError('Elige un PIN más seguro (sin secuencias ni dígitos repetidos).');
        return;
      }
      if (!onboardingForced && cfgNewPin === cfgCurrentPin.trim()) {
        setCfgError('El nuevo PIN no puede ser igual al PIN actual.');
        return;
      }
    }

    setCfgSaving(true);
    try {
      if (wantsPinChange && !onboardingForced) {
        const { data: verifyRow } = await supabase
          .from('usuarios_app')
          .select('id')
          .eq('id', user.id)
          .eq('pin', cfgCurrentPin.trim())
          .maybeSingle();
        if (!verifyRow) {
          throw new Error('El PIN actual es incorrecto.');
        }
      }

      const payload = {
        email: cleanEmail || null,
        require_onboarding: false,
      };
      if (wantsPinChange) {
        payload.pin = cfgNewPin;
        payload.pin_length = cfgPinLength;
      }

      const { error: updErr } = await supabase
        .from('usuarios_app')
        .update(payload)
        .eq('id', user.id);
      if (updErr) throw updErr;

      setOnboardingForced(false);
      setCfgCurrentPin('');
      setCfgNewPin('');
      setCfgConfirmPin('');
      setCfgSuccess('Configuración guardada correctamente.');
    } catch (err) {
      setCfgError(err?.message || 'Error al guardar configuración.');
    } finally {
      setCfgSaving(false);
    }
  };

  // Panel de Avance Global (Métricas exactas)
  const [metrics, setMetrics] = useState({ total: 0, verified: 0, pending: 0, efficiency: 0 });
  const [isOutOfShift, setIsOutOfShift] = useState(false);

  const isShiftCurrentlyActive = (horaInicio, horaFin, now = new Date()) => {
    if (!horaInicio || !horaFin) return false;
    const [ih, im = 0] = String(horaInicio).split(':').map(Number);
    const [fh, fm = 0] = String(horaFin).split(':').map(Number);
    if (Number.isNaN(ih) || Number.isNaN(fh)) return false;
    const current = now.getHours() * 60 + now.getMinutes();
    const start = ih * 60 + im;
    const end = fh * 60 + fm;
    return start <= end ? current >= start && current <= end : current >= start || current <= end;
  };

  // Matriz de Jerarquía de Roles
  const userRole = (user?.rol || '').toLowerCase().trim();
  const isAdmin = userRole === 'admin' || userRole === 'administrador';
  const isSupervisor = userRole === 'supervisor';
  const isVerificador = userRole === 'verificador';
  const isDigitador = userRole === 'digitador';
  const isAuxiliar = userRole === 'auxiliar';

  const canAccessReports = isDigitador || isVerificador || isSupervisor || isAdmin;
  const canFinalizeTurn = isVerificador || isSupervisor || isAdmin;
  const isAdminOrSupervisor = isSupervisor || isAdmin;
  const canAccessAdmin = isAdmin;
  const canControlImport = ['ADMIN', 'ADMINISTRADOR', 'SUPERVISOR'].includes((user?.rol || user?.role || '').toUpperCase());

  // Redirección de seguridad si la vista activa no está permitida para el rol
  useEffect(() => {
    if (activeView === 'reports' && !canAccessReports) {
      setActiveView('verification');
    }
    if (activeView === 'admin' && !canAccessAdmin) {
      setActiveView('verification');
    }
  }, [activeView, canAccessReports, canAccessAdmin]);

  // Evaluar horario de turno asignado al operario
  useEffect(() => {
    if (!user?.id || isAdmin || isSupervisor) {
      setIsOutOfShift(false);
      return;
    }
    const checkUserShift = async () => {
      try {
        const { data, error } = await supabase
          .from('turno_usuarios')
          .select('turno_id, turnos ( id, activo, hora_inicio, hora_fin )')
          .eq('usuario_id', user.id);
        if (error || !Array.isArray(data) || data.length === 0) {
          setIsOutOfShift(false);
          return;
        }
        const shifts = data.map((r) => r.turnos).filter(Boolean);
        if (shifts.length === 0) {
          setIsOutOfShift(false);
          return;
        }
        const hasActive = shifts.some(
          (s) => s.activo !== false && isShiftCurrentlyActive(s.hora_inicio, s.hora_fin)
        );
        setIsOutOfShift(!hasActive);
        if (!hasActive) {
          releaseOperatorReservations(operatorId);
          if (activeView === 'verification') {
            setActiveView('shift_history');
          }
        }
      } catch {}
    };
    checkUserShift();
    const timer = setInterval(checkUserShift, 60000);
    return () => clearInterval(timer);
  }, [user?.id, isAdmin, isSupervisor, operatorId, activeView]);

  // Heartbeat periódico (45s) para mantener activas las reservas propias y limpiar reservas colgadas (>3 min)
  useEffect(() => {
    if (!operatorId) return;
    const sendHeartbeat = async () => {
      try {
        const nowIso = new Date().toISOString();
        await supabase
          .from('registros_importacion')
          .update({ reserved_at: nowIso })
          .eq('reserved_by', String(operatorId))
          .or('is_verified.is.null,is_verified.eq.false');

        const cutoffIso = new Date(Date.now() - 3 * 60 * 1000).toISOString();
        await supabase
          .from('registros_importacion')
          .update({ reserved_by: null, reserved_at: null })
          .lt('reserved_at', cutoffIso)
          .or('is_verified.is.null,is_verified.eq.false')
          .not('reserved_by', 'is', null);
      } catch (err) {
        // Silencioso para no interrumpir la operación en planta
      }
    };

    const intervalId = setInterval(sendHeartbeat, 45000);
    return () => clearInterval(intervalId);
  }, [operatorId]);

  // Consultar estado global de importación y Secuencial desde app_config
  const fetchImportStatus = async () => {
    try {
      const { data, error } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', 'importacion_activa')
        .maybeSingle();

      if (!error && data && data.value !== undefined && data.value !== null) {
        setImportacionActiva(data.value === true || data.value === 'true');
      }
    } catch (err) {
      console.warn('Aviso al consultar importacion_activa en app_config:', err);
    }

    try {
      const { data: m1Data, error: m1Error } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', 'mode1_enabled')
        .maybeSingle();

      if (!m1Error && m1Data && m1Data.value !== undefined && m1Data.value !== null) {
        const enabled = m1Data.value === true || m1Data.value === 'true';
        setMode1Enabled(enabled);
        try {
          localStorage.setItem('mode1_enabled', enabled ? 'true' : 'false');
        } catch {}
        if (!enabled) {
          setMode((prev) => {
            if (prev === 'sequential') {
              releaseOperatorReservations(operatorId);
              return 'search';
            }
            return prev;
          });
        }
      }
    } catch (err) {
      console.warn('Aviso al consultar mode1_enabled en app_config:', err);
    }
  };

  // Alternar estado global de importación con confirmación inmediata
  const toggleEstadoImportacion = async () => {
    const confirmMsg = importacionActiva
      ? '¿Deseas finalizar la jornada de importación? Los operarios no podrán registrar más rollos.'
      : '¿Iniciar jornada de importación para habilitar el registro en planta?';

    if (!window.confirm(confirmMsg)) return;

    const nuevoEstado = !importacionActiva;
    setImportacionActiva(nuevoEstado);

    try {
      const { error } = await supabase
        .from('app_config')
        .upsert(
          {
            key: 'importacion_activa',
            value: nuevoEstado ? 'true' : 'false',
            updated_at: new Date().toISOString()
          },
          { onConflict: 'key' }
        );

      if (error) {
        console.error('Error al actualizar importacion_activa en app_config:', error);
        setImportacionActiva(!nuevoEstado);
        setDashboardError('Error al actualizar estado de importación: ' + error.message);
      } else if (!nuevoEstado) {
        // Al finalizar importación, conciliar automáticamente rollos_sin_etiqueta pendientes
        try {
          const { data: pendingNoLabel } = await supabase
            .from('rollos_sin_etiqueta')
            .select('id, sheet_name, codigo_temporal')
            .eq('status', 'pendiente');

          if (Array.isArray(pendingNoLabel) && pendingNoLabel.length > 0) {
            const nowIso = new Date().toISOString();
            const opName = user?.nombre || String(operatorId || 'ADMIN');
            for (const nl of pendingNoLabel) {
              const { data: matchRow } = await supabase
                .from('registros_importacion')
                .select('id')
                .eq('sheet_name', nl.sheet_name)
                .or('is_verified.is.null,is_verified.eq.false')
                .order('row_number', { ascending: true, nullsFirst: false })
                .order('id', { ascending: true })
                .limit(1)
                .maybeSingle();

              if (matchRow?.id) {
                await supabase
                  .from('registros_importacion')
                  .update({
                    is_verified: true,
                    verified_by: opName,
                    verified_at: nowIso,
                    codigo_temporal_origen: nl.codigo_temporal,
                  })
                  .eq('id', matchRow.id);

                await supabase
                  .from('rollos_sin_etiqueta')
                  .update({
                    status: 'conciliado',
                    matched_registro_id: matchRow.id,
                    matched_at: nowIso,
                    matched_by: opName,
                  })
                  .eq('id', nl.id);
              }
            }
            fetchReconciledCount();
            fetchMetrics();
          }
        } catch (recErr) {
          console.warn('Aviso al conciliar rollos sin etiqueta en cierre:', recErr);
        }
      }
    } catch (err) {
      console.error('Excepción al actualizar estado de importación:', err);
      setImportacionActiva(!nuevoEstado);
      setDashboardError('Error de red al actualizar estado de importación.');
    }
  };

  // Consultar conteo de rollos conciliados para el badge
  const fetchReconciledCount = async () => {
    try {
      const { count, error } = await supabase
        .from('rollos_sin_etiqueta')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'conciliado')
        .not('matched_registro_id', 'is', null);

      if (!error && count !== null) {
        setReconciledCount(count);
      }
    } catch (err) {
      console.warn('Aviso al consultar conteo de rollos conciliados:', err);
    }
  };

  // 1. Obtener diámetros y métricas en tiempo real
  useEffect(() => {
    fetchActiveDiameters(true);
    fetchMetrics();
    fetchImportStatus();
    fetchReconciledCount();

    // Suscribirse a cambios del servicio de sincronización (sheetSyncService)
    const unsubscribeSync = sheetSyncService.subscribe((event, data) => {
      setQueueLength(sheetSyncService.getQueueLength());

      if (event === 'synced') {
        const { syncedIds } = data;
        setHistory((prev) =>
          prev.map((item) =>
            syncedIds.includes(item.id) ? { ...item, syncStatus: 'synced' } : item
          )
        );
      } else if (event === 'error') {
        setDashboardError(`Fallo al sincronizar lote de Sheets: ${data.error}`);
        setTimeout(() => setDashboardError(''), 5000);
      }
    });

    let rtMetricsTimer = null;
    const scheduleMetricsRefresh = (withDiameters = false, withReconciled = false) => {
      if (rtMetricsTimer) clearTimeout(rtMetricsTimer);
      rtMetricsTimer = setTimeout(() => {
        if (withDiameters) fetchActiveDiameters(false);
        if (withReconciled) fetchReconciledCount();
        fetchMetrics();
      }, 250);
    };

    // Suscribirse en tiempo real a Supabase para actualizar diámetros activos y cambios de configuración
    const channel = supabase
      .channel('dashboard_realtime_diams')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'registros_importacion',
        },
        () => {
          scheduleMetricsRefresh(true, false);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_settings',
        },
        () => {
          fetchActiveDiameters(false);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_config',
        },
        (payload) => {
          if (payload.new && payload.new.importacion_activa !== undefined) {
            setImportacionActiva(Boolean(payload.new.importacion_activa));
          }
          if (payload.new && payload.new.key === 'mode1_enabled') {
            const enabled = payload.new.value === true || payload.new.value === 'true';
            setMode1Enabled(enabled);
            try {
              localStorage.setItem('mode1_enabled', enabled ? 'true' : 'false');
            } catch {}
            if (!enabled) {
              setMode((prev) => {
                if (prev === 'sequential') {
                  releaseOperatorReservations(operatorId);
                  return 'search';
                }
                return prev;
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'rollos_sin_etiqueta',
        },
        () => {
          scheduleMetricsRefresh(false, true);
        }
      )
      .subscribe();

    const onMetricsRefresh = () => {
      scheduleMetricsRefresh(false, true);
    };
    window.addEventListener('metrics-refresh', onMetricsRefresh);
    return () => {
      if (rtMetricsTimer) clearTimeout(rtMetricsTimer);
      window.removeEventListener('metrics-refresh', onMetricsRefresh);
      unsubscribeSync();
      supabase.removeChannel(channel);
    };
  }, []);

  // Listener beforeunload para liberar bobinas reservadas si el usuario recarga o cierra la pestaña
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (user?.id) {
        try {
          supabase.rpc('release_operator_coils', { p_operator_id: user.id });
        } catch (e) {
          console.warn("Error al liberar bobinas en beforeunload:", e);
        }
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [user?.id]);

  // La validación de sesión única se centraliza en AuthContext.jsx

  // Refrescar diámetros automáticamente al navegar a la vista de verificación
  useEffect(() => {
    if (activeView === 'verification') {
      fetchActiveDiameters(false);
    }
  }, [activeView]);

  // Soporte de tecla Escape para cerrar modales de confirmación en PC
  useEffect(() => {
    if (!showCloseModal && !showFinalizeTurnModal) return;
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (showCloseModal && !flushing) {
        setShowCloseModal(false);
      }
      if (showFinalizeTurnModal && !finalizingTurn) {
        setShowFinalizeTurnModal(false);
        setFinalizeError('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCloseModal, showFinalizeTurnModal, flushing, finalizingTurn]);

  // Consulta exacta de métricas para el Panel de Avance Global
  const fetchMetrics = async () => {
    try {
      const [{ count: total, error: errTotal }, { count: verified, error: errVerif }, noLabelRes] = await Promise.all([
        supabase
          .from('registros_importacion')
          .select('id', { count: 'exact', head: true }),
        supabase
          .from('registros_importacion')
          .select('id', { count: 'exact', head: true })
          .eq('is_verified', true),
        supabase
          .from('rollos_sin_etiqueta')
          .select('id', { count: 'exact', head: true })
          .neq('status', 'anulado')
          .neq('status', 'conciliado')
          .is('matched_registro_id', null)
      ]);

      if (errTotal) throw errTotal;
      if (errVerif) throw errVerif;

      const totalCount = typeof total === 'number' ? total : 0;
      const verifiedCount = (typeof verified === 'number' ? verified : 0) + (typeof noLabelRes?.count === 'number' ? noLabelRes.count : 0);
      const pendingCount = Math.max(0, totalCount - verifiedCount);
      const efficiency = totalCount > 0 ? Math.round((verifiedCount / totalCount) * 100) : 0;

      setMetrics({
        total: totalCount,
        verified: verifiedCount,
        pending: pendingCount,
        efficiency
      });
    } catch (err) {
      console.error('Error calculando métricas globales en MainDashboard:', err.message);
    }
  };

  const fetchActiveDiameters = async (_selectFirst = false) => {
    setLoadingDiams(true);
    try {
      // 1. Obtener diámetros configurados y visibles en app_settings
      let configuredSheets = [];
      const { data: settingsData, error: settingsError } = await supabase
        .from('app_settings')
        .select('active_sheets')
        .eq('id', 1)
        .single();

      if (!settingsError && settingsData?.active_sheets) {
        let list = [];
        if (Array.isArray(settingsData.active_sheets)) {
          list = settingsData.active_sheets;
        } else {
          try {
            list = JSON.parse(settingsData.active_sheets || '[]');
          } catch (e) {
            list = [];
          }
        }

        const ignoredKeywords = ['RESUMEN', 'DATOS', 'UNI DESCARGADAS', 'PORTADA', 'TOTAL'];
        configuredSheets = list
          .filter((s) => {
            const name = (typeof s === 'string' ? s : s.name || '').trim();
            const isVisible = typeof s === 'string' ? true : (s.visible !== false && s.enabled !== false);
            const isIgnored = ignoredKeywords.some((k) => name.toUpperCase().includes(k));
            return isVisible && !isIgnored && name.length > 0;
          })
          .map((s) => (typeof s === 'string' ? s.trim() : s.name.trim()));
      }

      // 2. Consultar registros_importacion para incluir cualquier medida existente en la BD
      let dbSheets = [];
      try {
        const { data: recordsData } = await supabase
          .from('registros_importacion')
          .select('sheet_name')
          .limit(2000);

        if (recordsData) {
          dbSheets = [...new Set(recordsData.map((d) => d.sheet_name))].filter(Boolean);
        }
      } catch (dbErr) {
        console.warn('Error consultando registros_importacion para diámetros:', dbErr);
      }

      // 3. Unir respetando el orden de configuración de hojas activas
      let combined = [];
      if (configuredSheets.length > 0) {
        combined = [...configuredSheets];
        dbSheets.forEach((sheet) => {
          if (!combined.includes(sheet)) {
            combined.push(sheet);
          }
        });
      } else {
        combined = dbSheets;
      }

      const uniqueDiams = [...new Set(combined)].filter(Boolean);
      setDiameters(uniqueDiams);

      // 4. Verificación del estado previo de selectedDiameter:
      // Si selectedDiameter ya tiene un valor y ese valor aún existe en el array entrante, CONSÉRVALO.
      // Solo selecciona uniqueDiams[0] si selectedDiameter es null, vacío o si ya no existe en el catálogo.
      setSelectedDiam((prevDiam) => {
        if (uniqueDiams.length === 0) return '';
        if (prevDiam && uniqueDiams.includes(prevDiam)) {
          return prevDiam;
        }
        return uniqueDiams[0];
      });
    } catch (err) {
      console.error('Error al cargar diámetros activos:', err.message);
    } finally {
      setLoadingDiams(false);
    }
  };

  // Callback ejecutado al realizar una verificación exitosa en Modo 1 o 2
  const handleVerifySuccess = async (verifiedRecord) => {
    // Agregar al historial local de este turno marcado como "pending" (en cola)
    setHistory((prev) => [
      { ...verifiedRecord, syncStatus: 'pending' },
      ...prev
    ]);
    
    // Forzar de inmediato el refresco de métricas globales y diámetros sin depender exclusivamente de realtime
    try {
      await Promise.allSettled([
        fetchMetrics(),
        fetchActiveDiameters(false)
      ]);
    } catch (e) {
      console.warn('Aviso refrescando métricas tras verificación:', e);
    }
  };

  // Alternar entre Modo 1 y Modo 2 liberando reservas previas antes de cambiar
  const handleModeChange = async (newMode) => {
    if (newMode === mode) return;
    await releaseOperatorReservations(operatorId);
    setMode(newMode);
  };

  const handleViewChange = async (newView) => {
    if (newView === activeView) return;
    await releaseOperatorReservations(operatorId);
    setActiveView(newView);
  };

  const handleDiamChange = async (newDiam) => {
    if (newDiam === selectedDiam) return;
    await releaseOperatorReservations(operatorId);
    setSelectedDiam(newDiam);
  };

  // Cerrar sesión con flujo incondicional a prueba de fallos de red o RPC
  const handleConfirmCloseTurn = async () => {
    setFlushing(true);
    setDashboardError('');
    try {
      // Liberación obligatoria de bobinas antes de limpiar la sesión
      if (user?.id) {
        try {
          await supabase.rpc('release_operator_coils', { p_operator_id: user.id });
        } catch (e) {
          console.warn("Error al liberar bobinas en logout:", e);
        }
      }

      // 1. Intentar vaciar el buffer pendiente con timeout corto (1.5s) para no demorar la salida
      try {
        await Promise.race([
          sheetSyncService.flushQueue(),
          new Promise((resolve) => setTimeout(() => resolve({ success: false, timeout: true }), 1500))
        ]);
      } catch (syncErr) {
        console.warn('Aviso: Sincronización en salida no completada, continuando cierre:', syncErr);
      }
    } catch (err) {
      console.warn('Error en preparación de cierre de sesión:', err);
    } finally {
      // 2. El cierre de sesión NUNCA se detiene ni se cancela
      setShowCloseModal(false);
      setFlushing(false);
      await logout();
    }
  };

  // Finalizar turno forzando la inyección de todos los pendientes en Supabase a Google Drive (Admin / Supervisor / Verificador)
  const handleConfirmFinalizeTurn = async () => {
    setFinalizingTurn(true);
    setFinalizeError('');
    setDashboardError('');
    try {
      const result = await sheetSyncService.finalizeShiftSync();
      if (!result?.success) {
        const errorMsg = result?.error || 'No se pudo completar la sincronización con Google Drive.';
        setFinalizeError(errorMsg);
        setDashboardError(`Error al inyectar a Google Drive: ${errorMsg}`);
        return;
      }

      const count = result?.count ?? 0;
      const countInfo = count > 0 ? ` (${count} registros sincronizados)` : '';
      setShowFinalizeTurnModal(false);
      setFinalizeSuccessMsg(`Turno finalizado: Google Drive actualizado con éxito${countInfo}`);
      setTimeout(() => setFinalizeSuccessMsg(''), 6000);

      // Refrescar métricas y diámetros
      if (typeof fetchMetrics === 'function') await fetchMetrics();
      if (typeof fetchActiveDiameters === 'function') await fetchActiveDiameters(false);
    } catch (err) {
      console.error('Error finalizando turno hacia Google Drive:', err);
      const errMsg = err?.message || 'Error inesperado al sincronizar con Google Drive.';
      setFinalizeError(errMsg);
      setDashboardError(`Error al inyectar a Google Drive: ${errMsg}`);
    } finally {
      setFinalizingTurn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col font-sans max-w-full overflow-x-clip">
      {/* Header Turno - Responsive PC y Android */}
      <header className="bg-slate-950 px-3 sm:px-6 pt-3.5 pb-4 sm:pt-4 sm:pb-5 border-b-2 border-red-600 shadow-lg max-w-full">
        <div className="max-w-5xl mx-auto flex flex-col gap-3">
          {/* Fila 1: Identificación del operario y Botones de Acción */}
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center space-x-2.5 sm:space-x-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 bg-slate-900 border border-slate-700 rounded-xl flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-red-500" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center space-x-1.5 sm:space-x-2 min-w-0">
                  <h1 className="text-[10px] sm:text-sm font-black tracking-widest text-red-500 uppercase truncate">
                    ENTERPRISE v4.8
                  </h1>
                  <span className="text-[8px] sm:text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded font-black tracking-wide shrink-0">
                    {user?.rol?.toUpperCase()}
                  </span>
                </div>
                <p className="text-xs sm:text-base font-bold text-white leading-tight truncate">
                  {user?.nombre}
                </p>
              </div>
            </div>

            {/* Acciones Móviles (< sm) con flex-wrap para evitar cortes en borde derecho */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0 sm:hidden">
              <button
                type="button"
                onClick={() => setShowReconciledBoard(true)}
                className="px-2.5 py-1.5 bg-amber-950/70 hover:bg-amber-900 text-amber-300 border border-amber-600/50 rounded-xl transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center space-x-1 cursor-pointer text-xs font-black shadow-sm shrink-0 whitespace-nowrap"
                title="Tabla de Reetiquetado de Rollos"
              >
                <ClipboardList className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[10px] font-black">Reetiquetar</span>
                {reconciledCount > 0 && (
                  <span className="bg-amber-500 text-slate-950 text-[9px] font-black px-1.5 py-0.2 rounded-full font-mono">
                    {reconciledCount}
                  </span>
                )}
              </button>

              {canControlImport && (
                !importacionActiva ? (
                  <button
                    type="button"
                    onClick={toggleEstadoImportacion}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] uppercase tracking-wider transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 shadow-md cursor-pointer shrink-0 whitespace-nowrap"
                    title="Iniciar Importación"
                  >
                    <Play className="w-3.5 h-3.5 fill-white shrink-0" />
                    <span>Iniciar</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={toggleEstadoImportacion}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white font-bold text-[10px] uppercase tracking-wider transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 shadow-md cursor-pointer shrink-0 whitespace-nowrap"
                    title="Finalizar Importación"
                  >
                    <Square className="w-3.5 h-3.5 fill-white shrink-0" />
                    <span>Fin Imp.</span>
                  </button>
                )
              )}

              {canFinalizeTurn && (
                <button
                  type="button"
                  onClick={() => {
                    setFinalizeError('');
                    setShowFinalizeTurnModal(true);
                  }}
                  className="px-2.5 py-1.5 bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-400 border border-emerald-600/50 rounded-xl transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 flex items-center space-x-1 cursor-pointer text-xs font-black shadow-sm shrink-0 whitespace-nowrap"
                  title="Finalizar Turno e inyectar a Google Drive"
                >
                  <UploadCloud className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="text-[10px] font-black">Corte</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCfgError('');
                  setCfgSuccess('');
                  setShowUserConfig(true);
                }}
                className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 rounded-xl transition cursor-pointer shrink-0"
                title="Configuración de usuario"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
              <div className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" />
              <button
                type="button"
                onClick={() => setShowCloseModal(true)}
                className="p-1.5 bg-slate-900 hover:bg-slate-800 text-rose-400 border border-slate-800 hover:border-rose-500/40 rounded-xl transition cursor-pointer shrink-0"
                title="Cerrar sesión"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Acciones en Escritorio (>= sm) con flex-wrap para nunca recortar Cerrar Sesión */}
            <div className="hidden sm:flex flex-wrap items-center justify-end gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setShowReconciledBoard(true)}
                className="px-3 py-2 bg-amber-950/70 hover:bg-amber-900/80 text-amber-300 border border-amber-600/50 hover:border-amber-500 rounded-xl transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center space-x-2 cursor-pointer shadow-md shadow-amber-950/30 shrink-0 whitespace-nowrap"
                title="Ver tabla y guía de reetiquetado de rollos conciliados"
              >
                <ClipboardList className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-xs font-black tracking-wider">TABLA DE REETIQUETADO</span>
                {reconciledCount > 0 && (
                  <span className="bg-amber-500 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full font-mono">
                    {reconciledCount}
                  </span>
                )}
              </button>

              {canControlImport && (
                !importacionActiva ? (
                  <button
                    type="button"
                    onClick={toggleEstadoImportacion}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 shadow-lg shadow-emerald-950/50 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-white shrink-0" />
                    <span>Iniciar Importación</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={toggleEstadoImportacion}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white font-bold text-xs uppercase tracking-wider transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 shadow-lg shadow-rose-950/50 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Square className="w-4 h-4 fill-white shrink-0" />
                    <span>Finalizar Importación</span>
                  </button>
                )
              )}

              {canFinalizeTurn && (
                <button
                  type="button"
                  onClick={() => {
                    setFinalizeError('');
                    setShowFinalizeTurnModal(true);
                  }}
                  className="px-3 py-2 bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-400 border border-emerald-600/50 hover:border-emerald-500 rounded-xl transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 flex items-center space-x-2 cursor-pointer shadow-md shadow-emerald-950/30 shrink-0 whitespace-nowrap"
                  title="Finalizar turno y volcar datos a Google Drive"
                >
                  <UploadCloud className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-black tracking-wider">Finalizar Turno</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCfgError('');
                  setCfgSuccess('');
                  setCfgSection(null);
                  setShowUserConfig(true);
                }}
                className="p-2 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 hover:border-slate-700 rounded-xl transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer shrink-0"
                title="Configuración de usuario"
              >
                <Settings className="w-4 h-4 shrink-0" />
              </button>
              <div className="h-5 w-px bg-slate-800 mx-0.5 shrink-0" />
              <button
                type="button"
                onClick={() => setShowCloseModal(true)}
                className="p-2 bg-slate-900 hover:bg-slate-800 text-rose-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/40 rounded-xl transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 cursor-pointer shrink-0"
                title="Cerrar sesión"
              >
                <LogOut className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>

          {/* Fila 2: Pestañas de Navegación sin recorte ni scroll horizontal estrecho */}
          <nav className="flex flex-wrap items-center gap-2 bg-slate-900/90 p-1.5 rounded-xl border border-slate-800 w-full sm:w-fit min-w-0">
            <button
              type="button"
              onClick={() => handleViewChange('verification')}
              className={`px-3.5 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer shrink-0 whitespace-nowrap flex items-center space-x-1.5 ${
                activeView === 'verification'
                  ? 'bg-slate-800 text-emerald-400 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>VERIFICACIÓN</span>
            </button>
            <button
              type="button"
              onClick={() => handleViewChange('shift_history')}
              className={`px-3.5 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer shrink-0 whitespace-nowrap flex items-center space-x-1.5 ${
                activeView === 'shift_history'
                  ? 'bg-slate-800 text-sky-400 shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>MI TURNO</span>
            </button>
            {canAccessReports && (
              <button
                type="button"
                onClick={() => handleViewChange('reports')}
                className={`px-3.5 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 flex items-center space-x-1.5 cursor-pointer shrink-0 whitespace-nowrap ${
                  activeView === 'reports'
                    ? 'bg-slate-800 text-emerald-400 shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>REPORTE</span>
              </button>
            )}
            {canAccessAdmin && (
              <button
                type="button"
                onClick={() => handleViewChange('admin')}
                className={`px-3.5 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 flex items-center space-x-1.5 cursor-pointer shrink-0 whitespace-nowrap ${
                  activeView === 'admin'
                    ? 'bg-slate-800 text-emerald-400 shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span>ADMINISTRACIÓN</span>
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* Main View Area */}
      <main className="flex-1 px-3 sm:px-6 pt-5 sm:pt-7 pb-6 max-w-5xl w-full mx-auto flex flex-col space-y-4 sm:space-y-6">
        
        {/* Panel de Avance Global (Grid compacto 2x2 en móviles, 4 cols en escritorio) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3.5">
          {/* Eficiencia */}
          <div className="bg-slate-800 border border-slate-700 p-2.5 sm:p-5 rounded-xl sm:rounded-3xl flex items-center justify-between shadow-md sm:shadow-lg">
            <div className="min-w-0">
              <span className="text-[10px] sm:text-xs font-black text-slate-400 block tracking-wider uppercase truncate">EFICIENCIA GLOBAL</span>
              <span className="text-lg font-bold sm:text-2xl md:text-3xl sm:font-black text-white leading-tight block">{metrics.efficiency}%</span>
            </div>
            <div className="w-7 h-7 sm:w-12 sm:h-12 bg-slate-900 border border-slate-700 rounded-lg sm:rounded-2xl flex items-center justify-center text-sky-400 flex-shrink-0 ml-1.5">
              <ShieldCheck className="w-4 h-4 sm:w-6 sm:h-6" />
            </div>
          </div>

          {/* Registros Totales */}
          <div className="bg-slate-800 border border-slate-700 p-2.5 sm:p-5 rounded-xl sm:rounded-3xl flex items-center justify-between shadow-md sm:shadow-lg">
            <div className="min-w-0">
              <span className="text-[10px] sm:text-xs font-black text-slate-400 block tracking-wider uppercase truncate">REGISTROS TOTALES</span>
              <span className="text-lg font-bold sm:text-2xl md:text-3xl sm:font-black text-white leading-tight block">{metrics.total}</span>
            </div>
            <div className="w-7 h-7 sm:w-12 sm:h-12 bg-slate-900 border border-slate-700 rounded-lg sm:rounded-2xl flex items-center justify-center text-indigo-400 flex-shrink-0 ml-1.5">
              <Database className="w-4 h-4 sm:w-6 sm:h-6" />
            </div>
          </div>

          {/* Verificados */}
          <div className="bg-slate-800 border border-slate-700 p-2.5 sm:p-5 rounded-xl sm:rounded-3xl flex items-center justify-between shadow-md sm:shadow-lg">
            <div className="min-w-0">
              <span className="text-[10px] sm:text-xs font-black text-slate-400 block tracking-wider uppercase truncate">VERIFICADOS</span>
              <span className="text-lg font-bold sm:text-2xl md:text-3xl sm:font-black text-emerald-400 leading-tight block">{metrics.verified}</span>
            </div>
            <div className="w-7 h-7 sm:w-12 sm:h-12 bg-slate-900 border border-slate-700 rounded-lg sm:rounded-2xl flex items-center justify-center text-emerald-400 flex-shrink-0 ml-1.5">
              <CheckCircle2 className="w-4 h-4 sm:w-6 sm:h-6" />
            </div>
          </div>

          {/* Pendientes Planta */}
          <div className="bg-slate-800 border border-slate-700 p-2.5 sm:p-5 rounded-xl sm:rounded-3xl flex items-center justify-between shadow-md sm:shadow-lg">
            <div className="min-w-0">
              <span className="text-[10px] sm:text-xs font-black text-slate-400 block tracking-wider uppercase truncate">PENDIENTES PLANTA</span>
              <span className="text-lg font-bold sm:text-2xl md:text-3xl sm:font-black text-yellow-400 leading-tight block">{metrics.pending}</span>
            </div>
            <div className="w-7 h-7 sm:w-12 sm:h-12 bg-slate-900 border border-slate-700 rounded-lg sm:rounded-2xl flex items-center justify-center text-yellow-400 flex-shrink-0 ml-1.5">
              <Clock className="w-4 h-4 sm:w-6 sm:h-6" />
            </div>
          </div>
        </div>

        {/* Notificación de Éxito al Finalizar Turno */}
        {finalizeSuccessMsg && (
          <div className="bg-emerald-950/80 border border-emerald-500/60 text-emerald-200 text-sm px-4 py-3.5 rounded-2xl text-center font-bold tracking-wide flex items-center justify-center space-x-2 shadow-lg shadow-emerald-950/40">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            <span>{finalizeSuccessMsg}</span>
          </div>
        )}

        {/* Errores del Dashboard */}
        {dashboardError && (
          <div className="bg-red-950/60 border border-red-500/50 text-red-200 text-sm px-4 py-3 rounded-xl text-center font-bold tracking-wide animate-pulse flex items-center justify-center space-x-2">
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
            <span>{dashboardError}</span>
          </div>
        )}

        {/* Renderizado Condicional de las Vistas */}
        {activeView === 'verification' && isOutOfShift && (
          <div className="bg-slate-900/90 border-2 border-amber-500/50 rounded-3xl p-6 sm:p-8 text-center space-y-3 shadow-2xl my-auto">
            <Clock className="w-10 h-10 text-amber-400 mx-auto" />
            <h3 className="text-base sm:text-lg font-black text-white uppercase tracking-wider">
              Fuera de horario de turno
            </h3>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto">
              Tu grupo no se encuentra en turno activo en este momento. Solo puedes consultar el resumen general, los registros de tu turno y el visor de reetiquetado.
            </p>
          </div>
        )}
        {activeView === 'verification' && !isOutOfShift && (
          <div className="space-y-2 sm:space-y-6 flex-1 flex flex-col justify-start max-w-full">
            {/* Selector de Modos (Tabs) fijo arriba al hacer scroll */}
            <div className="sticky top-0 z-30 bg-slate-950/95 backdrop-blur-md border-b border-slate-800 py-1 sm:py-1.5 -mx-3 sm:-mx-6 px-3 sm:px-6">
              <div className={`bg-slate-950 p-1 rounded-2xl border border-slate-850 grid ${mode1Enabled ? 'grid-cols-3' : 'grid-cols-2'} gap-1 sm:gap-2 shadow-inner transition-opacity ${
                !importacionActiva ? 'opacity-40 pointer-events-none select-none' : ''
              }`}>
              {mode1Enabled && (
                <button
                  type="button"
                  disabled={!importacionActiva}
                  onClick={() => handleModeChange('sequential')}
                  className={`touch-manipulation py-2 sm:py-3 rounded-xl text-xs sm:text-sm font-black tracking-wider transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 flex items-center justify-center space-x-1.5 cursor-pointer ${
                    mode === 'sequential'
                      ? 'bg-slate-800 text-emerald-400 border border-slate-700 shadow-md'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <span className="truncate">Secuencial</span>
                </button>
              )}
              
              <button
                type="button"
                disabled={!importacionActiva}
                onClick={() => handleModeChange('search')}
                className={`touch-manipulation py-2 sm:py-3 rounded-xl text-xs sm:text-sm font-black tracking-wider transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 flex items-center justify-center space-x-1.5 cursor-pointer ${
                  mode === 'search'
                    ? 'bg-slate-800 text-sky-400 border border-slate-700 shadow-md'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
                }`}
              >
                <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">Colada</span>
              </button>

              <button
                type="button"
                disabled={!importacionActiva}
                onClick={() => handleModeChange('no_label')}
                className={`touch-manipulation py-2 sm:py-3 rounded-xl text-xs sm:text-sm font-black tracking-wider transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 flex items-center justify-center space-x-1.5 cursor-pointer ${
                  mode === 'no_label'
                    ? 'bg-slate-800 text-amber-400 border border-slate-700 shadow-md'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
                }`}
              >
                <Tag className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">Sin etiqueta</span>
              </button>
            </div>
            </div>

            {!importacionActiva ? (
              <div className="bg-slate-900/90 border-2 border-amber-500/50 rounded-3xl p-8 sm:p-12 text-center space-y-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto">
                <div className="w-16 h-16 bg-amber-950/70 border border-amber-500/50 rounded-full flex items-center justify-center mx-auto text-amber-400 animate-pulse">
                  <AlertTriangle className="w-8 h-8" />
                </div>
                <div className="space-y-2 max-w-lg mx-auto">
                  <h3 className="text-base sm:text-lg font-black text-amber-300 uppercase tracking-wider">
                    IMPORTACIÓN CERRADA / PAUSADA
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-medium">
                    ⚠️ IMPORTACIÓN CERRADA / PAUSADA. Esperando a que un Supervisor o Administrador inicie la jornada de descarga.
                  </p>
                </div>
                {canControlImport && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={toggleEstadoImportacion}
                      className="px-8 py-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-black text-xs sm:text-sm uppercase tracking-widest rounded-2xl shadow-xl shadow-emerald-500/20 transition active:scale-95 cursor-pointer flex items-center justify-center space-x-2 mx-auto"
                    >
                      <Play className="w-5 h-5 fill-slate-950" />
                      <span>INICIAR IMPORTACIÓN</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Selector de Diámetro Activo */}
                <div className="space-y-1 sm:space-y-3 max-w-full">
                  <div className="flex justify-between items-center">
                    <h2 className="text-xs font-bold text-slate-400 tracking-widest uppercase flex items-center">
                      <Layers className="w-4 h-4 mr-2 text-sky-400" />
                      Diámetro Activo Seleccionado
                    </h2>
                    <button
                      type="button"
                      onClick={() => fetchActiveDiameters(false)}
                      className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                      title="Refrescar diámetros"
                      disabled={loadingDiams}
                    >
                      <RefreshCw className={`w-4 h-4 ${loadingDiams ? 'animate-spin text-sky-400' : ''}`} />
                    </button>
                  </div>

                  {(!diameters || diameters.length === 0) ? (
                    <div className="bg-slate-800 border border-slate-700 rounded-2xl p-6 text-center text-slate-400 font-bold text-sm">
                      Sin registros pendientes de verificación en planta.
                    </div>
                  ) : (
                    <select
                      value={selectedDiam}
                      onChange={(e) => handleDiamChange(e.target.value)}
                      disabled={loadingDiams}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-2 sm:p-2.5 font-bold text-xs sm:text-sm focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 transition cursor-pointer disabled:opacity-50"
                    >
                      {diameters.map((d) => (
                        <option key={d} value={d}>
                          {d.toUpperCase().includes('MM') ? d : `${d} MM`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Renderizado de Vistas según Modo */}
                {selectedDiam ? (
                  <div className="flex-grow flex flex-col justify-start py-1">
                    {mode === 'sequential' ? (
                      <Mode1SequentialView
                        selectedDiam={selectedDiam}
                        onVerifySuccess={handleVerifySuccess}
                      />
                    ) : mode === 'search' ? (
                      <Mode2CoilSearch
                        selectedDiam={selectedDiam}
                        onVerifySuccess={handleVerifySuccess}
                      />
                    ) : (
                      <Mode3NoLabelView
                        selectedDiam={selectedDiam}
                        user={user}
                      />
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col justify-center items-center py-16 text-slate-500 font-bold text-sm uppercase">
                    Selecciona o refresca un diámetro activo para operar.
                  </div>
                )}

                {/* Historial Compartido del Turno (Solo visible en pestaña Verificación) */}
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <h2 className="text-xs font-bold text-slate-400 tracking-widest uppercase">
                      AUDITADOS EN ESTE TURNO ({history?.length ?? 0})
                    </h2>
                    {(queueLength ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => sheetSyncService.flushQueue()}
                        className="text-xs font-black text-yellow-400 hover:text-yellow-350 tracking-wider flex items-center space-x-1 transition"
                      >
                        <span>FORZAR SINCRONIZACIÓN</span>
                        <RefreshCw className="w-3.5 h-3.5 ml-1 animate-spin" />
                      </button>
                    )}
                  </div>
                  
                  <div className="bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden">
                    {(!history || history.length === 0) ? (
                      <div className="p-8 text-center text-xs text-slate-500 font-bold uppercase tracking-wider">
                        Ningún rollo verificado en este turno todavía.
                      </div>
                    ) : (
                      <div
                        className="divide-y divide-slate-900 max-h-60 sm:max-h-72 md:max-h-96 overflow-y-auto touch-pan-y"
                        style={{
                          overflowY: 'auto',
                          touchAction: 'pan-y',
                          WebkitOverflowScrolling: 'touch',
                        }}
                      >
                        {history.map((h, i) => (
                          <div key={i} className="p-4 flex items-center justify-between hover:bg-slate-900/50 transition">
                            <div>
                              <div className="flex items-center space-x-2">
                                <span className="font-bold text-white text-sm tracking-wide">{h.lote}</span>
                                {/* Estado de Sincronización en Badge */}
                                {h.syncStatus === 'synced' ? (
                                  <span className="text-[9px] font-black px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/30 text-emerald-400 flex items-center space-x-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                                    <span>Sincronizado ✔</span>
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-black px-2 py-0.5 rounded bg-yellow-950/60 border border-yellow-500/35 text-yellow-400 animate-pulse">
                                    Pendiente sincronizar
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-slate-400">
                                {h.sheet_name} MM | {h.sae || 'SAE'} | COIL: {h.coil || 'S/N'}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-black text-slate-200 text-sm block">
                                {h.peso ? parseFloat(h.peso).toLocaleString() : '0.00'} KG
                              </span>
                              <span className="text-[9px] text-slate-500 font-mono">
                                {new Date(h.verified_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {activeView === 'shift_history' && (
          <ErrorBoundary fallbackTitle="Error al cargar Historial del Turno">
            <ShiftHistoryView
              user={user}
              sessionHistory={history}
              queueLength={queueLength}
            />
          </ErrorBoundary>
        )}

        {activeView === 'reports' && canAccessReports && (
          <ErrorBoundary fallbackTitle="Error al cargar Reportería">
            <ExportView />
          </ErrorBoundary>
        )}

        {activeView === 'admin' && canAccessAdmin && (
          <ErrorBoundary fallbackTitle="Error en el Panel de Administración">
            <AdminDashboardView />
          </ErrorBoundary>
        )}

      </main>

      {/* Modal de Confirmación Cerrar Sesión */}
      {showUserConfig && (
        <div
          onClick={() => {
            if (!onboardingForced) setShowUserConfig(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !onboardingForced) setShowUserConfig(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex justify-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm h-full bg-slate-900 border-l border-slate-800 p-5 flex flex-col justify-between overflow-y-auto shadow-2xl"
          >
            <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center gap-2">
                <Settings className="w-4 h-4 text-sky-400" />
                <span>{onboardingForced ? 'Configuración Inicial' : 'Configuración'}</span>
              </h3>
              {!onboardingForced && (
                <button
                  type="button"
                  onClick={() => setShowUserConfig(false)}
                  className="text-xs font-bold text-slate-400 hover:text-white cursor-pointer"
                >
                  Cerrar
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 bg-slate-950/70 border border-slate-800 rounded-2xl px-3 py-2">
              <span className="text-xs font-black text-white truncate">
                {user?.nombre || 'Operario'}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/40 text-sky-300 text-[10px] font-black uppercase shrink-0">
                {user?.rol || 'OPERADOR'}
              </span>
            </div>

            {cfgError && (
              <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs p-2.5 rounded-xl font-bold">
                {cfgError}
              </div>
            )}
            {cfgSuccess && (
              <div className="bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-xs p-2.5 rounded-xl font-bold">
                {cfgSuccess}
              </div>
            )}

            <form onSubmit={handleSaveUserConfig} className="space-y-2.5">
              {/* Sección 1: Correo personal */}
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-black text-slate-400 uppercase block">
                      Correo personal {onboardingForced ? '(obligatorio)' : ''}
                    </span>
                    <span className="text-xs font-bold text-slate-200 truncate block">
                      {cfgEmail ? cfgEmail : 'Sin correo registrado'}
                    </span>
                  </div>
                  {!onboardingForced && (
                    <button
                      type="button"
                      onClick={() => setCfgSection(cfgSection === 'email' ? null : 'email')}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      {cfgSection === 'email' ? 'Cerrar' : cfgEmail ? 'Editar' : 'Agregar'}
                    </button>
                  )}
                </div>

                {(onboardingForced || cfgSection === 'email') && (
                  <div className="space-y-2 pt-1 border-t border-slate-800/80">
                    <input
                      type="email"
                      value={cfgEmail}
                      onChange={(e) => setCfgEmail(e.target.value)}
                      placeholder="operador@correo.com"
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-xs font-bold"
                    />
                    {!onboardingForced && (
                      <button
                        type="submit"
                        disabled={cfgSaving}
                        className="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer disabled:opacity-50"
                      >
                        {cfgSaving ? 'Guardando...' : 'Guardar correo'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Sección 2: Cambiar PIN */}
              <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-black text-slate-400 uppercase block">
                      Seguridad
                    </span>
                    <span className="text-xs font-bold text-slate-200 block">
                      Cambiar PIN ({cfgPinLength} dígitos)
                    </span>
                  </div>
                  {!onboardingForced && (
                    <button
                      type="button"
                      onClick={() => setCfgSection(cfgSection === 'pin' ? null : 'pin')}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      {cfgSection === 'pin' ? 'Cerrar' : 'Cambiar'}
                    </button>
                  )}
                </div>

                {(onboardingForced || cfgSection === 'pin') && (
                  <div className="space-y-2 pt-1 border-t border-slate-800/80">
                    {!onboardingForced && (
                      <input
                        type="password"
                        maxLength={6}
                        value={cfgCurrentPin}
                        onChange={(e) => setCfgCurrentPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="PIN actual"
                        className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest text-xs"
                      />
                    )}
                    <div className="flex gap-2">
                      {[4, 6].map((len) => (
                        <button
                          key={len}
                          type="button"
                          onClick={() => {
                            setCfgPinLength(len);
                            setCfgNewPin('');
                            setCfgConfirmPin('');
                          }}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-black border cursor-pointer ${
                            cfgPinLength === len
                              ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                              : 'bg-slate-950 border-slate-700 text-slate-400'
                          }`}
                        >
                          {len} dígitos
                        </button>
                      ))}
                    </div>
                    <input
                      type="password"
                      maxLength={cfgPinLength}
                      value={cfgNewPin}
                      onChange={(e) => setCfgNewPin(e.target.value.replace(/\D/g, ''))}
                      placeholder={`PIN nuevo (${cfgPinLength} dígitos)`}
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest text-xs"
                    />
                    <input
                      type="password"
                      maxLength={cfgPinLength}
                      value={cfgConfirmPin}
                      onChange={(e) => setCfgConfirmPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="Confirmar PIN nuevo"
                      className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest text-xs"
                    />
                    {!onboardingForced && (
                      <button
                        type="submit"
                        disabled={cfgSaving}
                        className="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer disabled:opacity-50"
                      >
                        {cfgSaving ? 'Guardando...' : 'Guardar PIN'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {onboardingForced && (
                <button
                  type="submit"
                  disabled={cfgSaving}
                  className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {cfgSaving ? 'Guardando...' : 'Guardar configuración'}
                </button>
              )}
            </form>

            {!onboardingForced && (
              <div className="border-t border-slate-800 pt-3 mt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowUserConfig(false);
                    setShowCloseModal(true);
                  }}
                  className="w-full py-2.5 px-3 bg-rose-950/40 hover:bg-rose-950/70 text-rose-300 border border-rose-500/40 hover:border-rose-400/60 rounded-xl text-xs font-black uppercase tracking-wider transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar Sesión</span>
                </button>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {showCloseModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex justify-center items-center p-6 overflow-y-auto">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-3xl p-8 shadow-2xl space-y-6 my-auto">
            <div className="w-14 h-14 bg-red-950 border border-red-500/40 rounded-2xl flex items-center justify-center mx-auto text-red-500">
              <LogOut className="w-6 h-6" />
            </div>

            <div className="text-center space-y-2">
              <h3 className="text-xl font-bold text-white tracking-wide">¿CONFIRMAR CIERRE DE SESIÓN?</h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Se liberarán las bobinas que tengas asignadas para que queden disponibles para los demás operadores y se cerrará tu sesión de forma segura.
              </p>
            </div>

            <div className="flex flex-col space-y-3">
              <button
                type="button"
                onClick={handleConfirmCloseTurn}
                disabled={flushing}
                className="w-full py-4 bg-red-600 hover:bg-red-500 text-slate-900 rounded-2xl font-black tracking-widest text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 flex items-center justify-center space-x-2 cursor-pointer"
              >
                {flushing ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>CERRANDO SESIÓN...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-5 h-5" />
                    <span>CERRAR SESIÓN</span>
                  </>
                )}
              </button>
              
              <button
                type="button"
                onClick={() => setShowCloseModal(false)}
                disabled={flushing}
                className="w-full py-4 bg-slate-700 hover:bg-slate-600 text-white rounded-2xl font-black tracking-widest text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
              >
                CANCELAR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación Finalizar Turno (Admin / Supervisor / Verificador) */}
      {showFinalizeTurnModal && canFinalizeTurn && (
        <ErrorBoundary fallbackTitle="Error en el modal de Finalizar Turno">
          <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex justify-center items-center p-4 sm:p-6 overflow-y-auto">
            <div className="w-full max-w-lg bg-slate-800 border border-slate-700 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 my-auto">
              <div className="w-14 h-14 bg-emerald-950 border border-emerald-500/40 rounded-2xl flex items-center justify-center mx-auto text-emerald-400">
                <UploadCloud className="w-7 h-7" />
              </div>

              <div className="text-center space-y-2">
                <h3 className="text-xl font-bold text-white tracking-wide">¿FINALIZAR TURNO E INYECTAR A GOOGLE DRIVE?</h3>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Esta acción volcará todas las bobinas verificadas en la base de datos directamente a la hoja de cálculo de Google Drive para la reportería interna de planta.
                </p>
              </div>

              {/* Resumen del Turno con optional chaining y valores seguros por defecto */}
              <div className="bg-slate-900/80 border border-slate-700/80 rounded-2xl p-4 space-y-3">
                <div className="text-[10px] font-black tracking-widest text-slate-400 uppercase border-b border-slate-800 pb-2 flex justify-between items-center">
                  <span>RESUMEN DEL TURNO</span>
                  <span className="text-emerald-400 font-mono">{user?.rol?.toUpperCase() ?? 'OPERADOR'}</span>
                </div>
                
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-800/60 p-2.5 rounded-xl">
                    <span className="text-slate-400 text-[10px] block">Operario Activo:</span>
                    <span className="font-bold text-white truncate block">{user?.nombre ?? 'No identificado'}</span>
                  </div>
                  <div className="bg-slate-800/60 p-2.5 rounded-xl">
                    <span className="text-slate-400 text-[10px] block">Auditados en Sesión:</span>
                    <span className="font-bold text-emerald-400 font-mono">{history?.length ?? 0} bobinas</span>
                  </div>
                  <div className="bg-slate-800/60 p-2.5 rounded-xl">
                    <span className="text-slate-400 text-[10px] block">Pendientes en Planta:</span>
                    <span className="font-bold text-yellow-400 font-mono">{metrics?.pending ?? 0} bobinas</span>
                  </div>
                  <div className="bg-slate-800/60 p-2.5 rounded-xl">
                    <span className="text-slate-400 text-[10px] block">Eficiencia Global:</span>
                    <span className="font-bold text-sky-400 font-mono">{metrics?.efficiency ?? 0}%</span>
                  </div>
                </div>
              </div>

              {/* Mensaje de Error dentro del modal si falla write-verification */}
              {finalizeError && (
                <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs p-4 rounded-2xl space-y-1.5 animate-pulse">
                  <div className="flex items-center space-x-2 font-bold text-red-400">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>Error al procesar sincronización:</span>
                  </div>
                  <p className="text-[11px] font-mono leading-relaxed pl-6">{finalizeError}</p>
                </div>
              )}

              <div className="flex flex-col space-y-3">
                <button
                  type="button"
                  onClick={handleConfirmFinalizeTurn}
                  disabled={finalizingTurn}
                  className="w-full py-4 bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 rounded-2xl font-black tracking-widest text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 flex items-center justify-center space-x-2 cursor-pointer shadow-lg shadow-emerald-500/20"
                >
                  {finalizingTurn ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin text-slate-900" />
                      <span>INYECTANDO A GOOGLE DRIVE...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-5 h-5 text-slate-900" />
                      <span>{finalizeError ? 'REINTENTAR SINCRONIZACIÓN' : 'FINALIZAR TURNO Y ENVIAR'}</span>
                    </>
                  )}
                </button>
                
                <button
                  type="button"
                  onClick={() => {
                    setShowFinalizeTurnModal(false);
                    setFinalizeError('');
                  }}
                  disabled={finalizingTurn}
                  className="w-full py-4 bg-slate-700 hover:bg-slate-600 text-white rounded-2xl font-black tracking-widest text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
                >
                  CANCELAR
                </button>
              </div>
            </div>
          </div>
        </ErrorBoundary>
      )}

      {/* Visor Público de Reetiquetado de Rollos */}
      <ReconciledRollsBoard
        isOpen={showReconciledBoard}
        onClose={() => {
          setShowReconciledBoard(false);
          fetchReconciledCount();
        }}
      />
    </div>
  );
}
