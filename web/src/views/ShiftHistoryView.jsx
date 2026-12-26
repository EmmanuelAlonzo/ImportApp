import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../services/supabase';
import { sheetSyncService } from '../services/sheetSyncService';
import {
  Clock,
  CheckCircle2,
  Tag,
  RefreshCw,
  Search,
  X,
  AlertTriangle,
  UploadCloud,
  MessageSquareWarning,
  Loader2,
  Layers,
  CalendarClock
} from 'lucide-react';

function isShiftCurrentlyActive(horaInicio, horaFin, now = new Date()) {
  if (!horaInicio || !horaFin) return false;
  const [ih, im] = String(horaInicio).split(':').map(Number);
  const [fh, fm] = String(horaFin).split(':').map(Number);
  if (Number.isNaN(ih) || Number.isNaN(fh)) return false;

  const currentMins = now.getHours() * 60 + now.getMinutes();
  const startMins = ih * 60 + (im || 0);
  const endMins = fh * 60 + (fm || 0);

  if (startMins <= endMins) {
    return currentMins >= startMins && currentMins <= endMins;
  }
  // Turno nocturno que cruza medianoche (ej. 22:00 a 06:00)
  return currentMins >= startMins || currentMins <= endMins;
}

function getShiftWindowStart(assignedShifts, scope) {
  const now = new Date();
  if (scope === '24h') {
    return new Date(now.getTime() - 24 * 60 * 60 * 1000);
  }

  // Si el usuario tiene un turno activo asignado, usar su hora de inicio como inicio de ventana
  const activeShift = assignedShifts.find(
    (s) => s.activo !== false && isShiftCurrentlyActive(s.hora_inicio, s.hora_fin, now)
  );
  if (activeShift) {
    const [ih, im] = String(activeShift.hora_inicio).split(':').map(Number);
    const [fh, fm] = String(activeShift.hora_fin).split(':').map(Number);
    const startMins = ih * 60 + (im || 0);
    const endMins = fh * 60 + (fm || 0);
    const nowMins = now.getHours() * 60 + now.getMinutes();

    const startDate = new Date(now);
    startDate.setHours(ih, im || 0, 0, 0);
    // Si es turno nocturno y ya pasó la medianoche, el inicio fue ayer
    if (startMins > endMins && nowMins <= endMins) {
      startDate.setDate(startDate.getDate() - 1);
    }
    return startDate;
  }

  // Fallback estándar: inicio del día actual (00:00)
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  return startOfDay;
}

export default function ShiftHistoryView({ user, sessionHistory = [], queueLength = 0 }) {
  const [loading, setLoading] = useState(true);
  const [syncingNow, setSyncingNow] = useState(false);
  const [error, setError] = useState('');
  const [verifications, setVerifications] = useState([]);
  const [noLabelRolls, setNoLabelRolls] = useState([]);
  const [assignedShifts, setAssignedShifts] = useState([]);
  const [queuedIds, setQueuedIds] = useState(() =>
    new Set(sheetSyncService.getQueue().map((q) => q.id).filter(Boolean))
  );

  // Filtros
  const [typeFilter, setTypeFilter] = useState('ALL'); // 'ALL' | 'VERIFIED' | 'NO_LABEL' | 'WITH_OBS' | 'PENDING_SYNC'
  const [timeScope, setTimeScope] = useState('SHIFT'); // 'SHIFT' | '24h'
  const [searchQuery, setSearchQuery] = useState('');

  const operatorIdentifiers = useMemo(() => {
    return [user?.nombre, user?.Nombre, user?.username, user?.id ? String(user.id) : null]
      .map((v) => (v ? String(v).trim() : ''))
      .filter(Boolean);
  }, [user]);

  const fetchShiftData = async () => {
    setLoading(true);
    setError('');
    try {
      // 1. Consultar turnos asignados al usuario (si las tablas ya existen en Supabase)
      let userShifts = [];
      if (user?.id) {
        try {
          const { data: assignData, error: assignErr } = await supabase
            .from('turno_usuarios')
            .select('turno_id, turnos(id, nombre, hora_inicio, hora_fin, activo)')
            .eq('usuario_id', user.id);

          if (!assignErr && Array.isArray(assignData)) {
            userShifts = assignData.map((row) => row.turnos).filter(Boolean);
          }
        } catch (_) {
          // Silencioso si la migración de turnos aún no se ha aplicado
        }
      }
      setAssignedShifts(userShifts);

      const windowStart = getShiftWindowStart(userShifts, timeScope);
      const sinceIso = windowStart.toISOString();

      // 2. Consultar verificaciones realizadas en la ventana de turno (o todas si está en alcance amplio)
      let verifQuery = supabase
        .from('registros_importacion')
        .select('id, lote, coil, colada, sae, sku, peso, sheet_name, row_number, is_verified, verified_by, verified_at, last_sync, verification_mode, observacion, codigo_temporal_origen')
        .eq('is_verified', true);

      const isAdminRole = ['admin', 'administrador'].includes(
        String(user?.rol || '').toLowerCase().trim()
      );
      if (timeScope === 'SHIFT' && !isAdminRole) {
        verifQuery = verifQuery.gte('verified_at', sinceIso);
      }

      const { data: verifData, error: verifErr } = await verifQuery
        .order('verified_at', { ascending: false })
        .limit(500);

      if (verifErr) throw verifErr;

      const canViewAll = ['verificador', 'digitador', 'supervisor', 'admin', 'administrador'].includes(
        String(user?.rol || '').toLowerCase().trim()
      );
      const normalizedIds = new Set(operatorIdentifiers.map((v) => v.toLowerCase()));
      const myVerifications = canViewAll
        ? (verifData || [])
        : (verifData || []).filter((r) => {
            const vb = String(r.verified_by || '').trim().toLowerCase();
            return vb && normalizedIds.has(vb);
          });

      // 3. Consultar rollos sin etiqueta registrados o conciliados por el usuario
      let rollosQuery = supabase
        .from('rollos_sin_etiqueta')
        .select('*');
      if (!isAdminRole) {
        rollosQuery = rollosQuery.gte('created_at', sinceIso);
      }
      const { data: rollosData, error: rollosErr } = await rollosQuery
        .order('created_at', { ascending: false })
        .limit(300);

      if (rollosErr) {
        console.warn('Aviso consultando rollos_sin_etiqueta en historial:', rollosErr.message);
      }

      const myRollos = isAdminRole
        ? (rollosData || [])
        : (rollosData || []).filter((r) => {
            const cb = String(r.created_by || '').trim().toLowerCase();
            const mb = String(r.matched_by || '').trim().toLowerCase();
            return (cb && normalizedIds.has(cb)) || (mb && normalizedIds.has(mb));
          });

      setVerifications(myVerifications);
      setNoLabelRolls(myRollos);
    } catch (err) {
      console.error('Error cargando historial de turno:', err);
      setError('No se pudo cargar el historial de tu turno: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchShiftData();
    const onSyncComplete = () => {
      fetchShiftData();
    };
    window.addEventListener('sheet-sync-complete', onSyncComplete);
    return () => {
      window.removeEventListener('sheet-sync-complete', onSyncComplete);
    };
  }, [user?.id, timeScope]);

  // Suscripción en tiempo real + cola de sincronización
  useEffect(() => {
    const unsubSync = sheetSyncService.subscribe(() => {
      setQueuedIds(new Set(sheetSyncService.getQueue().map((q) => q.id).filter(Boolean)));
      fetchShiftData();
    });

    let rtShiftTimer = null;
    const scheduleShiftRefresh = () => {
      if (rtShiftTimer) clearTimeout(rtShiftTimer);
      rtShiftTimer = setTimeout(() => {
        fetchShiftData();
      }, 250);
    };

    const channel = supabase
      .channel(`shift_history_${user?.id || 'anon'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'registros_importacion' },
        () => scheduleShiftRefresh()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rollos_sin_etiqueta' },
        () => scheduleShiftRefresh()
      )
      .subscribe();

    return () => {
      if (rtShiftTimer) clearTimeout(rtShiftTimer);
      unsubSync();
      supabase.removeChannel(channel);
    };
  }, [user?.id, timeScope]);

  // Combinar datos de Supabase + eventos en memoria de la sesión actual
  const combinedItems = useMemo(() => {
    const verifMap = new Map();

    verifications.forEach((v) => {
      const isQueued = queuedIds.has(v.id);
      const isSynced = Boolean(v.last_sync) && !isQueued;
      verifMap.set(v.id, {
        uid: `verif-${v.id}`,
        kind: 'VERIFIED',
        id: v.id,
        timestamp: v.verified_at || new Date().toISOString(),
        title: `Lote ${v.lote || 'S/N'}`,
        subtitle: `Coil #${v.coil || 'S/N'} | Colada: ${v.colada || '---'}`,
        sheetName: v.sheet_name || '---',
        lote: v.lote,
        colada: v.colada,
        peso: v.peso ?? v.peso_neto ?? null,
        row_number: v.row_number,
        spreadsheet_id: v.spreadsheet_id,
        raw: v,
        mode: v.verification_mode || 'Modo 1',
        observacion: v.observacion || null,
        tempCode: v.codigo_temporal_origen || null,
        syncStatus: isSynced ? 'synced' : 'pending',
        statusLabel: isSynced ? 'Sincronizado' : 'Pendiente sync',
      });
    });

    sessionHistory.forEach((s) => {
      if (s?.id && !verifMap.has(s.id)) {
        const isQueued = queuedIds.has(s.id);
        const isSynced = (s.syncStatus === 'synced' || Boolean(s.last_sync)) && !isQueued;
        verifMap.set(s.id, {
          uid: `verif-${s.id}`,
          kind: 'VERIFIED',
          id: s.id,
          timestamp: s.verified_at || new Date().toISOString(),
          title: `Lote ${s.lote || 'S/N'}`,
          subtitle: `Coil #${s.coil || 'S/N'} | Colada: ${s.colada || '---'}`,
          sheetName: s.sheet_name || '---',
          peso: s.peso ?? null,
          mode: s.verification_mode || 'Verificación',
          observacion: s.observacion || null,
          tempCode: s.codigo_temporal_origen || null,
          syncStatus: isSynced ? 'synced' : 'pending',
          statusLabel: isSynced ? 'Sincronizado' : 'Pendiente sync',
        });
      }
    });

    const rolloItems = noLabelRolls.map((r) => ({
      uid: `nolabel-${r.id}`,
      kind: 'NO_LABEL',
      id: r.id,
      timestamp: r.matched_at || r.created_at,
      title: `Código ${r.codigo_temporal}`,
      subtitle: r.status === 'conciliado' ? 'Rollo temporal conciliado' : 'Rollo sin etiqueta en patio',
      sheetName: r.sheet_name || '---',
      sheet_name: r.sheet_name,
      raw: r,
      peso: r.peso_patio ?? null,
      mode: 'Modo 3',
      observacion: r.observacion || null,
      tempCode: r.codigo_temporal,
      syncStatus: r.status === 'conciliado' ? 'conciliado' : 'pendiente_rezago',
      statusLabel: r.status === 'conciliado' ? 'Conciliado' : 'Pendiente etiqueta',
    }));

    return [...Array.from(verifMap.values()), ...rolloItems].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [verifications, sessionHistory, noLabelRolls, queuedIds]);

  const stats = useMemo(() => {
    let verifiedCount = 0;
    let noLabelCount = 0;
    let withObsCount = 0;
    let pendingSyncCount = 0;

    for (const item of combinedItems) {
      if (item.kind === 'VERIFIED') {
        verifiedCount += 1;
        if (item.syncStatus === 'pending') pendingSyncCount += 1;
      } else {
        noLabelCount += 1;
      }
      if (item.observacion) withObsCount += 1;
    }

    return { verifiedCount, noLabelCount, withObsCount, pendingSyncCount };
  }, [combinedItems]);

  const filteredItems = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    return combinedItems.filter((item) => {
      if (typeFilter === 'VERIFIED' && item.kind !== 'VERIFIED') return false;
      if (typeFilter === 'NO_LABEL' && item.kind !== 'NO_LABEL') return false;
      if (typeFilter === 'WITH_OBS' && !item.observacion) return false;
      if (typeFilter === 'PENDING_SYNC' && item.syncStatus !== 'pending') return false;

      if (!term) return true;
      return (
        String(item.title || '').toLowerCase().includes(term) ||
        String(item.subtitle || '').toLowerCase().includes(term) ||
        String(item.sheetName || '').toLowerCase().includes(term) ||
        String(item.observacion || '').toLowerCase().includes(term) ||
        String(item.tempCode || '').toLowerCase().includes(term)
      );
    });
  }, [combinedItems, typeFilter, searchQuery]);

  const MAX_MODIFICATIONS = 10;

  const getModCount = (item) => {
    const dbCount = Number(item?.raw?.modification_count ?? item?.raw?.edit_count ?? 0);
    let localCount = 0;
    try {
      localCount = Number(localStorage.getItem(`mod_count_${item.id}`) || 0);
    } catch {}
    return Math.max(Number.isFinite(dbCount) ? dbCount : 0, Number.isFinite(localCount) ? localCount : 0);
  };

  const persistModCount = async (item, nextCount) => {
    try {
      localStorage.setItem(`mod_count_${item.id}`, String(nextCount));
    } catch {}
    if (item.kind === 'NO_LABEL') return;
    try {
      await supabase
        .from('registros_importacion')
        .update({ modification_count: nextCount })
        .eq('id', item.id);
    } catch {}
  };

  const handleEditRecord = (item) => {
    const count = getModCount(item);
    const isPrivilegedRole = ['admin', 'administrador', 'supervisor', 'digitador', 'verificador'].includes(
      String(user?.rol || '').toLowerCase().trim()
    );
    if (!isPrivilegedRole && count >= MAX_MODIFICATIONS) {
      setError(`Se agotaron las ${MAX_MODIFICATIONS} oportunidades de modificación para este registro.`);
      return;
    }

    if (item.kind === 'NO_LABEL') {
      setEditField1(String(item.raw?.colada ?? item.colada ?? '').trim());
      setEditField2(String(item.raw?.peso_patio ?? item.peso ?? '').trim());
    } else {
      setEditField1(String(item.raw?.colada ?? item.colada ?? '').trim());
      setEditField2(String(item.raw?.peso ?? item.peso ?? '').trim());
    }
    setEditReason('Corrección de captura');
    setEditModalItem(item);
  };

  const executeSaveEdit = async () => {
    const item = editModalItem;
    if (!item) return;

    const count = getModCount(item);

    if (item.kind === 'NO_LABEL') {
      const currentPeso = String(item.raw?.peso_patio ?? item.peso ?? '').trim();
      const trimmedColada = editField1.trim();
      const trimmedPeso = editField2.trim() || currentPeso;
      if (!trimmedColada && trimmedPeso === currentPeso) {
        setEditModalItem(null);
        return;
      }

      const nextCount = count + 1;
      try {
        // 1. Liberar matched_registro_id anterior si existía
        if (item.raw?.matched_registro_id) {
          const { data: prevRow } = await supabase
            .from('registros_importacion')
            .select('id, lote, coil, row_number, sheet_name, spreadsheet_id')
            .eq('id', item.raw.matched_registro_id)
            .maybeSingle();

          await supabase
            .from('registros_importacion')
            .update({
              is_verified: false,
              verified_by: null,
              verified_at: null,
              reserved_by: null,
              reserved_at: null,
              observacion: null,
              last_sync: null,
            })
            .eq('id', item.raw.matched_registro_id);

          if (prevRow) {
            sheetSyncService.addToQueue({
              ...prevRow,
              is_verified: false,
              verified_by: '',
              verified_at: '',
              observacion: '',
            });
          }
        }

        // 2. Buscar y apartar un nuevo lote disponible para la nueva colada
        let newMatchedId = null;
        let newMatchedRow = null;
        if (trimmedColada) {
          const { data: avail } = await supabase
            .from('registros_importacion')
            .select('*')
            .eq('sheet_name', item.raw?.sheet_name || item.calibre)
            .eq('colada', trimmedColada)
            .or('is_verified.is.null,is_verified.eq.false')
            .is('reserved_by', null)
            .order('row_number', { ascending: true, nullsFirst: false })
            .order('id', { ascending: true })
            .limit(1)
            .maybeSingle();

          if (avail) {
            const nowIso = new Date().toISOString();
            const opName = user?.nombre || String(operatorId || '');
            await supabase
              .from('registros_importacion')
              .update({
                is_verified: true,
                verified_by: opName,
                verified_at: nowIso,
                reserved_by: null,
                reserved_at: null,
              })
              .eq('id', avail.id);
            newMatchedId = avail.id;
            newMatchedRow = { ...avail, is_verified: true, verified_by: opName, verified_at: nowIso };
          }
        }

        // 3. Actualizar rollos_sin_etiqueta
        const { data: updData, error: updErr } = await supabase
          .from('rollos_sin_etiqueta')
          .update({
            peso_patio: trimmedPeso ? Number(trimmedPeso) : null,
            matched_registro_id: newMatchedId,
            status: newMatchedId ? 'conciliado' : 'pendiente',
          })
          .eq('id', item.id)
          .select('id');
        if (updErr) throw updErr;
        if (!updData || updData.length === 0) {
          throw new Error('No se pudo actualizar el registro en rollos_sin_etiqueta (0 filas).');
        }

        if (newMatchedRow) {
          sheetSyncService.addToQueue(newMatchedRow);
        }

        await persistModCount(item, nextCount);
        setEditModalItem(null);
        await fetchShiftData();
      } catch (err) {
        setError('Error al modificar registro: ' + err.message);
      }
      return;
    }

    const currentColada = String(item.raw?.colada || '').trim();
    const currentPeso = String(item.raw?.peso || '').trim();
    const reason = editReason.trim() || 'Corrección de captura';

    const trimmedColada = editField1.trim() || currentColada;
    const trimmedPeso = editField2.trim() || currentPeso;
    if (trimmedColada === currentColada && trimmedPeso === currentPeso) {
      setEditModalItem(null);
      return;
    }

    const nextCount = count + 1;
    try {
      const { data: updData, error: updErr } = await supabase
        .from('registros_importacion')
        .update({
          colada: trimmedColada,
          peso: trimmedPeso ? Number(trimmedPeso) : null,
          edited_by: user?.nombre || String(operatorId || ''),
          edit_reason: reason,
        })
        .eq('id', item.id)
        .select('id, lote, coil, colada, peso, row_number, sheet_name, spreadsheet_id, is_verified, verified_by, verified_at, observacion');
      if (updErr) throw updErr;
      if (!updData || updData.length === 0) {
        throw new Error('No se pudo actualizar el registro en registros_importacion (0 filas).');
      }
      if (!updData[0].row_number) {
        setError('El registro se guardó en base de datos, pero no tiene row_number asignado para sincronizar con Google Sheets.');
      } else {
        sheetSyncService.addToQueue({
          ...updData[0],
          is_verified: updData[0].is_verified ?? true,
        });
        if (typeof sheetSyncService.flushQueue === 'function') {
          const flushRes = await sheetSyncService.flushQueue();
          if (flushRes?.success === false) {
            setError('Error al sincronizar con Google Sheets: ' + (flushRes.error || 'Error desconocido'));
            return;
          }
        }
      }
      await persistModCount(item, nextCount);
      setEditModalItem(null);
      await fetchShiftData();
    } catch (err) {
      setError('Error al modificar registro: ' + err.message);
    }
  };

  const handleDeleteRecord = (item) => {
    const count = getModCount(item);
    const isPrivilegedRole = ['admin', 'administrador', 'supervisor', 'digitador', 'verificador'].includes(
      String(user?.rol || '').toLowerCase().trim()
    );
    if (!isPrivilegedRole && count >= MAX_MODIFICATIONS) {
      setError(`Se agotaron las ${MAX_MODIFICATIONS} oportunidades de modificación para este registro.`);
      return;
    }
    setDeleteConfirmItem(item);
  };

  const executeDeleteRecord = async () => {
    const item = deleteConfirmItem;
    if (!item) return;
    setDeleteConfirmItem(null);
    const count = getModCount(item);
    const nextCount = count + 1;
    try {
      if (item.kind === 'NO_LABEL') {
        sheetSyncService.removeFromQueue({
          id: item.id,
          codigo_temporal: item.tempCode || item.raw?.codigo_temporal,
        });
        if (item.raw?.matched_registro_id) {
          sheetSyncService.removeFromQueue({ id: item.raw.matched_registro_id });
          const { data: prevRow } = await supabase
            .from('registros_importacion')
            .select('id, lote, coil, row_number, sheet_name, spreadsheet_id')
            .eq('id', item.raw.matched_registro_id)
            .maybeSingle();

          await supabase
            .from('registros_importacion')
            .update({
              is_verified: false,
              verified_by: null,
              verified_at: null,
              reserved_by: null,
              reserved_at: null,
              observacion: null,
              last_sync: null,
            })
            .eq('id', item.raw.matched_registro_id);

          if (prevRow) {
            const uncheckPrevPayload = {
              ...prevRow,
              is_verified: false,
              verified_by: '',
              verified_at: '',
              observacion: '',
            };
            try {
              const { error: fnErr } = await supabase.functions.invoke('write-verification', {
                body: { records: [uncheckPrevPayload] },
              });
              if (fnErr) throw fnErr;
            } catch (syncErr) {
              sheetSyncService.addToQueue(uncheckPrevPayload);
              setError('Registro liberado en base de datos, pero falló la limpieza inmediata en Sheet (quedó en cola): ' + syncErr.message);
            }
          }
        } else {
          const resolvedSheetName = item.raw?.sheet_name || item.sheet_name || (item.sheetName !== '---' ? item.sheetName : null);
          const noLabelDeletePayload = {
            id: item.id,
            mode: 'NO_LABEL',
            sheet_name: resolvedSheetName,
            codigo_temporal: item.tempCode || item.raw?.codigo_temporal,
            is_verified: false,
            verified_by: '',
            verified_at: '',
            observacion: '',
          };
          if (resolvedSheetName) {
            console.log('[ShiftHistoryView] Limpiando baja NO_LABEL en Sheet:', noLabelDeletePayload);
            try {
              const { error: fnErr } = await supabase.functions.invoke('write-verification', {
                body: { records: [noLabelDeletePayload] },
              });
              if (fnErr) throw fnErr;
            } catch (syncErr) {
              sheetSyncService.addToQueue(noLabelDeletePayload);
              setError('Registro eliminado en base de datos, pero falló la limpieza inmediata en Sheet (quedó en cola): ' + syncErr.message);
            }
          }
        }
        const { data: delData, error: delErr } = await supabase
          .from('rollos_sin_etiqueta')
          .delete()
          .eq('id', item.id)
          .select('id');
        if (delErr) throw delErr;
        if (!delData || delData.length === 0) {
          const hasSheetData = Boolean(
            item.raw?.row_number ||
            item.raw?.sheet_name ||
            item.sheet_name ||
            item.calibre ||
            item.tempCode ||
            item.raw?.codigo_temporal
          );
          throw new Error(
            hasSheetData
              ? 'No se pudo eliminar el registro en rollos_sin_etiqueta (0 filas); se ejecutó la limpieza en el Sheet.'
              : 'No se pudo eliminar el registro en rollos_sin_etiqueta (0 filas).'
          );
        }
        setNoLabelRolls((prev) => prev.filter((r) => r.id !== item.id));
        window.dispatchEvent(new CustomEvent('metrics-refresh'));
      } else {
        sheetSyncService.removeFromQueue({ id: item.id });
        const { data: delData, error: delErr } = await supabase
          .from('registros_importacion')
          .update({
            is_verified: false,
            verified_by: null,
            verified_at: null,
            reserved_by: null,
            reserved_at: null,
            observacion: null,
            last_sync: null,
          })
          .eq('id', item.id)
          .select('id, lote, coil, row_number, sheet_name, spreadsheet_id');
        if (delErr) throw delErr;
        if (!delData || delData.length === 0) {
          throw new Error('No se pudo liberar el registro en registros_importacion (0 filas).');
        }
        setVerifications((prev) => prev.filter((r) => r.id !== item.id));
        const uncheckPayload = {
          id: delData[0].id,
          lote: delData[0].lote,
          coil: delData[0].coil,
          row_number: delData[0].row_number,
          sheet_name: delData[0].sheet_name,
          spreadsheet_id: delData[0].spreadsheet_id || localStorage.getItem('active_spreadsheet_id') || null,
          is_verified: false,
          verified_by: '',
          verified_at: '',
          observacion: '',
        };
        try {
          const { error: fnErr } = await supabase.functions.invoke('write-verification', {
            body: { records: [uncheckPayload] },
          });
          if (fnErr) throw fnErr;
        } catch {
          sheetSyncService.addToQueue(uncheckPayload);
        }
        window.dispatchEvent(new CustomEvent('metrics-refresh'));
      }
      await persistModCount(item, nextCount);
      await fetchShiftData();
    } catch (err) {
      setError('Error al liberar registro: ' + err.message);
    }
  };

  const [longPressItem, setLongPressItem] = useState(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState(null);
  const [editModalItem, setEditModalItem] = useState(null);
  const [editField1, setEditField1] = useState('');
  const [editField2, setEditField2] = useState('');
  const [editReason, setEditReason] = useState('Corrección de captura');
  const longPressTimerRef = useRef(null);
  const pointerStartRef = useRef({ x: 0, y: 0 });

  const startLongPress = (item) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(50);
        } catch {}
      }
      setLongPressItem(item);
    }, 550);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handlePointerMove = (e) => {
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    if (Math.hypot(dx, dy) > 12) {
      cancelLongPress();
    }
  };

  const handleManualFlush = async () => {
    setSyncingNow(true);
    try {
      await sheetSyncService.flushQueue();
      await fetchShiftData();
    } catch (err) {
      setError('Error al sincronizar pendientes: ' + err.message);
    } finally {
      setSyncingNow(false);
    }
  };

  const activeAssignedShift = assignedShifts.find(
    (s) => s.activo !== false && isShiftCurrentlyActive(s.hora_inicio, s.hora_fin)
  );

  return (
    <div className="space-y-5">
      {/* Encabezado del Turno del Usuario */}
      <div className="bg-slate-800/90 border border-slate-700 rounded-3xl p-4 sm:p-6 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Clock className="w-5 h-5 text-sky-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-black text-white uppercase tracking-wider">
              Historial de Mi Turno
            </h2>
            {activeAssignedShift ? (
              <span className="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 flex items-center gap-1">
                <CalendarClock className="w-3 h-3" />
                {activeAssignedShift.nombre} ({String(activeAssignedShift.hora_inicio).slice(0, 5)} - {String(activeAssignedShift.hora_fin).slice(0, 5)})
              </span>
            ) : assignedShifts.length > 0 ? (
              <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-300">
                Turno asignado: {assignedShifts[0].nombre}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-slate-400">
            Operario: <strong className="text-slate-200">{user?.nombre || 'Operador'}</strong> — Verificaciones, rollos sin etiqueta, observaciones y estado de sincronización.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="bg-slate-950 p-1 rounded-xl border border-slate-800 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTimeScope('SHIFT')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                timeScope === 'SHIFT'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              Turno Actual
            </button>
            <button
              type="button"
              onClick={() => setTimeScope('24h')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                timeScope === '24h'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              Últimas 24h
            </button>
          </div>

          <button
            type="button"
            onClick={fetchShiftData}
            disabled={loading}
            className="p-2.5 bg-slate-900 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
            title="Refrescar historial"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tarjetas resumen del turno */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3.5">
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase block">Verificados</span>
            <span className="text-xl sm:text-2xl font-black text-emerald-400">{stats.verifiedCount}</span>
          </div>
          <CheckCircle2 className="w-6 h-6 text-emerald-400/70" />
        </div>
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase block">Sin Etiqueta</span>
            <span className="text-xl sm:text-2xl font-black text-amber-400">{stats.noLabelCount}</span>
          </div>
          <Tag className="w-6 h-6 text-amber-400/70" />
        </div>
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase block">Observaciones</span>
            <span className="text-xl sm:text-2xl font-black text-sky-400">{stats.withObsCount}</span>
          </div>
          <MessageSquareWarning className="w-6 h-6 text-sky-400/70" />
        </div>
        <div className="bg-slate-800 border border-slate-700 rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase block">Pend. Sync</span>
            <span className="text-xl sm:text-2xl font-black text-yellow-400">{stats.pendingSyncCount}</span>
          </div>
          <UploadCloud className="w-6 h-6 text-yellow-400/70" />
        </div>
      </div>

      {/* Filtros y Buscador */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL', label: `Todos (${combinedItems.length})` },
            { id: 'VERIFIED', label: `Verificaciones (${stats.verifiedCount})` },
            { id: 'NO_LABEL', label: `Sin etiqueta (${stats.noLabelCount})` },
            { id: 'WITH_OBS', label: `Con observación (${stats.withObsCount})` },
            { id: 'PENDING_SYNC', label: `Pend. sync (${stats.pendingSyncCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-black tracking-wide transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                typeFilter === tab.id
                  ? 'bg-sky-500 text-slate-950 shadow-sm'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                setSearchQuery('');
              }
            }}
            placeholder="Filtrar lote, colada, coil, código..."
            className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-600 py-2 pl-9 pr-8 text-xs font-bold focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 transition"
          />
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-red-950/60 border border-red-500/50 text-red-200 text-xs px-4 py-3 rounded-xl flex items-center gap-2 font-bold">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Listado de Registros del Turno */}
      <div className="bg-slate-800 border border-slate-700 rounded-3xl shadow-xl">
        {loading && combinedItems.length === 0 ? (
          <div className="p-14 text-center flex flex-col items-center justify-center space-y-3">
            <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
              Consultando registros del turno...
            </span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-14 text-center space-y-2">
            <Layers className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-xs font-black text-slate-400 uppercase tracking-wider">
              No hay registros que coincidan con el filtro en este turno.
            </p>
          </div>
        ) : (
          <>
            {/* Vista Escritorio (Tabla con scroll cómodo y encabezado sticky) */}
            <div className="hidden md:block overflow-x-auto max-h-[62vh] overflow-y-auto rounded-3xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-950">
                  <tr className="border-b border-slate-700 text-[10px] font-black uppercase tracking-wider text-slate-400">
                    <th className="p-4">Hora</th>
                    <th className="p-4">Tipo / Modo</th>
                    <th className="p-4">Registro (Lote / Coil / Colada)</th>
                    <th className="p-4">Calibre</th>
                    <th className="p-4 text-right">Peso</th>
                    <th className="p-4">Observación</th>
                    <th className="p-4 text-right">Estado Sync</th>
                    <th className="p-4 text-right hidden md:table-cell">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700/50">
                  {filteredItems.map((item) => (
                    <tr key={item.uid} className="hover:bg-slate-900/40 transition">
                      <td className="p-4 font-mono text-slate-300 whitespace-nowrap">
                        {item.timestamp
                          ? new Date(item.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })
                          : '---'}
                      </td>
                      <td className="p-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider border ${
                            item.kind === 'NO_LABEL'
                              ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                              : 'bg-sky-950/60 border-sky-500/40 text-sky-300'
                          }`}
                        >
                          {item.mode}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="font-bold text-white">{item.title}</div>
                        <div className="text-[11px] text-slate-400">{item.subtitle}</div>
                        {item.tempCode && item.kind === 'VERIFIED' && (
                          <span className="inline-block mt-1 text-[10px] font-mono bg-amber-950/60 border border-amber-500/30 text-amber-300 px-1.5 py-0.5 rounded">
                            Origen: {item.tempCode}
                          </span>
                        )}
                      </td>
                      <td className="p-4 font-bold text-slate-300 whitespace-nowrap">
                        {item.sheetName}
                      </td>
                      <td className="p-4 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                        {item.peso !== null && item.peso !== undefined
                          ? `${parseFloat(item.peso).toLocaleString()} kg`
                          : '---'}
                      </td>
                      <td className="p-4">
                        {item.observacion ? (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-950/70 border border-amber-500/40 text-amber-200">
                            {item.observacion}
                          </span>
                        ) : (
                          <span className="text-slate-500 italic">Sin novedad</span>
                        )}
                      </td>
                      <td className="p-4 text-right whitespace-nowrap">
                        {item.syncStatus === 'synced' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            Sincronizado
                          </span>
                        )}
                        {item.syncStatus === 'pending' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-yellow-950/70 border border-yellow-500/40 text-yellow-300">
                            Pendiente sync
                          </span>
                        )}
                        {item.syncStatus === 'conciliado' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
                            Conciliado
                          </span>
                        )}
                        {item.syncStatus === 'pendiente_rezago' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-950/70 border border-amber-500/40 text-amber-300">
                            Pendiente Sync
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-right hidden md:table-cell whitespace-nowrap">
                        {(() => {
                          const isPrivilegedRole = ['admin', 'administrador', 'supervisor', 'digitador', 'verificador'].includes(
                            String(user?.rol || '').toLowerCase().trim()
                          );
                          const used = getModCount(item);
                          const exhausted = !isPrivilegedRole && used >= MAX_MODIFICATIONS;
                          return (
                            <div className="flex items-center justify-end gap-1.5">
                              {!isPrivilegedRole && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  {used}/{MAX_MODIFICATIONS}
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={exhausted}
                                onClick={() => handleEditRecord(item)}
                                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-sky-300 disabled:opacity-40 cursor-pointer"
                                title={exhausted ? 'Límite de 10 acciones alcanzado. Escala con Verificador o Supervisor.' : 'Editar lote o peso'}
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                disabled={exhausted}
                                onClick={() => handleDeleteRecord(item)}
                                className="px-2.5 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900/70 text-[10px] font-bold text-rose-300 disabled:opacity-40 cursor-pointer"
                                title={exhausted ? 'Límite de 10 acciones alcanzado. Escala con Verificador o Supervisor.' : 'Eliminar y liberar'}
                              >
                                Eliminar
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Vista Móvil / Android (Tarjetas legibles) */}
            <div className="md:hidden divide-y divide-slate-700/60 max-h-[65vh] overflow-y-auto">
              {filteredItems.map((item) => (
                <div
                  key={item.uid}
                  onTouchStart={(e) => {
                    const touch = e.touches?.[0];
                    if (touch) {
                      pointerStartRef.current = { x: touch.clientX, y: touch.clientY };
                    }
                    startLongPress(item);
                  }}
                  onTouchMove={(e) => {
                    const touch = e.touches?.[0];
                    if (!touch) return;
                    const dx = touch.clientX - pointerStartRef.current.x;
                    const dy = touch.clientY - pointerStartRef.current.y;
                    if (Math.hypot(dx, dy) > 12) {
                      cancelLongPress();
                    }
                  }}
                  onTouchEnd={cancelLongPress}
                  onTouchCancel={cancelLongPress}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ WebkitTouchCallout: 'none' }}
                  className="p-4 space-y-2 select-none touch-pan-y"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-white text-sm">{item.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase border ${
                            item.kind === 'NO_LABEL'
                              ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                              : 'bg-sky-950/60 border-sky-500/40 text-sky-300'
                          }`}
                        >
                          {item.mode}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{item.subtitle}</p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {item.timestamp
                        ? new Date(item.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '---'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 font-bold">
                      {item.sheetName} •{' '}
                      <strong className="text-emerald-400 font-mono">
                        {item.peso !== null && item.peso !== undefined
                          ? `${parseFloat(item.peso).toLocaleString()} kg`
                          : '---'}
                      </strong>
                    </span>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                        item.syncStatus === 'synced' || item.syncStatus === 'conciliado'
                          ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      {item.statusLabel}
                    </span>
                  </div>

                  {item.observacion && (
                    <div className="text-[11px] font-bold text-amber-200 bg-amber-950/60 border border-amber-500/30 px-2.5 py-1 rounded-lg inline-block">
                      Obs: {item.observacion}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {deleteConfirmItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex justify-center items-center p-6 overflow-y-auto">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5 my-auto">
            <div className="text-center space-y-2">
              <h3 className="text-lg font-black text-white uppercase tracking-wide">
                ¿Confirmar eliminación?
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Se eliminará <strong>{deleteConfirmItem.title}</strong> y se liberará el registro en Supabase y Google Sheets.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setDeleteConfirmItem(null)}
                className="flex-1 py-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-black uppercase cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeDeleteRecord}
                className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black uppercase cursor-pointer"
              >
                Confirmar eliminación
              </button>
            </div>
          </div>
        </div>
      )}

      {longPressItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-5 w-full max-w-sm space-y-4 shadow-2xl">
            <h3 className="text-sm font-black text-white uppercase tracking-wider">
              Acción sobre Registro
            </h3>
            <p className="text-xs text-slate-300">
              {longPressItem.title} · Usadas: {getModCount(longPressItem)}/{MAX_MODIFICATIONS}
            </p>
            {getModCount(longPressItem) >= MAX_MODIFICATIONS ? (
              <p className="text-xs text-amber-200 bg-amber-950/50 border border-amber-500/40 p-3 rounded-xl font-bold">
                Se alcanzó el límite de 10 acciones. Escala con un Verificador o Supervisor.
              </p>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = longPressItem;
                    setLongPressItem(null);
                    handleEditRecord(target);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black uppercase cursor-pointer"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = longPressItem;
                    setLongPressItem(null);
                    handleDeleteRecord(target);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black uppercase cursor-pointer"
                >
                  Eliminar
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setLongPressItem(null)}
              className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
      {editModalItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-800 border border-slate-700 rounded-3xl p-5 space-y-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Editar Registro
              </p>
              <p className="text-sm font-black text-white mt-0.5">
                {editModalItem.kind === 'NO_LABEL' ? 'Rollo Sin Etiqueta' : `Lote ${editModalItem.lote ?? editModalItem.raw?.lote ?? 'S/N'}`}
              </p>
            </div>

            <div className="space-y-3">
              {editModalItem.kind !== 'NO_LABEL' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Colada
                  </label>
                  <input
                    type="text"
                    value={editField1}
                    onChange={(e) => setEditField1(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  {editModalItem.kind === 'NO_LABEL' ? 'Peso Patio KG' : 'Peso KG'}
                </label>
                <input
                  type="number"
                  value={editField2}
                  onChange={(e) => setEditField2(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                />
              </div>

              {editModalItem.kind !== 'NO_LABEL' && (
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Motivo de la modificación
                  </label>
                  <input
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-500"
                  />
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditModalItem(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold uppercase cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeSaveEdit}
                className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black uppercase cursor-pointer"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
