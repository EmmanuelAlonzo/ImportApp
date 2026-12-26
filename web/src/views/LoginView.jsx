import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../services/supabase';
import Keypad from '../components/Keypad';
import { isObviousPin } from '../utils/pinValidation';
import { Lock, User as UserIcon, AlertTriangle, ShieldAlert, KeyRound, Loader2, CheckCircle2 } from 'lucide-react';

export default function LoginView() {
  const { login, forceSessionOverride, completeLoginAfterPinReset, sessionKickedMessage } = useAuth();
  const [sessionNotice, setSessionNotice] = useState(() => {
    try {
      const msg = sessionStorage.getItem('importapp_session_notice');
      if (msg) {
        sessionStorage.removeItem('importapp_session_notice');
        return msg;
      }
    } catch {}
    return '';
  });
  const [users, setUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [activeKey, setActiveKey] = useState(null);
  const keyFeedbackTimerRef = useRef(null);

  // Estados para control de sesión única
  const [sessionConflictUser, setSessionConflictUser] = useState(null);
  const [forcingOverride, setForcingOverride] = useState(false);

  // Estados para reseteo obligatorio de PIN
  const [showPinResetModal, setShowPinResetModal] = useState(false);
  const [pendingResetUser, setPendingResetUser] = useState(null);
  const [resetEmail, setResetEmail] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinResetError, setPinResetError] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  useEffect(() => {
    fetchUsers();
    return () => {
      if (keyFeedbackTimerRef.current) {
        clearTimeout(keyFeedbackTimerRef.current);
      }
    };
  }, []);

  const flashKeypadKey = (keySymbol) => {
    setActiveKey(keySymbol);
    if (keyFeedbackTimerRef.current) {
      clearTimeout(keyFeedbackTimerRef.current);
    }
    keyFeedbackTimerRef.current = setTimeout(() => {
      setActiveKey(null);
    }, 140);
  };

  // Estados para recuperación de PIN vía correo (Brevo)
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotStep, setForgotStep] = useState(1); // 1: enviar, 2: sin correo, 3: código + nuevo PIN
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotPinLength, setForgotPinLength] = useState(4);
  const [forgotNewPin, setForgotNewPin] = useState('');
  const [forgotConfirmPin, setForgotConfirmPin] = useState('');

  const expectedPinLength =
    users.find((u) => String(u.id) === String(selectedUser))?.pin_length === 6 ? 6 : 4;

  const handleSendResetCode = async () => {
    setForgotLoading(true);
    setForgotError('');
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('send-pin-reset', {
        body: { user_id: selectedUser },
      });
      if (fnErr) throw fnErr;
      if (data?.no_email) {
        setForgotStep(2);
      } else if (data?.ok) {
        setForgotStep(3);
      } else {
        throw new Error(data?.message || 'No se pudo enviar el código.');
      }
    } catch (err) {
      setForgotError(err?.message || 'Error al solicitar código.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleConfirmResetWithCode = async (e) => {
    e.preventDefault();
    setForgotError('');
    if (forgotCode.trim().length !== 6) {
      setForgotError('Ingresa el código de 6 dígitos.');
      return;
    }
    if (forgotNewPin.length !== forgotPinLength) {
      setForgotError(`El nuevo PIN debe tener ${forgotPinLength} dígitos.`);
      return;
    }
    if (forgotNewPin !== forgotConfirmPin) {
      setForgotError('Los PINs no coinciden.');
      return;
    }
    if (isObviousPin(forgotNewPin)) {
      setForgotError('Elige un PIN más seguro (no uses secuencias ni dígitos repetidos).');
      return;
    }
    setForgotLoading(true);
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('reset_pin_with_code', {
        p_user_id: String(selectedUser),
        p_code: forgotCode.trim(),
        p_new_pin: forgotNewPin,
        p_pin_length: forgotPinLength,
      });

      if (!rpcErr && rpcData) {
        if (!rpcData.ok) {
          throw new Error(rpcData.message || 'Código inválido o expirado.');
        }
      } else {
        const nowIso = new Date().toISOString();
        const { data: codeRow, error: codeErr } = await supabase
          .from('pin_reset_codes')
          .select('id, expires_at, used')
          .eq('user_id', selectedUser)
          .eq('code', forgotCode.trim())
          .eq('used', false)
          .gt('expires_at', nowIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (codeErr) {
          throw new Error(`Error al validar código (${codeErr.code || 'RLS'}): ${codeErr.message}`);
        }
        if (!codeRow) {
          throw new Error('Código inválido o expirado.');
        }

        const { error: updErr } = await supabase
          .from('usuarios_app')
          .update({
            pin: forgotNewPin,
            pin_length: forgotPinLength,
            require_onboarding: false,
          })
          .eq('id', selectedUser);
        if (updErr) throw updErr;

        await supabase
          .from('pin_reset_codes')
          .update({ used: true })
          .eq('id', codeRow.id);
      }

      setShowForgotModal(false);
      setPin('');
      await fetchUsers();
      setError('');
    } catch (err) {
      setForgotError(err?.message || 'Error al restablecer PIN.');
    } finally {
      setForgotLoading(false);
    }
  };

  // Puente directo de teclado físico (0-9 / Numpad, Backspace, Enter, Escape) hacia el Keypad virtual
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;

      if (showForgotModal) {
        if (e.key === 'Escape' && !forgotLoading) {
          e.preventDefault();
          setShowForgotModal(false);
        }
        return;
      }

      if (showPinResetModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (pinResetError) {
            setPinResetError('');
          } else if (!savingPin) {
            setShowPinResetModal(false);
            setPendingResetUser(null);
            setNewPin('');
            setConfirmPin('');
          }
        }
        return;
      }

      if (loading || verifying || forcingOverride) return;

      // Dígitos 0-9 (teclado superior o Numpad con NumLock)
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        flashKeypadKey(e.key);
        handleDigitPress(e.key);
        return;
      }

      // Backspace -> borrar último dígito en Keypad
      if (e.key === 'Backspace') {
        e.preventDefault();
        flashKeypadKey('⌫');
        handleDelete();
        return;
      }

      // Escape -> limpiar PIN, error o conflicto de sesión
      if (e.key === 'Escape') {
        if (error || sessionConflictUser || pin) {
          e.preventDefault();
          flashKeypadKey('C');
          handleClear();
        }
        return;
      }

      // Enter -> enviar login si hay 4 dígitos (sin interferir con botones enfocados vía Tab)
      if (e.key === 'Enter') {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'BUTTON') return;
        if (pin.length === 4) {
          e.preventDefault();
          submitLogin(selectedUser, pin);
        } else if (activeTag !== 'SELECT' && pin.length > 0) {
          e.preventDefault();
          setError('Ingresa el PIN de 4 dígitos.');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    showForgotModal,
    forgotLoading,
    showPinResetModal,
    pinResetError,
    savingPin,
    loading,
    verifying,
    forcingOverride,
    error,
    sessionConflictUser,
    pin,
    selectedUser
  ]);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('usuarios_app')
        .select('id, nombre, rol, activo, pin_length')
        .order('nombre', { ascending: true });

      if (error) throw error;
      setUsers(data || []);
      if (data && data.length > 0) {
        setSelectedUser(data[0].id);
      }
    } catch (err) {
      console.error('Error fetching users:', err.message);
      setError('No se pudo conectar con el servidor de base de datos.');
    } finally {
      setLoading(false);
    }
  };

  const handleDigitPress = (digit) => {
    if (pin.length < expectedPinLength) {
      const nextPin = pin + digit;
      setPin(nextPin);
      setError('');
      setSessionConflictUser(null);
      if (nextPin.length === expectedPinLength) {
        submitLogin(selectedUser, nextPin);
      }
    }
  };

  const handleClear = () => {
    setPin('');
    setError('');
    setSessionConflictUser(null);
  };

  const handleDelete = () => {
    setPin(pin.slice(0, -1));
    setError('');
    setSessionConflictUser(null);
  };

  const handleLoginSubmit = (e) => {
    if (e) e.preventDefault();
    if (verifying || forcingOverride) return;
    if (pin.length !== expectedPinLength) {
      setError(`Ingresa el PIN de ${expectedPinLength} dígitos para continuar.`);
      return;
    }
    submitLogin(selectedUser, pin);
  };

  const submitLogin = async (userId, pinValue) => {
    if (!userId) {
      setError('Por favor seleccione un operario.');
      setPin('');
      return;
    }

    // Validación de usuario suspendido
    const matchedUser = users.find((u) => String(u.id) === String(userId));
    if (matchedUser && (matchedUser.activo === false || matchedUser.is_active === false || (matchedUser.rol && matchedUser.rol.toUpperCase() === 'SUSPENDIDO'))) {
      setError("Usuario suspendido. Consulte con el Administrador");
      setPin('');
      return;
    }

    setVerifying(true);
    setSessionConflictUser(null);
    const result = await login(userId, pinValue);

    if (result.sessionConflict) {
      setError(result.error || 'Este usuario ya tiene una sesión iniciada en otro dispositivo.');
      setSessionConflictUser(result.user || matchedUser);
      setPin('');
    } else if (result.requiresPinReset) {
      setPendingResetUser(result.user || matchedUser);
      setResetEmail(String((result.user || matchedUser)?.correo || (result.user || matchedUser)?.email || '').trim());
      setShowPinResetModal(true);
      setPin('');
      setError('');
    } else if (!result.success) {
      setError(result.error || 'PIN INCORRECTO. Acceso denegado.');
      setPin('');
    }
    setVerifying(false);
  };

  const handleForceOverride = async () => {
    if (!sessionConflictUser?.id) return;
    setForcingOverride(true);
    setError('');
    try {
      const result = await forceSessionOverride(sessionConflictUser.id);
      if (result.requiresPinReset) {
        setPendingResetUser(result.user);
        setResetEmail(String(result.user?.correo || result.user?.email || '').trim());
        setShowPinResetModal(true);
        setSessionConflictUser(null);
      } else if (!result.success) {
        setError(result.error || 'Error al forzar el cierre de sesión en otro dispositivo.');
      }
    } catch (err) {
      setError(err.message || 'Fallo al invalidar sesión remota.');
    } finally {
      setForcingOverride(false);
    }
  };

  const handleSaveNewPin = async (e) => {
    if (e) e.preventDefault();
    setPinResetError('');

    const trimmedEmail = resetEmail.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setPinResetError('Ingresa un correo electrónico válido.');
      return;
    }
    if (newPin.length !== 4 || isNaN(newPin)) {
      setPinResetError('El nuevo PIN debe tener exactamente 4 dígitos numéricos.');
      return;
    }
    if (newPin === '0000') {
      setPinResetError('El nuevo PIN no puede ser el código temporal 0000.');
      return;
    }
    if (isObviousPin(newPin)) {
      setPinResetError('Elige un PIN más seguro (no uses dígitos repetidos ni secuencias triviales).');
      return;
    }
    if (newPin !== confirmPin) {
      setPinResetError('Los códigos PIN ingresados no coinciden.');
      return;
    }

    setSavingPin(true);
    try {
      let updateError = null;
      try {
        const { error } = await supabase
          .from('usuarios_app')
          .update({
            pin: newPin.trim(),
            email: trimmedEmail,
            pin_length: newPin.trim().length,
            requires_pin_reset: false,
            require_onboarding: false
          })
          .eq('id', pendingResetUser.id);
        updateError = error;
      } catch (err) {
        updateError = err;
      }

      // Fallback si la columna requires_pin_reset aún no existe en la base de datos
      if (updateError && (updateError.code === 'PGRST204' || updateError.message?.includes('requires_pin_reset'))) {
        const { error: fallbackErr } = await supabase
          .from('usuarios_app')
          .update({
            pin: newPin.trim(),
            email: trimmedEmail
          })
          .eq('id', pendingResetUser.id);
        if (fallbackErr) throw fallbackErr;
      } else if (updateError) {
        throw updateError;
      }

      // Completar login con la sesión actualizada (sin almacenar PIN en estado)
      const loginRes = await completeLoginAfterPinReset({
        ...pendingResetUser,
        requires_pin_reset: false
      });

      if (!loginRes.success) {
        throw new Error(loginRes.error || 'No se pudo iniciar sesión con el nuevo PIN.');
      }

      setShowPinResetModal(false);
      setNewPin('');
      setConfirmPin('');
    } catch (err) {
      console.error('Error al guardar nuevo PIN:', err);
      setPinResetError(`Error: ${err.message}`);
    } finally {
      setSavingPin(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center bg-slate-900 text-slate-100 p-6 overflow-y-auto">
      <div className="w-full max-w-md bg-slate-800 rounded-3xl border border-slate-700 shadow-2xl overflow-hidden my-auto">
        {/* Top Header Card */}
        <div className="bg-slate-950 p-6 border-b border-slate-800 text-center">
          <div className="w-14 h-14 bg-slate-900 border border-slate-700 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-inner">
            <Lock className="w-6 h-6 text-red-500" />
          </div>
          <h2 className="text-lg font-black tracking-wider text-white">ACCESO DE PLANTA</h2>
          <p className="text-[10px] text-slate-400 font-mono tracking-widest mt-1">SISTEMA DE CONTROL v4.8</p>
        </div>

        {/* Form Body */}
        <div className="p-6 space-y-6">
          {(sessionNotice || sessionKickedMessage) && !error && (
            <div className="bg-amber-950/70 border border-amber-500/60 text-amber-200 text-xs px-4 py-3 rounded-xl text-center font-bold">
              {sessionNotice || sessionKickedMessage}
            </div>
          )}

          {error && (
            <div className="bg-red-950/60 border border-red-500/50 text-red-200 text-xs px-4 py-3 rounded-xl text-center font-bold tracking-wide animate-pulse">
              {error}
            </div>
          )}

          {/* Botón de Auxilio: Forzar Cierre en Otro Dispositivo */}
          {sessionConflictUser && (
            <div className="bg-amber-950/40 border border-amber-500/50 p-4 rounded-2xl space-y-3">
              <div className="flex items-start space-x-3 text-amber-300 text-xs">
                <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">Sesión activa detectada</p>
                  <p className="text-[11px] text-amber-200/80 leading-relaxed">
                    Existe una sesión abierta para <span className="font-bold text-white">{sessionConflictUser.nombre || sessionConflictUser.Nombre || 'este usuario'}</span> en otro dispositivo.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleForceOverride}
                disabled={forcingOverride}
                className="w-full py-3 px-4 bg-gradient-to-r from-amber-600 to-red-600 hover:from-amber-500 hover:to-red-500 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-800 flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
              >
                {forcingOverride ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>Invalidando sesión remota...</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="w-4 h-4" />
                    <span>Forzar Cierre en Otro Dispositivo</span>
                  </>
                )}
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 space-y-3">
              <div className="w-8 h-8 border-4 border-slate-700 border-t-red-500 rounded-full animate-spin"></div>
              <p className="text-xs text-slate-400 font-black tracking-wider uppercase">Cargando catálogo...</p>
            </div>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-6">
              {/* Dropdown Operario */}
              <div className="space-y-2">
                <label
                  htmlFor="login-operator-select"
                  className="block text-[10px] font-black text-slate-400 tracking-wider"
                >
                  SELECCIÓN DE OPERARIO
                </label>
                <div className="relative">
                  <select
                    id="login-operator-select"
                    autoFocus
                    value={selectedUser}
                    onChange={(e) => {
                      setSelectedUser(e.target.value);
                      setPin('');
                      setError('');
                      setSessionConflictUser(null);
                    }}
                    className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-4 pl-12 font-bold focus:border-red-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 appearance-none cursor-pointer transition"
                    disabled={verifying || forcingOverride}
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nombre || u.Nombre}
                      </option>
                    ))}
                  </select>
                  <UserIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500 pointer-events-none" />
                </div>
              </div>

              {/* PIN circles display */}
              <div className="flex flex-col items-center space-y-3 py-2">
                <span className="text-[10px] font-black text-slate-400 tracking-wider">
                  CÓDIGO DE IDENTIFICACIÓN
                </span>
                <div className="flex space-x-5">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full border transition-all duration-150 ${
                        i < pin.length
                          ? 'bg-red-500 border-red-500 scale-110 shadow-lg shadow-red-500/30'
                          : 'bg-slate-950 border-slate-600'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Teclado */}
              <div className={verifying || forcingOverride ? 'pointer-events-none opacity-50' : ''}>
                <Keypad
                  onDigitPress={handleDigitPress}
                  onClear={handleClear}
                  onDelete={handleDelete}
                  activeKey={activeKey}
                />
              </div>
              <div className="text-center pt-1">
                <button
                  type="button"
                  disabled={!selectedUser}
                  onClick={() => {
                    setShowForgotModal(true);
                    setForgotStep(1);
                    setForgotError('');
                    setForgotCode('');
                    setForgotNewPin('');
                    setForgotConfirmPin('');
                  }}
                  className="text-xs font-bold text-sky-400 hover:text-sky-300 underline cursor-pointer disabled:opacity-40"
                >
                  ¿Olvidaste tu PIN?
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Modal Obligatorio: Establecer Nuevo PIN */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-5 w-full max-w-sm space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <h3 className="text-sm font-black text-white uppercase tracking-wider">
                Recuperar PIN
              </h3>
              <button
                type="button"
                onClick={() => setShowForgotModal(false)}
                className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            {forgotError && (
              <div className="bg-red-950/70 border border-red-500/60 text-red-200 text-xs p-2.5 rounded-xl font-bold">
                {forgotError}
              </div>
            )}

            {forgotStep === 1 && (
              <div className="space-y-3">
                <p className="text-xs text-slate-300">
                  Enviaremos un código de 6 dígitos al correo registrado para tu usuario.
                </p>
                <button
                  type="button"
                  disabled={forgotLoading}
                  onClick={handleSendResetCode}
                  className="w-full py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {forgotLoading ? 'Enviando...' : 'Enviar código a mi correo'}
                </button>
              </div>
            )}

            {forgotStep === 2 && (
              <div className="space-y-3">
                <p className="text-xs text-amber-200 bg-amber-950/50 border border-amber-500/40 p-3 rounded-xl font-bold">
                  No tienes un correo registrado. Solicita al administrador o supervisor que restablezca tu PIN.
                </p>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  Entendido
                </button>
              </div>
            )}

            {forgotStep === 3 && (
              <form onSubmit={handleConfirmResetWithCode} className="space-y-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase block mb-1">
                    Código de 6 dígitos
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={forgotCode}
                    onChange={(e) => setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest"
                  />
                </div>
                <div className="flex gap-2">
                  {[4, 6].map((len) => (
                    <button
                      key={len}
                      type="button"
                      onClick={() => {
                        setForgotPinLength(len);
                        setForgotNewPin('');
                        setForgotConfirmPin('');
                      }}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-black border cursor-pointer ${
                        forgotPinLength === len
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
                  maxLength={forgotPinLength}
                  value={forgotNewPin}
                  onChange={(e) => setForgotNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder={`Nuevo PIN (${forgotPinLength} dígitos)`}
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest"
                />
                <input
                  type="password"
                  maxLength={forgotPinLength}
                  value={forgotConfirmPin}
                  onChange={(e) => setForgotConfirmPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="Confirmar nuevo PIN"
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 p-2.5 text-center font-mono font-bold tracking-widest"
                />
                <button
                  type="submit"
                  disabled={forgotLoading}
                  className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {forgotLoading ? 'Guardando...' : 'Restablecer PIN'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {showPinResetModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-5">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-center justify-center mx-auto text-amber-400">
                <KeyRound className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-black tracking-wider text-white uppercase">Establecer Nuevo PIN</h3>
              <p className="text-[11px] text-slate-400 font-medium">
                Operario: <span className="text-white font-bold">{pendingResetUser?.nombre || pendingResetUser?.Nombre || ''}</span>
              </p>
              <p className="text-[10px] text-amber-300/90 font-medium bg-amber-950/50 border border-amber-500/30 p-2.5 rounded-xl">
                Por política de seguridad, debe actualizar su PIN de 4 dígitos para ingresar al sistema.
              </p>
            </div>

            {pinResetError && (
              <div className="bg-red-950/60 border border-red-500/50 text-red-200 text-xs p-3 rounded-xl text-center font-bold tracking-wide">
                {pinResetError}
              </div>
            )}

            <form onSubmit={handleSaveNewPin} className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                  Correo electrónico (obligatorio)
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => {
                    setResetEmail(e.target.value);
                    setPinResetError('');
                  }}
                  placeholder="operario@empresa.com"
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-3 font-medium text-sm focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition"
                />
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                  Nuevo PIN (4 dígitos)
                </label>
                <input
                  type="password"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, ''));
                    setPinResetError('');
                  }}
                  placeholder="••••"
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-3 font-mono font-bold tracking-widest text-center focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 text-lg transition"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">
                  Confirmar Nuevo PIN
                </label>
                <input
                  type="password"
                  maxLength={4}
                  value={confirmPin}
                  onChange={(e) => {
                    setConfirmPin(e.target.value.replace(/\D/g, ''));
                    setPinResetError('');
                  }}
                  placeholder="••••"
                  className="w-full bg-slate-950 text-white rounded-xl border border-slate-700 hover:border-slate-500 p-3 font-mono font-bold tracking-widest text-center focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 text-lg transition"
                />
              </div>

              <div className="pt-2 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={savingPin || newPin.length !== 4 || confirmPin.length !== 4}
                  className="w-full py-3 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 flex items-center justify-center space-x-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {savingPin ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Actualizando credenciales...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Guardar y Entrar</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPinResetModal(false);
                    setPendingResetUser(null);
                    setNewPin('');
                    setConfirmPin('');
                    setPinResetError('');
                  }}
                  disabled={savingPin}
                  className="w-full py-2.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-xl text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

