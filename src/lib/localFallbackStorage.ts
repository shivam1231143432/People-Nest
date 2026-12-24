import { Timestamp } from 'firebase/firestore';

export type FallbackCollection =
  | 'payslips'
  | 'payroll_runs'
  | 'attendance_corrections'
  | 'attendance_records';

const STORAGE_PREFIX = 'peoplenest_fb_fallback_v1';
export const LOCAL_FALLBACK_EVENT = 'peoplenest:local-fallback-updated';

interface FallbackStorePayload {
  records: Record<string, Record<string, unknown>>;
  deletedIds: string[];
}

export function isFirestorePermissionError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: unknown }).code || '').toLowerCase();
    if (code === 'permission-denied' || code.includes('permission-denied')) {
      return true;
    }
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : JSON.stringify(error);
  const lower = message.toLowerCase();
  return (
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('insufficient permissions')
  );
}

function getStorageKey(companyId: string, collectionName: FallbackCollection): string {
  return `${STORAGE_PREFIX}:${companyId}:${collectionName}`;
}

function isServerTimestampSentinel(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  const ctorName = (val as { constructor?: { name?: string } }).constructor?.name;
  if (ctorName && ctorName.toLowerCase().includes('fieldvalue')) return true;
  if ('_methodName' in val) {
    const m = String((val as { _methodName?: unknown })._methodName || '').toLowerCase();
    return m.includes('servertimestamp');
  }
  return false;
}

function serializeValue(val: unknown, keyHint?: string): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (val instanceof Timestamp) {
    return {
      __pnType: 'Timestamp',
      seconds: val.seconds,
      nanoseconds: val.nanoseconds,
    };
  }
  if (isServerTimestampSentinel(val)) {
    return {
      __pnType: 'Timestamp',
      seconds: Math.floor(Date.now() / 1000),
      nanoseconds: 0,
    };
  }
  if (Array.isArray(val)) {
    return val
      .map((item) => serializeValue(item))
      .filter((item) => item !== undefined);
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('seconds' in obj && 'nanoseconds' in obj && typeof obj.seconds === 'number') {
      return {
        __pnType: 'Timestamp',
        seconds: obj.seconds,
        nanoseconds: Number(obj.nanoseconds || 0),
      };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const serialized = serializeValue(v, k);
      if (serialized !== undefined) {
        out[k] = serialized;
      } else if (k === 'createdAt' || k === 'updatedAt') {
        out[k] = {
          __pnType: 'Timestamp',
          seconds: Math.floor(Date.now() / 1000),
          nanoseconds: 0,
        };
      }
    }
    if ((keyHint === 'createdAt' || keyHint === 'updatedAt') && !('__pnType' in out)) {
      return {
        __pnType: 'Timestamp',
        seconds: Math.floor(Date.now() / 1000),
        nanoseconds: 0,
      };
    }
    return out;
  }
  return undefined;
}

function deserializeValue(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => deserializeValue(item));
  }
  const obj = val as Record<string, unknown>;
  if (obj.__pnType === 'Timestamp' && typeof obj.seconds === 'number') {
    return new Timestamp(obj.seconds, typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = deserializeValue(v);
  }
  return out;
}

function readStore(companyId: string, collectionName: FallbackCollection): FallbackStorePayload {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { records: {}, deletedIds: [] };
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(companyId, collectionName));
    if (!raw) return { records: {}, deletedIds: [] };
    const parsed = JSON.parse(raw) as Partial<FallbackStorePayload>;
    return {
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
    };
  } catch {
    return { records: {}, deletedIds: [] };
  }
}

function writeStore(
  companyId: string,
  collectionName: FallbackCollection,
  store: FallbackStorePayload
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(getStorageKey(companyId, collectionName), JSON.stringify(store));
    window.dispatchEvent(
      new CustomEvent(LOCAL_FALLBACK_EVENT, {
        detail: { companyId, collectionName },
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getLocalFallbackCollectionState<T extends { id: string }>(
  companyId: string,
  collectionName: FallbackCollection
): { records: T[]; deletedIds: Set<string> } {
  const store = readStore(companyId, collectionName);
  const records = Object.values(store.records).map(
    (entry) => deserializeValue(entry) as T
  );
  return {
    records,
    deletedIds: new Set(store.deletedIds),
  };
}

export function getLocalFallbackRecordById<T extends { id: string }>(
  companyId: string,
  collectionName: FallbackCollection,
  id: string
): T | undefined {
  const store = readStore(companyId, collectionName);
  if (store.deletedIds.includes(id)) return undefined;
  const raw = store.records[id];
  return raw ? (deserializeValue(raw) as T) : undefined;
}

export function upsertLocalFallbackRecord<T extends { id: string }>(
  companyId: string,
  collectionName: FallbackCollection,
  record: T
): void {
  const store = readStore(companyId, collectionName);
  const existing = store.records[record.id]
    ? (deserializeValue(store.records[record.id]) as Record<string, unknown>)
    : {};
  const nowTs = Timestamp.now();
  const mergedInput: Record<string, unknown> = {
    ...existing,
    ...record,
    createdAt: (record as Record<string, unknown>).createdAt ?? existing.createdAt ?? nowTs,
    updatedAt: (record as Record<string, unknown>).updatedAt ?? nowTs,
  };
  const serialized = serializeValue(mergedInput) as Record<string, unknown>;
  store.records[record.id] = serialized;
  store.deletedIds = store.deletedIds.filter((delId) => delId !== record.id);
  writeStore(companyId, collectionName, store);
}

export function removeLocalFallbackRecord(
  companyId: string,
  collectionName: FallbackCollection,
  id: string,
  markDeleted: boolean = false
): void {
  const store = readStore(companyId, collectionName);
  let changed = false;
  if (id in store.records) {
    delete store.records[id];
    changed = true;
  }
  if (markDeleted && !store.deletedIds.includes(id)) {
    store.deletedIds.push(id);
    changed = true;
  }
  if (changed) {
    writeStore(companyId, collectionName, store);
  }
}

export function mergeWithLocalFallback<T extends { id: string }>(
  companyId: string,
  collectionName: FallbackCollection,
  firestoreItems: T[],
  localFilterFn?: (item: T) => boolean
): T[] {
  const { records: localRecords, deletedIds } = getLocalFallbackCollectionState<T>(
    companyId,
    collectionName
  );
  const map = new Map<string, T>();

  for (const item of firestoreItems) {
    if (!deletedIds.has(item.id)) {
      map.set(item.id, item);
    }
  }

  for (const localItem of localRecords) {
    if (deletedIds.has(localItem.id)) continue;
    const serverItem = map.get(localItem.id);
    if (serverItem) {
      map.set(localItem.id, { ...serverItem, ...localItem });
    } else if (!localFilterFn || localFilterFn(localItem)) {
      map.set(localItem.id, localItem);
    }
  }

  return Array.from(map.values());
}

export function subscribeLocalFallbackUpdates(
  companyId: string,
  collectionNames: FallbackCollection[],
  onUpdate: () => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const set = new Set<FallbackCollection>(collectionNames);
  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<{ companyId?: string; collectionName?: FallbackCollection }>)
      .detail;
    if (!detail || (detail.companyId === companyId && (!detail.collectionName || set.has(detail.collectionName)))) {
      onUpdate();
    }
  };
  const handleStorage = (ev: StorageEvent) => {
    if (!ev.key) {
      onUpdate();
      return;
    }
    for (const col of set) {
      if (ev.key === getStorageKey(companyId, col)) {
        onUpdate();
        break;
      }
    }
  };
  window.addEventListener(LOCAL_FALLBACK_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(LOCAL_FALLBACK_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
