import { supabase } from './supabase';

let queue = [];
let listeners = [];

// Cargar cola respaldada en localStorage para persistencia tras recargas del navegador
try {
  const savedQueue = localStorage.getItem('sheets_sync_queue');
  if (savedQueue) {
    queue = JSON.parse(savedQueue);
  }
} catch (e) {
  console.error('Error al cargar la cola de sincronización:', e);
}

const saveQueue = () => {
  try {
    localStorage.setItem('sheets_sync_queue', JSON.stringify(queue));
  } catch (e) {
    console.error('Error al guardar la cola de sincronización:', e);
  }
};

const notifyListeners = (event, data) => {
  listeners.forEach((cb) => {
    try {
      cb(event, data);
    } catch (e) {
      console.error('Error en listener de sincronización:', e);
    }
  });
};

export const sheetSyncService = {
  getQueueLength() {
    return queue.length;
  },

  getQueue() {
    return [...queue];
  },

  getDriveFolderId() {
    return localStorage.getItem('drive_folder_id') || '';
  },

  saveDriveFolderId(folderId) {
    if (folderId && folderId.trim()) {
      localStorage.setItem('drive_folder_id', folderId.trim());
    } else {
      localStorage.removeItem('drive_folder_id');
    }
  },

  async syncImportFromDrive(folderIdOrUrl) {
    const payload = {};
    const target = (folderIdOrUrl || '').trim();
    if (target) {
      if (target.includes('/d/')) {
        payload.url = target;
      } else {
        payload.folder_id = target;
      }
    } else {
      const savedFolder = this.getDriveFolderId();
      if (savedFolder) {
        if (savedFolder.includes('/d/')) {
          payload.url = savedFolder;
        } else {
          payload.folder_id = savedFolder;
        }
      }
    }

    const { data, error } = await supabase.functions.invoke('import-sheet', {
      body: payload
    });

    if (error) {
      let errMsg = error.message;
      if (error.context) {
        try {
          const bodyJson = await error.context.json();
          if (bodyJson?.error) {
            errMsg = bodyJson.error;
          }
        } catch (_) {}
      }
      throw new Error(errMsg);
    }

    if (data?.error) {
      throw new Error(data.error);
    }

    return data;
  },

  subscribe(callback) {
    listeners.push(callback);
    // Retornar función para desuscribirse
    return () => {
      listeners = listeners.filter((cb) => cb !== callback);
    };
  },

  _isAutoSyncing: false,

  async addToQueue(record) {
    // Capturar el spreadsheet_id activo al momento de agregarse a la cola
    const activeSpreadsheetId = localStorage.getItem('active_spreadsheet_id') || null;
    const enrichedRecord = {
      ...record,
      spreadsheet_id: record.spreadsheet_id || activeSpreadsheetId,
      codigo_temporal_origen: record.codigo_temporal_origen || null,
      observacion: record.observacion || null
    };

    // Si el mismo ID ya estaba en cola (ej. actualización de observación), reemplazarlo para no duplicar
    const existingIdx = enrichedRecord.id
      ? queue.findIndex((item) => item.id === enrichedRecord.id)
      : -1;
    if (existingIdx >= 0) {
      queue[existingIdx] = enrichedRecord;
    } else {
      queue.push(enrichedRecord);
    }
    saveQueue();
    
    notifyListeners('added', { 
      record: enrichedRecord, 
      queueLength: queue.length 
    });

    // Disparar sincronización inmediata con debounce corto (400 ms) sin esperar umbral de 10
    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
    }
    this._debounceTimer = setTimeout(() => {
      this.flushQueue().catch((err) => {
        console.warn('Aviso en sincronización inmediata:', err);
      });
    }, 400);
  },

  // Consulta centralizada en Supabase (respaldo sin umbral de 10)
  async checkAndTriggerAutoSync() {
    return this.flushQueue();
  },

  // Inyecta el lote de pendientes a Google Drive y actualiza last_sync en Supabase
  async syncPendingBatchToDrive() {
    notifyListeners('syncing', { queueLength: queue.length });
    if (queue.length === 0) {
      console.warn('[sheetSyncService] Finalizar turno / sync: cola local con 0 operaciones encoladas.');
    } else {
      console.info(`[sheetSyncService] Enviando ${queue.length} operaciones a write-verification...`);
    }

    try {
      // 1. Invocar automáticamente la Edge Function write-verification con { sync_all_pending: true }
      // Asegurando el reenvío de codigo_temporal_origen y observacion
      const mappedRecords = queue.map((item) => ({
            id: item.id,
            lote: item.lote,
            colada: item.colada,
            peso: item.peso,
            coil: item.coil,
            sheet_name: item.sheet_name,
            row_number: item.row_number !== undefined && item.row_number !== null && item.row_number !== '' ? Number(item.row_number) : null,
            spreadsheet_id: item.spreadsheet_id || null,
            is_verified: item.is_verified === false ? false : Boolean(item.is_verified),
            verified_by: item.is_verified === false ? '' : (item.verified_by || ''),
            verified_at: item.is_verified === false ? '' : (item.verified_at || ''),
            observacion: item.observacion || null,
            codigo_temporal: item.codigo_temporal || null,
            codigo_temporal_origen: item.codigo_temporal_origen || null,
            mode: item.mode || null,
            created_by: item.created_by || null,
            lote_conciliado: item.lote_conciliado
          }));
      const noLabelRecords = mappedRecords.filter((r) => r.mode === 'NO_LABEL' || r.codigo_temporal);
      const sentIds = new Set(mappedRecords.map((r) => r.id).filter(Boolean));

      const { data, error } = await supabase.functions.invoke('write-verification', {
        body: { 
          sync_all_pending: true,
          records: mappedRecords,
          no_label_records: noLabelRecords
        }
      });

      if (error) {
        let errMsg = error.message;
        if (error.context) {
          try {
            const bodyJson = await error.context.json();
            if (bodyJson?.error) errMsg = bodyJson.error;
          } catch (_) {}
        }
        throw new Error(errMsg);
      }

      // 2. Actualizar last_sync = NOW() ÚNICAMENTE para los IDs confirmados por write-verification
      const confirmedIds = Array.isArray(data?.synced_ids)
        ? data.synced_ids.filter(Boolean)
        : [];
      const nowIso = new Date().toISOString();

      if (confirmedIds.length > 0) {
        try {
          await supabase
            .from('registros_importacion')
            .update({
              last_sync: nowIso,
              updated_at: nowIso
            })
            .in('id', confirmedIds);
        } catch (dbErr) {
          console.warn('Aviso no crítico al actualizar last_sync en Supabase tras sync a Drive:', dbErr);
        }
      }

      // 3. Remover de la cola local únicamente los registros confirmados o enviados en este lote
      const confirmedSet = new Set(confirmedIds);
      queue = queue.filter((item) => {
        if (!item.id) return false;
        if (confirmedSet.has(item.id)) return false;
        if (sentIds.has(item.id) && (item.mode === 'NO_LABEL' || item.codigo_temporal || item.is_verified === false)) {
          return false;
        }
        return true;
      });
      saveQueue();

      notifyListeners('synced', { 
        syncedIds: confirmedIds,
        queueLength: queue.length,
        count: data?.count ?? confirmedIds.length
      });

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sheet-sync-complete'));
      }

      return { success: true, count: data?.count ?? confirmedIds.length, syncedIds: confirmedIds };
    } catch (e) {
      console.warn('Aviso en sincronización automática centralizada hacia Drive:', e.message);
      return { success: false, error: e.message };
    }
  },

  removeFromQueue({ id, codigo_temporal } = {}) {
    queue = queue.filter((item) => {
      if (id && item.id === id) return false;
      if (codigo_temporal && (item.codigo_temporal === codigo_temporal || item.codigo_temporal_origen === codigo_temporal)) return false;
      return true;
    });
    saveQueue();
    notifyListeners('removed', { queueLength: queue.length });
  },

  async flushQueue() {
    if (queue.length === 0) {
      return { success: true, count: 0, syncedIds: [] };
    }
    if (this._isSyncing) {
      this._flushRequested = true;
      return { success: true, skipped: true };
    }
    this._isSyncing = true;
    try {
      return await this.syncPendingBatchToDrive();
    } finally {
      this._isSyncing = false;
      if (this._flushRequested) {
        this._flushRequested = false;
        void this.flushQueue();
      }
    }
  },

  // Finalizar turno: Fuerza la inyección de todos los pendientes en Supabase a Google Drive
  async finalizeShiftSync() {
    return this.syncPendingBatchToDrive();
  }
};
