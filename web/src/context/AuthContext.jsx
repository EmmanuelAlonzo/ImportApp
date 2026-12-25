import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import { supabase } from '../services/supabase';

const AuthContext = createContext({});

export const getDeviceId = () => {
    let id = localStorage.getItem('@terminal_device_id');
    if (!id) {
        id = 'DEV-' + ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).substring(2, 9)));
        localStorage.setItem('@terminal_device_id', id);
    }
    return id;
};

export const getOperatorId = (currentUser) => {
    let id = null;
    if (currentUser) {
        if (currentUser.id !== undefined && currentUser.id !== null && String(currentUser.id).trim() !== '') {
            id = String(currentUser.id).trim();
        } else if (currentUser.nombre && String(currentUser.nombre).trim() !== '') {
            id = String(currentUser.nombre).trim();
        }
    }

    if (!id || id === 'undefined' || id === 'null') {
        const saved = sessionStorage.getItem('device_session_id') || localStorage.getItem('device_session_id');
        if (saved && saved !== 'undefined' && saved !== 'null' && saved.trim() !== '') {
            id = saved.trim();
        } else {
            id = (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : 'dev_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
            sessionStorage.setItem('device_session_id', id);
        }
    }
    return id;
};

const withTimeout = (promise, ms = 2000) => {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), ms))
    ]);
};

const STALE_RESERVATION_MS = 3 * 60 * 1000;

export const releaseStaleReservations = async () => {
    try {
        const cutoff = new Date(Date.now() - STALE_RESERVATION_MS).toISOString();
        await supabase
            .from('registros_importacion')
            .update({ reserved_by: null, reserved_at: null })
            .lt('reserved_at', cutoff)
            .or('is_verified.is.null,is_verified.eq.false')
            .not('reserved_by', 'is', null);
    } catch (e) {
        console.warn('Error liberando reservas expiradas:', e);
    }
};

const releaseSessionAndCoilsKeepalive = (userId, opId, expectedToken, skipUserClear = false) => {
    const supabaseUrl = import.meta.env?.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) return;

    const headers = {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
    };

    if (opId) {
        try {
            fetch(
                `${supabaseUrl}/rest/v1/registros_importacion?reserved_by=eq.${encodeURIComponent(String(opId))}&or=(is_verified.is.null,is_verified.eq.false)`,
                {
                    method: 'PATCH',
                    keepalive: true,
                    headers,
                    body: JSON.stringify({ reserved_by: null, reserved_at: null })
                }
            ).catch(() => {});
        } catch (e) {}
    }

    if (userId && !skipUserClear && expectedToken) {
        try {
            fetch(
                `${supabaseUrl}/rest/v1/usuarios_app?id=eq.${encodeURIComponent(String(userId))}&session_token=eq.${encodeURIComponent(String(expectedToken))}`,
                {
                    method: 'PATCH',
                    keepalive: true,
                    headers,
                    body: JSON.stringify({ session_token: null, current_device_id: null })
                }
            ).catch(() => {});
        } catch (e) {}
    }
};

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [isAppActive, setIsAppActive] = useState(true);
    const [sessionKickedMessage, setSessionKickedMessage] = useState('');
    const kickingRef = useRef(false);
    const currentTokenRef = useRef(
        typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('session_token') : null
    );
    const validationVersionRef = useRef(0);
    const lastLoginAtRef = useRef(0);

    useEffect(() => {
        // Asegurar que el ID de terminal esté inicializado en localStorage
        getDeviceId();
        loadSession();
        checkAppStatus();
    }, []);

    const checkAppStatus = async () => {
        try {
            const { data } = await supabase
                .from('app_settings')
                .select('is_active')
                .eq('id', 1)
                .single();
            if (data !== null) {
                setIsAppActive(data.is_active);
            }
        } catch (e) {
            console.error('Error checking application active status:', e);
            setIsAppActive(true); // Fallback to active
        }
    };

    const loadSession = () => {
        try {
            const savedUser = sessionStorage.getItem('@user_session') || sessionStorage.getItem('usuario_activo');
            if (savedUser) {
                setUser(JSON.parse(savedUser));
            } else {
                // Limpieza preventiva de sesiones residuales en localStorage
                localStorage.removeItem('@user_session');
                localStorage.removeItem('usuario_activo');
                setUser(null);
            }
        } catch (e) {
            console.error('Error loading session from sessionStorage:', e);
            setUser(null);
        } finally {
            setLoading(false);
        }
    };

    const login = async (selectedUserId, pinCode) => {
        try {
            await releaseStaleReservations();
            const { data, error } = await supabase
                .from('usuarios_app')
                .select('*')
                .eq('id', selectedUserId)
                .eq('pin', pinCode.trim())
                .single();

            if (error || !data) {
                throw new Error('PIN INCORRECTO. Acceso denegado.');
            }

            if (data.activo === false || data.is_active === false || (data.rol && data.rol.toUpperCase() === 'SUSPENDIDO')) {
                throw new Error('Usuario suspendido. Consulte con el Administrador');
            }

            // 1. Control de Huella Persistente de Dispositivo Web (current_device_id):
            // Si user.current_device_id no es null y es distinto al getDeviceId() local, bloquea el inicio
            const localDeviceId = getDeviceId();
            if (data.current_device_id && data.current_device_id.trim() !== '' && data.current_device_id !== localDeviceId) {
                return {
                    success: false,
                    sessionConflict: true,
                    user: data,
                    error: 'Este usuario ya tiene una sesión iniciada en otro dispositivo'
                };
            }

            // Control secundario por session_token
            const localToken = sessionStorage.getItem('session_token');
            if (data.session_token && data.session_token.trim() !== '' && data.session_token !== localToken) {
                return {
                    success: false,
                    sessionConflict: true,
                    user: data,
                    error: 'Este usuario ya tiene una sesión abierta en otro dispositivo.'
                };
            }

            // 2. Control de Reseteo de PIN obligatorio (o PIN temporal '0000')
            const requiresReset = data.requires_pin_reset === true || data.pin === '0000';
            const { pin: _omittedPin, ...safeUser } = data;

            if (requiresReset) {
                return {
                    success: false,
                    requiresPinReset: true,
                    user: safeUser
                };
            }

            // 3. Generar nuevo session_token y registrar current_device_id
            const newToken = (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : 'sess_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);

            currentTokenRef.current = newToken;
            sessionStorage.setItem('session_token', newToken);
            validationVersionRef.current += 1;
            lastLoginAtRef.current = Date.now();
            kickingRef.current = false;

            try {
                await supabase
                    .from('usuarios_app')
                    .update({
                        session_token: newToken,
                        current_device_id: localDeviceId
                    })
                    .eq('id', safeUser.id);
            } catch (tokenErr) {
                console.warn('Advertencia al registrar session_token / current_device_id en Supabase:', tokenErr);
                try {
                    await supabase.from('usuarios_app').update({ session_token: newToken }).eq('id', safeUser.id);
                } catch (e) {}
            }

            safeUser.session_token = newToken;
            safeUser.current_device_id = localDeviceId;
            sessionStorage.setItem('session_token', newToken);
            currentTokenRef.current = newToken;
            validationVersionRef.current += 1;
            kickingRef.current = false;
            sessionStorage.setItem('@user_session', JSON.stringify(safeUser));
            sessionStorage.setItem('usuario_activo', JSON.stringify(safeUser));
            setSessionKickedMessage('');
            setUser(safeUser);
            return { success: true, user: safeUser };
        } catch (e) {
            return { success: false, error: e.message };
        }
    };

    const forceSessionOverride = async (userId) => {
        try {
            const localDeviceId = getDeviceId();
            const newToken = (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : 'sess_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);

            currentTokenRef.current = newToken;
            sessionStorage.setItem('session_token', newToken);
            validationVersionRef.current += 1;
            lastLoginAtRef.current = Date.now();
            kickingRef.current = false;

            // 1. Invocar RPC force_session_override
            let rpcSuccess = false;
            try {
                const { error: rpcError } = await supabase.rpc('force_session_override', {
                    p_user_id: String(userId),
                    p_new_session_token: newToken
                });
                if (!rpcError) {
                    rpcSuccess = true;
                }
            } catch (rpcEx) {}

            // Actualizar current_device_id y session_token al ID local y liberar reservas previas
            try {
                await supabase
                    .from('usuarios_app')
                    .update({
                        session_token: newToken,
                        current_device_id: localDeviceId
                    })
                    .eq('id', userId);
            } catch (updateErr) {
                console.warn('Fallback update session_token/current_device_id:', updateErr);
                try {
                    await supabase.from('usuarios_app').update({ session_token: newToken }).eq('id', userId);
                } catch (e) {}
            }

            try {
                await supabase.rpc('release_operator_coils', { p_operator_id: String(userId) });
            } catch (releaseErr) {
                console.warn('Fallback release_operator_coils falló:', releaseErr);
            }

            // 2. Obtener datos actualizados del usuario (sin exponer PIN)
            const { data: updatedUser, error: userError } = await supabase
                .from('usuarios_app')
                .select('*')
                .eq('id', userId)
                .single();

            if (userError || !updatedUser) {
                throw new Error('No se pudo recuperar los datos del usuario tras forzar la sesión.');
            }

            const requiresReset = updatedUser.requires_pin_reset === true || updatedUser.pin === '0000';
            const { pin: _omittedPin, ...safeUpdatedUser } = updatedUser;

            sessionStorage.setItem('session_token', newToken);
            currentTokenRef.current = newToken;
            validationVersionRef.current += 1;
            kickingRef.current = false;
            safeUpdatedUser.session_token = newToken;
            safeUpdatedUser.current_device_id = localDeviceId;

            // 3. Verificar si requiere cambio de PIN
            if (requiresReset) {
                return {
                    success: false,
                    requiresPinReset: true,
                    user: safeUpdatedUser
                };
            }

            sessionStorage.setItem('@user_session', JSON.stringify(safeUpdatedUser));
            sessionStorage.setItem('usuario_activo', JSON.stringify(safeUpdatedUser));
            setUser(safeUpdatedUser);
            return { success: true, user: safeUpdatedUser };
        } catch (e) {
            return { success: false, error: e.message };
        }
    };

    const completeLoginAfterPinReset = async (userData) => {
        try {
            const localDeviceId = getDeviceId();
            let token = sessionStorage.getItem('session_token');
            if (!token) {
                token = (typeof crypto !== 'undefined' && crypto.randomUUID)
                    ? crypto.randomUUID()
                    : 'sess_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
                sessionStorage.setItem('session_token', token);
            }

            try {
                await supabase
                    .from('usuarios_app')
                    .update({
                        session_token: token,
                        current_device_id: localDeviceId,
                        requires_pin_reset: false
                    })
                    .eq('id', userData.id);
            } catch (e) {
                console.warn('Error actualizando session_token tras cambio de PIN:', e);
            }

            const { pin: _omittedPin, ...safeUserData } = userData || {};
            safeUserData.session_token = token;
            safeUserData.current_device_id = localDeviceId;
            safeUserData.requires_pin_reset = false;
            sessionStorage.setItem('@user_session', JSON.stringify(safeUserData));
            sessionStorage.setItem('usuario_activo', JSON.stringify(safeUserData));
            setUser(safeUserData);
            return { success: true, user: safeUserData };
        } catch (e) {
            return { success: false, error: e.message };
        }
    };

    const logout = async () => {
        const currentUserId = user?.id;

        // 1. En Supabase: poner current_device_id = NULL y session_token = NULL y ejecutar release_operator_coils
        if (currentUserId) {
            try {
                await supabase
                    .from('usuarios_app')
                    .update({
                        session_token: null,
                        current_device_id: null
                    })
                    .eq('id', currentUserId);
            } catch (tokenErr) {
                console.warn("Error al anular session_token / current_device_id en logout:", tokenErr);
                try {
                    await supabase.from('usuarios_app').update({ session_token: null }).eq('id', currentUserId);
                } catch (e) {}
            }

            try {
                await supabase.rpc('release_operator_coils', { p_operator_id: String(currentUserId) });
            } catch (e) {
                console.warn("Error al liberar bobinas en logout:", e);
            }
        }

        try {
            // Recopilar otros identificadores secundarios si existen
            const candidates = [
                user?.nombre ? String(user.nombre).trim() : null,
                sessionStorage.getItem('device_session_id') ? sessionStorage.getItem('device_session_id').trim() : null,
                localStorage.getItem('device_session_id') ? localStorage.getItem('device_session_id').trim() : null,
            ].filter((id) => id && id !== '' && id !== 'undefined' && id !== 'null' && id !== String(currentUserId));

            const uniqueIds = [...new Set(candidates)];

            if (uniqueIds.length > 0) {
                await Promise.all(
                    uniqueIds.map((targetId) =>
                        withTimeout(
                            supabase.rpc('release_operator_coils', { p_operator_id: targetId }),
                            1500
                        ).catch((err) => {
                            console.warn(`Aviso: RPC release_operator_coils falló para ${targetId}:`, err?.message || err);
                        })
                    )
                );
            }
        } catch (e) {
            console.warn('Error liberando bobinas del operador al desloguearse:', e);
        } finally {
            // Limpieza estricta de sesión en sessionStorage
            try {
                sessionStorage.removeItem('@user_session');
                sessionStorage.removeItem('usuario_activo');
                sessionStorage.removeItem('session_token');
                sessionStorage.clear();
                localStorage.removeItem('@user_session');
                localStorage.removeItem('usuario_activo');
                localStorage.removeItem('auth_user');
            } catch (storageErr) {
                console.warn('Error limpiando almacenamiento de sesión:', storageErr);
            }
            setUser(null);
        }
    };

    const checkPermission = (allowedRoles) => {
        if (!user || !user.rol) return false;
        return allowedRoles.includes(user.rol.toUpperCase());
    };

    const operatorId = getOperatorId(user);

    // Validación y cierre forzado remoto si se inicia sesión en otro dispositivo
    useEffect(() => {
        if (!user?.id) return;
        let cancelled = false;

        const forceRemoteLogout = () => {
            if (kickingRef.current) return;
            kickingRef.current = true;
            releaseSessionAndCoilsKeepalive(user.id, getOperatorId(user), null, true);
            try {
                sessionStorage.removeItem('session_token');
                sessionStorage.removeItem('@user_session');
                sessionStorage.removeItem('usuario_activo');
                localStorage.removeItem('@user_session');
                localStorage.removeItem('usuario_activo');
                sessionStorage.setItem(
                    'importapp_session_notice',
                    'Se cerró la sesión porque iniciaste en otro dispositivo.'
                );
            } catch {}
            setSessionKickedMessage('Se cerró la sesión porque iniciaste en otro dispositivo.');
            setUser(null);
            window.location.replace(window.location.origin + window.location.pathname);
        };

        const validateActiveSession = async () => {
            if (Date.now() - lastLoginAtRef.current < 3000) return;
            const expectedToken = currentTokenRef.current || sessionStorage.getItem('session_token');
            if (!expectedToken) return;
            const reqVersion = ++validationVersionRef.current;
            try {
                const { data, error } = await supabase
                    .from('usuarios_app')
                    .select('session_token')
                    .eq('id', user.id)
                    .maybeSingle();

                if (cancelled || error || !data || reqVersion !== validationVersionRef.current) return;

                const latestLocalToken = currentTokenRef.current || sessionStorage.getItem('session_token');
                if (data.session_token && latestLocalToken && data.session_token !== latestLocalToken) {
                    forceRemoteLogout();
                }
            } catch {}
        };

        validateActiveSession();
        const intervalId = setInterval(validateActiveSession, 60000);
        const onFocus = () => validateActiveSession();
        const onVisibility = () => {
            if (document.visibilityState === 'visible') validateActiveSession();
        };

        const channel = supabase
            .channel(`single_session_${user.id}_${Date.now()}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'usuarios_app',
                    filter: `id=eq.${user.id}`,
                },
                (payload) => {
                    if (Date.now() - lastLoginAtRef.current < 3000) return;
                    const remoteToken = payload.new?.session_token;
                    const activeToken = currentTokenRef.current || sessionStorage.getItem('session_token');
                    if (remoteToken && activeToken && remoteToken !== activeToken) {
                        forceRemoteLogout();
                    }
                }
            )
            .subscribe();

        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            cancelled = true;
            clearInterval(intervalId);
            supabase.removeChannel(channel);
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [user?.id]);

    // Liberar sesión y rollos apartados automáticamente al cerrar pestaña o navegador
    useEffect(() => {
        if (!user?.id) return;
        const handleUnload = () => {
            const token = currentTokenRef.current || sessionStorage.getItem('session_token');
            releaseSessionAndCoilsKeepalive(user.id, operatorId, token, kickingRef.current);
        };
        window.addEventListener('pagehide', handleUnload);
        window.addEventListener('beforeunload', handleUnload);
        return () => {
            window.removeEventListener('pagehide', handleUnload);
            window.removeEventListener('beforeunload', handleUnload);
        };
    }, [user?.id, operatorId]);

    return (
        <AuthContext.Provider value={{
            user,
            isAuthenticated: !!user,
            operatorId,
            getOperatorId,
            getDeviceId,
            loading,
            isAppActive,
            sessionKickedMessage,
            clearSessionKickedMessage: () => setSessionKickedMessage(''),
            login,
            logout,
            forceSessionOverride,
            completeLoginAfterPinReset,
            checkPermission
        }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);



