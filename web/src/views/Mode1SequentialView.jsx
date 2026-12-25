import React, { useState, useEffect, useRef } from 'react';
import { supabase, releaseOperatorReservations } from '../services/supabase';
import { useAuth } from '../context/AuthContext';
import { sheetSyncService } from '../services/sheetSyncService';
import ObservationSelector from '../components/ObservationSelector';
import { CheckCircle, Barcode, AlertTriangle } from 'lucide-react';

export default function Mode1SequentialView({ selectedDiam, onVerifySuccess }) {
  const { user, operatorId } = useAuth();
  const [currentCoil, setCurrentCoil] = useState(null);
  const [upcomingRolls, setUpcomingRolls] = useState([]);
  const [observacion, setObservacion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  const currentCoilRef = useRef(currentCoil);
  const isClaimingRef = useRef(false);

  useEffect(() => {
    currentCoilRef.current = currentCoil;
  }, [currentCoil]);

  // Cargar siguiente bobina al cambiar de diámetro
  useEffect(() => {
    if (selectedDiam) {
      claimNextCoil(true);
    } else {
      setCurrentCoil(null);
      setUpcomingRolls([]);
    }
    setError('');
  }, [selectedDiam]);

  // Suscribirse a cambios en tiempo real en Supabase
  useEffect(() => {
    if (!selectedDiam) return;

    const channel = supabase
      .channel(`mode1_realtime_${selectedDiam}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'registros_importacion',
        },
        (payload) => {
          if (payload.eventType === 'UPDATE') {
            const updated = payload.new;
            if (updated.sheet_name === selectedDiam && updated.is_verified) {
              // Si la bobina en pantalla fue verificada externamente, solicitar siguiente
              if (currentCoilRef.current && updated.id === currentCoilRef.current.id) {
                claimNextCoil(false);
              }
              // Quitar de la vista previa de próximas
              setUpcomingRolls((prev) => prev.filter((c) => c.id !== updated.id));
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedDiam]);

  // Reclamar la siguiente bobina mediante la RPC atómica del servidor
  const claimNextCoil = async (showLoading = true) => {
    if (!selectedDiam || !user?.id) return;

    // Evitar ejecuciones simultáneas / dobles llamadas consecutivas en montaje
    if (isClaimingRef.current) {
      console.log('claimNextCoil ya en progreso, ignorando llamada redundante.');
      return;
    }
    isClaimingRef.current = true;

    if (showLoading) setLoading(true);
    setError('');

    try {
      const opKey = operatorId || user.id.toString();
      await releaseOperatorReservations(opKey);

      let { data, error } = await supabase.rpc('claim_next_coil_atomic', {
        p_operator_id: user.id.toString(),
        p_sheet_name: selectedDiam
      });

      if (
        error &&
        (error.code === '23505' ||
          String(error.message || '').includes('idx_one_active_reservation_per_operator'))
      ) {
        await releaseOperatorReservations(opKey);
        const retryRes = await supabase.rpc('claim_next_coil_atomic', {
          p_operator_id: user.id.toString(),
          p_sheet_name: selectedDiam
        });
        data = retryRes.data;
        error = retryRes.error;
      }

      if (error) {
        console.error("Error al reclamar bobina atómica:", error);
        setError("Error al apartar rollo: " + error.message);
        return;
      }

      const coil = data && data.length > 0 ? data[0] : (data && typeof data === 'object' && data.id ? data : null);
      setCurrentCoil(coil);
      setObservacion(coil?.observacion || null);
      await fetchUpcomingRolls(coil?.id);
    } catch (err) {
      console.error('Error claiming coil atomic:', err.message);
      setError('No se pudo apartar el rollo en el servidor.');
    } finally {
      isClaimingRef.current = false;
      if (showLoading) setLoading(false);
    }
  };

  // Cargar visualización de próximas bobinas disponibles en cola (estrictamente no reservadas y no verificadas)
  const fetchUpcomingRolls = async (excludeId) => {
    if (!selectedDiam) return;
    try {
      let query = supabase
        .from('registros_importacion')
        .select('*')
        .eq('sheet_name', selectedDiam)
        .eq('is_verified', false)
        .is('reserved_by', null)
        .order('lote', { ascending: true })
        .limit(10);

      if (excludeId) {
        query = query.neq('id', excludeId);
      }

      const { data } = await query;
      if (data) {
        // Doble validación de seguridad: excluir absolutamente cualquier bobina verificada o reservada
        setUpcomingRolls(data.filter((r) => r.is_verified === false && r.reserved_by === null));
      }
    } catch (e) {
      console.warn('Error refrescando próximas bobinas en cola:', e);
    }
  };

  const handleVerify = async () => {
    if (!currentCoil) return;
    setConfirming(true);
    setError('');

    const targetCoil = { ...currentCoil };
    const targetId = targetCoil.id;
    const verifyTimestamp = new Date().toISOString();
    const operatorName = user?.nombre || 'Operador';

    // Feedback táctil
    if (navigator.vibrate) {
      try {
        navigator.vibrate(100);
      } catch (e) {}
    }

    try {
      // 1. UPDATE de verificación en Supabase liberando la reserva
      const cleanObs = observacion && String(observacion).trim() !== '' ? observacion : null;
      const updatePayload = {
        is_verified: true,
        verified_at: verifyTimestamp,
        verified_by: operatorName,
        verification_mode: 'Modo 1',
        observacion: cleanObs,
        reserved_by: null,
        updated_at: verifyTimestamp,
      };

      let { error: updateError } = await supabase
        .from('registros_importacion')
        .update(updatePayload)
        .eq('id', targetId);

      // Fallback si la columna verification_mode aún no existe en la base de datos
      if (updateError && (updateError.code === 'PGRST204' || updateError.message?.includes('verification_mode'))) {
        delete updatePayload.verification_mode;
        const { error: fallbackErr } = await supabase
          .from('registros_importacion')
          .update(updatePayload)
          .eq('id', targetId);
        updateError = fallbackErr;
      }

      if (updateError) {
        console.error('Error al actualizar bobina en Supabase:', updateError);
        alert('Error al guardar verificación: ' + updateError.message);
        return;
      }

      // 2. Registro verificado para cola de sincronización de Sheets y Dashboard
      const verifiedRecord = {
        ...targetCoil,
        is_verified: true,
        verified_at: verifyTimestamp,
        verified_by: operatorName,
        verification_mode: 'Modo 1',
        observacion: cleanObs,
        sheet_name: targetCoil.sheet_name || selectedDiam,
        spreadsheet_id: targetCoil.spreadsheet_id,
      };

      sheetSyncService.addToQueue(verifiedRecord);
      sheetSyncService.flushQueue().catch(() => {});
      setObservacion(null);

      if (onVerifySuccess) {
        onVerifySuccess(verifiedRecord);
      }

      // 3. Forzar INMEDIATAMENTE la búsqueda del siguiente disponible sin depender de realtime
      await claimNextCoil(false);
      await fetchUpcomingRolls(null);
    } catch (err) {
      console.error('Error en confirmación:', err.message);
      alert('Error al guardar verificación: ' + err.message);
      await claimNextCoil(true);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Alert notifications */}
      {error && (
        <div className="bg-red-950/60 border border-red-500/50 text-red-200 text-sm px-4 py-3 rounded-xl text-center font-bold tracking-wide animate-pulse">
          {error}
        </div>
      )}

      {/* Pending Roll Layout */}
      <div className="flex-1 flex flex-col justify-center">
        {loading && !currentCoil ? (
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-12 text-center flex flex-col items-center justify-center space-y-4">
            <div className="w-12 h-12 border-4 border-slate-600 border-t-emerald-500 rounded-full animate-spin"></div>
            <p className="text-slate-400 font-bold tracking-wide">Cargando cola de rollos...</p>
          </div>
        ) : currentCoil ? (
          <div className="bg-slate-800 rounded-3xl border-2 border-emerald-500/35 hover:border-emerald-500/50 transition-all duration-350 shadow-2xl overflow-hidden flex flex-col">
            {/* Lote Code */}
            <div className="bg-slate-950 p-6 border-b border-slate-800 flex justify-between items-center">
              <div>
                <span className="text-[10px] font-black tracking-widest text-emerald-400 block uppercase">
                  LOTE SIGUIENTE EN COLA
                </span>
                <span className="text-3xl font-black tracking-wider text-white">
                  {currentCoil.lote}
                </span>
              </div>
              <Barcode className="w-10 h-10 text-slate-600" />
            </div>

            {/* Data Specifications Grid */}
            <div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-800/40">
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider block">COIL / ROLLO</span>
                <span className="text-base font-bold text-slate-200">{currentCoil.coil || 'S/N'}</span>
              </div>
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider block">SAE / MAT.</span>
                <span className="text-base font-bold text-slate-200">{currentCoil.sae || 'EST.'}</span>
              </div>
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider block">PESO (KG)</span>
                <span className="text-base font-bold text-slate-200">
                  {currentCoil.peso ? parseFloat(currentCoil.peso).toLocaleString() : '0.00'}
                </span>
              </div>
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-slate-400 tracking-wider block">SKU</span>
                <span className="text-xs font-mono font-bold text-slate-400">{currentCoil.sku || '---'}</span>
              </div>
            </div>

            {/* Selector de Observaciones de Patio */}
            <div className="px-3 py-2 bg-slate-900/60 border-t border-slate-800/80">
              <ObservationSelector
                value={observacion}
                onChange={setObservacion}
                disabled={confirming}
              />
            </div>

            {/* Green Quick Confirm button */}
            <div className="p-3 bg-slate-950 border-t border-slate-800">
              <button
                type="button"
                onClick={handleVerify}
                disabled={confirming}
                className={`w-full py-3 rounded-xl text-sm font-black tracking-widest text-slate-900 bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 transition duration-150 flex items-center justify-center space-x-2 shadow-lg shadow-emerald-500/20 cursor-pointer ${
                  confirming ? 'opacity-50 pointer-events-none' : ''
                }`}
              >
                {confirming ? (
                  <div className="w-6 h-6 border-3 border-slate-900 border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  <>
                    <CheckCircle className="w-6 h-6 text-slate-900" />
                    <span>CONFIRMAR TOMA DE MATERIAL</span>
                  </>
                )}
              </button>
            </div>

            {/* Próximas bobinas en cola secuencial con scroll táctil */}
            {upcomingRolls.length > 0 && (
              <div className="mt-4 bg-slate-950/60 rounded-2xl border border-slate-800 p-4">
                <div className="text-[10px] font-black tracking-widest text-slate-400 uppercase mb-2 flex justify-between items-center">
                  <span>PRÓXIMAS EN COLA ({upcomingRolls.length})</span>
                  <span className="text-[9px] text-slate-500 font-mono">Orden secuencial</span>
                </div>
                <div
                  className="divide-y divide-slate-800/60 max-h-48 md:max-h-72 overflow-y-auto touch-pan-y"
                  style={{
                    overflowY: 'auto',
                    touchAction: 'pan-y',
                    WebkitOverflowScrolling: 'touch',
                  }}
                >
                  {upcomingRolls.map((roll, idx) => (
                    <div key={roll.id} className="py-2.5 px-1 flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2">
                        <span className="text-slate-500 font-mono text-[10px]">+{idx + 1}</span>
                        <span className="font-bold text-slate-200">Lote: {roll.lote}</span>
                        {roll.colada && (
                          <span className="text-[9px] bg-slate-900 border border-slate-800 text-slate-400 px-1.5 py-0.5 rounded">
                            Col: {roll.colada}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-400 font-mono text-[11px]">
                        {roll.peso ? `${parseFloat(roll.peso).toLocaleString()} KG` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-slate-800 rounded-3xl border border-slate-700 p-12 text-center flex flex-col items-center justify-center space-y-4">
            <div className="w-16 h-16 bg-slate-900 border border-slate-700 rounded-full flex items-center justify-center shadow-inner">
              <CheckCircle className="w-8 h-8 text-emerald-500" />
            </div>
            <h3 className="text-xl font-bold text-white">SIN PENDIENTES</h3>
            <p className="text-sm text-slate-400 max-w-xs mx-auto leading-relaxed">
              Todas las tomas de diámetro seleccionado ({selectedDiam} MM) han sido confirmadas.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
