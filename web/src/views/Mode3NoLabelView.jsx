import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../services/supabase';
import { sheetSyncService } from '../services/sheetSyncService';
import ReconciliationModal from './ReconciliationModal';
import ObservationSelector from '../components/ObservationSelector';
import {
  Tag,
  Scale,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Clock,
  RotateCcw,
  Layers,
  Hash,
  User,
  Barcode
} from 'lucide-react';

export default function Mode3NoLabelView({ selectedDiam, user, onCreatedSuccess }) {
  const [pesoPatio, setPesoPatio] = useState('');
  const [observacion, setObservacion] = useState(null);
  const [lastGenerated, setLastGenerated] = useState(null);
  const [recentPending, setRecentPending] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const [isReconcileOpen, setIsReconcileOpen] = useState(false);

  const pesoInputRef = useRef(null);

  // Cargar rollos temporales pendientes para el calibre seleccionado
  const fetchRecentPending = async () => {
    if (!selectedDiam) {
      setRecentPending([]);
      return;
    }
    setLoadingList(true);
    try {
      const { data, error: qErr } = await supabase
        .from('rollos_sin_etiqueta')
        .select('*')
        .eq('sheet_name', selectedDiam)
        .eq('status', 'pendiente')
        .order('created_at', { ascending: false })
        .limit(5);

      if (qErr) {
        console.warn('Error consultando rollos sin etiqueta:', qErr);
      } else {
        setRecentPending(data || []);
      }
    } catch (err) {
      console.warn('ExcepciÃ³n al cargar rollos sin etiqueta:', err);
    } finally {
      setLoadingList(false);
    }
  };

  // Efecto al cambiar calibre
  useEffect(() => {
    setLastGenerated(null);
    setError('');
    setPesoPatio('');
    setObservacion(null);
    fetchRecentPending();
  }, [selectedDiam]);

  // SuscripciÃ³n Realtime para actualizar la lista de pendientes automÃ¡ticamente
  useEffect(() => {
    if (!selectedDiam) return;

    const channel = supabase
      .channel(`mode3_realtime_${selectedDiam}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'rollos_sin_etiqueta',
        },
        () => {
          fetchRecentPending();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedDiam]);

  // AcciÃ³n Principal: GENERAR CÃ“DIGO TEMPORAL
  const handleGenerateCode = async (e) => {
  const handleEditPendingRoll = async (item) => {
    const currentPeso = item.peso_patio !== null && item.peso_patio !== undefined ? String(item.peso_patio) : '';
    const newPeso = window.prompt(`Editar Peso Patio (kg) para ${item.codigo_temporal}:`, currentPeso);
    if (newPeso === null) return;
    const parsed = newPeso.trim() ? parseFloat(newPeso.trim()) : null;
    try {
      const { error: updErr } = await supabase
        .from('rollos_sin_etiqueta')
        .update({ peso_patio: Number.isFinite(parsed) ? parsed : null })
        .eq('id', item.id);
      if (updErr) throw updErr;
      window.dispatchEvent(new CustomEvent('metrics-refresh'));
      await fetchRecentPending();
    } catch (err) {
      setError('Error al editar rollo sin etiqueta: ' + err.message);
    }
  };

  const handleDeletePendingRoll = async (item) => {
    if (!window.confirm(`Â¿Eliminar el registro ${item.codigo_temporal}?`)) return;
    try {
      const { error: delErr } = await supabase
        .from('rollos_sin_etiqueta')
        .delete()
        .eq('id', item.id);
      if (delErr) throw delErr;
      window.dispatchEvent(new CustomEvent('metrics-refresh'));
      await fetchRecentPending();
    } catch (err) {
      setError('Error al eliminar rollo sin etiqueta: ' + err.message);
    }
  };

    if (e) e.preventDefault();

    if (!selectedDiam) {
      setError('Por favor, selecciona un calibre activo primero.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const operatorName =
        user?.nombre || user?.username || user?.id || 'Operario';

      const parsedPeso = pesoPatio && !isNaN(parseFloat(pesoPatio))
        ? parseFloat(pesoPatio)
        : null;

      const cleanObs = observacion && String(observacion).trim() !== '' ? observacion : null;

      const { data, error: rpcError } = await supabase.rpc('generar_codigo_temporal_bobina', {
        p_sheet_name: selectedDiam,
        p_operator_id: operatorName,
        p_peso: parsedPeso
      });

      if (rpcError) {
        console.error('Error en RPC generar_codigo_temporal_bobina:', rpcError);
        setError('Error al generar cÃ³digo temporal: ' + (rpcError.message || 'Error del servidor'));
        return;
      }

      // Supabase devuelve el objeto generado (o array con 1 elemento si cambiara el tipo)
      let newRoll = Array.isArray(data) ? data[0] : data;

      if (!newRoll || !newRoll.codigo_temporal) {
        setError('No se recibiÃ³ la confirmaciÃ³n del cÃ³digo desde el servidor.');
        return;
      }

      // Normalizar cÃ³digo temporal corto: S-DA-001 para drawing, S-[medida]-001 para calibres
      const measureTag = String(selectedDiam || '').toLowerCase().includes('drawing')
        ? 'DA'
        : (String(selectedDiam || '').match(/(\d+)/)?.[1] || '00');
      const seqMatch = String(newRoll.codigo_temporal || '').match(/(\d+)$/);
      const seqNum = seqMatch ? seqMatch[1].padStart(3, '0') : '001';
      const shortCode = `S-${measureTag}-${seqNum}`;
      if (shortCode !== newRoll.codigo_temporal) {
        try {
          await supabase
            .from('rollos_sin_etiqueta')
            .update({ codigo_temporal: shortCode })
            .eq('id', newRoll.id);
          newRoll = { ...newRoll, codigo_temporal: shortCode };
        } catch {}
      }

      // Guardar observaciÃ³n inmediatamente sobre el registro reciÃ©n creado cuando no sea null
      if (cleanObs !== null && newRoll.id) {
        const { data: updatedRoll, error: obsError } = await supabase
          .from('rollos_sin_etiqueta')
          .update({ observacion: cleanObs })
          .eq('id', newRoll.id)
          .select()
          .single();

        if (obsError) {
          console.warn('Aviso guardando observaciÃ³n en rollos_sin_etiqueta:', obsError.message);
        } else if (updatedRoll) {
          newRoll = updatedRoll;
        }
      }

      // Guardar el registro retornado
      // Disparar sync al bloque lateral de Google Sheets y refrescar mÃ©tricas
      sheetSyncService.addToQueue({
        ...newRoll,
        mode: 'NO_LABEL',
        sheet_name: selectedDiam,
        observacion: cleanObs,
        is_verified: true,
      });
      window.dispatchEvent(new CustomEvent('metrics-refresh'));

      setLastGenerated(newRoll);
      setPesoPatio('');
      setObservacion(null);

      // VibraciÃ³n hÃ¡ptica en dispositivos compatibles
      if (navigator.vibrate) {
        try {
          navigator.vibrate([50, 50, 50]);
        } catch (vErr) {
          // Ignorar si el navegador no permite vibraciÃ³n
        }
      }

      // Recargar lista de pendientes
      await fetchRecentPending();

      if (onCreatedSuccess) {
        onCreatedSuccess(newRoll);
      }
    } catch (err) {
      console.error('ExcepciÃ³n al generar cÃ³digo temporal:', err);
      setError('Error de conexiÃ³n o fallo interno al generar cÃ³digo.');
    } finally {
      setLoading(false);
    }
  };

  // Reiniciar para registrar siguiente bobina
  const handleResetForNext = () => {
    setLastGenerated(null);
    setError('');
    setPesoPatio('');
    setObservacion(null);
    setTimeout(() => {
      pesoInputRef.current?.focus();
    }, 100);
  };

  return (
    <div className="space-y-6">
      {/* TARJETA DESTACADA: CÃ“DIGO GENERADO RECIENTEMENTE (ALTO IMPACTO PATIO) */}
      {lastGenerated ? (
        <div className="bg-gradient-to-b from-amber-950/60 to-slate-900 border-2 border-amber-500/80 rounded-3xl p-6 sm:p-8 shadow-2xl shadow-amber-950/40 text-center space-y-6 animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-center space-x-2">
            <span className="w-3 h-3 rounded-full bg-amber-400 animate-ping"></span>
            <span className="text-xs font-black text-amber-400 uppercase tracking-widest">
              CÃ“DIGO TEMPORAL ASIGNADO
            </span>
          </div>

          {/* CÃ“DIGO GIGANTE */}
          <div className="py-2">
            <span className="text-5xl sm:text-7xl font-black font-mono tracking-widest text-amber-300 drop-shadow-[0_0_25px_rgba(245,158,11,0.35)] block select-all">
              {lastGenerated.codigo_temporal}
            </span>
          </div>

          {/* SUBTÃTULO OPERATIVO */}
          <div className="bg-amber-900/40 border border-amber-500/40 rounded-2xl py-3 px-4 max-w-lg mx-auto">
            <p className="text-xs sm:text-sm font-black text-amber-200 uppercase tracking-wide">
              âœï¸ Marca el rollo fÃ­sico con este cÃ³digo usando tiza o marcador industrial
            </p>
          </div>

          {/* DETALLES DEL ROLLO */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-lg mx-auto text-left">
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Calibre</span>
              <span className="text-sm font-black text-white">{lastGenerated.sheet_name}</span>
            </div>
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Peso BÃ¡scula</span>
              <span className="text-sm font-black text-emerald-400">
                {lastGenerated.peso_patio ? `${Number(lastGenerated.peso_patio).toLocaleString()} kg` : 'Sin pesar'}
              </span>
            </div>
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 col-span-2 sm:col-span-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase block">Operario</span>
              <span className="text-sm font-black text-sky-400 truncate block">
                {lastGenerated.created_by || 'Operador'}
              </span>
            </div>
            {lastGenerated.observacion && (
              <div className="bg-amber-950/60 border border-amber-500/40 rounded-xl p-3 col-span-2 sm:col-span-3">
                <span className="text-[10px] font-bold text-amber-400 uppercase block">ObservaciÃ³n</span>
                <span className="text-sm font-black text-amber-200">{lastGenerated.observacion}</span>
              </div>
            )}
          </div>

          {/* BOTÃ“N REGISTRAR SIGUIENTE ROLLO */}
          <div className="pt-2">
            <button
              type="button"
              onClick={handleResetForNext}
              className="w-full sm:w-auto px-8 py-4 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-sm uppercase tracking-wider rounded-2xl shadow-xl shadow-amber-500/20 transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 cursor-pointer flex items-center justify-center space-x-2 mx-auto"
            >
              <RotateCcw className="w-5 h-5" />
              <span>REGISTRAR SIGUIENTE ROLLO</span>
            </button>
          </div>
        </div>
      ) : (
        /* FORMULARIO DE GENERACIÃ“N */
        <form
          onSubmit={handleGenerateCode}
          className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 sm:p-6 shadow-xl space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center space-x-2">
              <Tag className="w-5 h-5 text-amber-400" />
              <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-wider">
                RecepciÃ³n de Rollos sin Etiqueta / Rezagos
              </h3>
            </div>
            <span className="text-[10px] text-slate-400 font-bold bg-slate-800/80 px-2.5 py-1 rounded-lg border border-slate-700/60 self-start sm:self-auto">
              Calibre Activo: <strong className="text-amber-400">{selectedDiam || '---'}</strong>
            </span>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-[10px] font-black text-slate-400 tracking-wider uppercase">
                Peso en BÃ¡scula / GrÃºa (Opcional - kg)
              </label>
              <div className="relative">
                <input
                  ref={pesoInputRef}
                  type="number"
                  step="any"
                  value={pesoPatio}
                  onChange={(e) => setPesoPatio(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && pesoPatio) {
                      e.preventDefault();
                      setPesoPatio('');
                    }
                  }}
                  placeholder="Ej. 1850.5 (dejar vacÃ­o si no se pesÃ³ aÃºn)"
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-600 p-3.5 pl-11 font-bold text-sm focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 transition"
                  disabled={loading}
                />
                <Scale className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                Si cuentas con bÃ¡scula o celda de carga en grÃºa, registra el peso para facilitar la conciliaciÃ³n posterior.
              </p>
            </div>

            <ObservationSelector
              value={observacion}
              onChange={setObservacion}
              disabled={loading}
            />

            {/* BOTÃ“N PRINCIPAL */}
            <button
              type="submit"
              disabled={loading || !selectedDiam}
              className="w-full py-4 px-6 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs sm:text-sm uppercase tracking-widest rounded-xl shadow-lg shadow-amber-500/20 transition flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            >
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-slate-950" />
                  <span>GENERANDO CORRELATIVO...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5 text-slate-950" />
                  <span>GENERAR CÃ“DIGO TEMPORAL</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* MENSAJE DE ERROR */}
      {error && (
        <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs sm:text-sm px-4 py-3.5 rounded-xl text-center font-bold tracking-wide flex items-center justify-center space-x-2 animate-pulse shadow-lg">
          <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

    </div>
  );
}
