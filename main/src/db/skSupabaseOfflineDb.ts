import { supabase } from '../lib/supabase'; // Adjust path to your existing Supabase client

export type SkDocModule = 'budget' | 'procurement';

export type SkSupabaseTable =
  | 'program_design'
  | 'budget_registries'
  | 'budget_summaries'
  | 'purchase_request'
  | 'request_for_quotation'
  | 'abstract_of_quotation'
  | 'purchase_order'
  | 'inspection_and_acceptance';

export interface SkStoredRecord<TPayload = Record<string, unknown>> {
  tempId: string;
  finalId: string; // UUID or final document identifier once finalized/synced
  uuid?: string;
  tableName: SkSupabaseTable;
  module: SkDocModule;
  docType: string;
  title: string;
  dateText: string;
  isFinalized: boolean;
  syncStatus: 'synced' | 'pending_offline' | 'local_only';
  updatedAt: string;
  payload: TPayload;
  supabaseRow?: Record<string, unknown>;
}

const DB_NAME = 'KauswaganSkOfflineDB';
const DB_VERSION = 2;
const STORE_NAME = 'sk_documents';
const LOCAL_BACKUP_KEY = 'kauswagan_sk_offline_backup_v2';

export function createTempId(prefix = 'TMP'): string {
  const randomPart = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${Date.now()}-${randomPart}`;
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function readLocalBackup(): SkStoredRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_BACKUP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalBackup(records: SkStoredRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_BACKUP_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

function openSkDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'tempId' });
        store.createIndex('by_module', 'module', { unique: false });
        store.createIndex('by_table', 'tableName', { unique: false });
        store.createIndex('by_sync', 'syncStatus', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function persistLocalOnly<TPayload>(
  record: SkStoredRecord<TPayload>
): Promise<void> {
  const currentBackup = readLocalBackup();
  const nextBackup: SkStoredRecord[] = [
    record as SkStoredRecord,
    ...currentBackup.filter((r) => r.tempId !== record.tempId),
  ];
  writeLocalBackup(nextBackup);

  const db = await openSkDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

async function removeLocalOnly(tempId: string): Promise<void> {
  const currentBackup = readLocalBackup();
  writeLocalBackup(currentBackup.filter((r) => r.tempId !== tempId));

  const db = await openSkDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(tempId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export async function listRecordsFromDb(
  module?: SkDocModule
): Promise<SkStoredRecord[]> {
  const db = await openSkDatabase();
  let localRows: SkStoredRecord[] = readLocalBackup();

  if (db) {
    localRows = await new Promise<SkStoredRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const rows = (req.result as SkStoredRecord[]) ?? [];
          writeLocalBackup(rows);
          resolve(rows);
        };
        req.onerror = () => resolve(readLocalBackup());
      } catch {
        resolve(readLocalBackup());
      }
    });
  }

  const filtered = module
    ? localRows.filter((r) => r.module === module)
    : localRows;
  return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveRecordToSupabaseAndOffline<TPayload>(
  record: SkStoredRecord<TPayload>,
  supabaseRowData: Record<string, unknown>
): Promise<{
  records: SkStoredRecord<TPayload>[];
  synced: boolean;
  errorMessage?: string;
}> {
  const rowUuid = record.uuid || (supabaseRowData.id as string) || generateUuid();
  const payloadWithId = { ...supabaseRowData, id: rowUuid };

  const draftRecord: SkStoredRecord<TPayload> = {
    ...record,
    uuid: rowUuid,
    finalId: record.finalId || rowUuid,
    isFinalized: true,
    syncStatus:
      typeof navigator !== 'undefined' && !navigator.onLine
        ? 'pending_offline'
        : 'local_only',
    updatedAt: new Date().toISOString(),
    supabaseRow: payloadWithId,
  };

  await persistLocalOnly(draftRecord);

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from(record.tableName)
        .upsert(payloadWithId, { onConflict: 'id' })
        .select()
        .single();

      if (error) {
        const queued: SkStoredRecord<TPayload> = {
          ...draftRecord,
          syncStatus: 'pending_offline',
        };
        await persistLocalOnly(queued);
        const records = await listRecordsFromDb(record.module);
        return {
          records: records as SkStoredRecord<TPayload>[],
          synced: false,
          errorMessage: error.message,
        };
      }

      const syncedRecord: SkStoredRecord<TPayload> = {
        ...draftRecord,
        uuid: (data?.id as string) || rowUuid,
        syncStatus: 'synced',
        supabaseRow: (data as Record<string, unknown>) ?? payloadWithId,
      };
      await persistLocalOnly(syncedRecord);
      const records = await listRecordsFromDb(record.module);
      return {
        records: records as SkStoredRecord<TPayload>[],
        synced: true,
      };
    } catch (err) {
      const records = await listRecordsFromDb(record.module);
      return {
        records: records as SkStoredRecord<TPayload>[],
        synced: false,
        errorMessage:
          err instanceof Error ? err.message : 'Network error while syncing',
      };
    }
  }

  const records = await listRecordsFromDb(record.module);
  return {
    records: records as SkStoredRecord<TPayload>[],
    synced: false,
  };
}

export async function deleteRecordFromSupabaseAndOffline(
  rec: SkStoredRecord,
  module?: SkDocModule
): Promise<SkStoredRecord[]> {
  await removeLocalOnly(rec.tempId);

  if (
    rec.uuid &&
    rec.syncStatus === 'synced' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine
  ) {
    try {
      await supabase.from(rec.tableName).delete().eq('id', rec.uuid);
    } catch {
      // Kept deleted locally; can be reconciled later
    }
  }

  return listRecordsFromDb(module);
}

export async function syncPendingOfflineRecords(
  module?: SkDocModule
): Promise<SkStoredRecord[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return listRecordsFromDb(module);
  }

  const all = await listRecordsFromDb();
  for (const rec of all) {
    if (rec.syncStatus === 'pending_offline' && rec.supabaseRow) {
      try {
        const { data, error } = await supabase
          .from(rec.tableName)
          .upsert(rec.supabaseRow, { onConflict: 'id' })
          .select()
          .single();

        if (!error) {
          await persistLocalOnly({
            ...rec,
            uuid: (data?.id as string) || rec.uuid,
            syncStatus: 'synced',
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Leave pending for next online retry
      }
    }
  }

  return listRecordsFromDb(module);
}