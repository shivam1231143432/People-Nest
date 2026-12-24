import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { dataUrlToBlob, SELFIE_RETENTION_MS } from '../utils/selfieCompression';

const ATTENDANCE_SELFIE_BUCKET = 'attendance-selfies';
const SELFIE_SIGNED_URL_TTL_SECONDS = 86400;

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

function readBrowserSupabaseEnv(): { url: string; anonKey: string } | null {
  const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  const rawAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (
    !rawUrl ||
    !rawAnonKey ||
    rawUrl === 'MY_SUPABASE_PROJECT_URL' ||
    rawAnonKey === 'MY_SUPABASE_ANON_KEY'
  ) {
    return null;
  }

  // Safety guard: refuse service_role JWTs if someone accidentally placed one in VITE_SUPABASE_ANON_KEY
  if (rawAnonKey.startsWith('sb_secret_')) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return { url: parsed.origin, anonKey: rawAnonKey };
  } catch {
    return null;
  }
}

export function isBrowserSupabaseConfigured(): boolean {
  return readBrowserSupabaseEnv() !== null;
}

export function getBrowserSupabaseClient(): SupabaseClient | null {
  const env = readBrowserSupabaseEnv();
  if (!env) return null;

  const cacheId = `${env.url}::${env.anonKey.slice(0, 12)}`;
  if (cachedClient && cachedKey === cacheId) {
    return cachedClient;
  }

  cachedClient = createClient(env.url, env.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedKey = cacheId;
  return cachedClient;
}

function sanitizePathSegment(raw: string, fallback: string, maxLen = 64): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

export interface DirectSelfieUploadResult {
  selfieUrl: string;
  storagePath: string;
  bucket: string;
  uploadedAtIso: string;
  expiresAtIso: string;
  sizeKb: number;
}

/**
 * Uploads a compressed JPEG selfie directly from the browser to Supabase Storage
 * (no server.ts /api/... route required). Gracefully returns null if client
 * Supabase env vars or Storage policies are not yet configured.
 */
export async function uploadAttendanceSelfieDirect(params: {
  companyId: string;
  employeeCode: string;
  workDate: string;
  actionType: 'clock_in' | 'clock_out' | 'break_in' | 'break_out';
  selfieDataUrl: string;
}): Promise<DirectSelfieUploadResult | null> {
  const supabase = getBrowserSupabaseClient();
  if (!supabase) return null;

  const blob = dataUrlToBlob(params.selfieDataUrl);
  if (!blob || blob.size === 0 || blob.size > 512 * 1024) {
    return null;
  }

  const safeCompany = sanitizePathSegment(params.companyId, 'peoplenest-hq');
  const safeEmp = sanitizePathSegment(params.employeeCode, 'emp');
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(params.workDate)
    ? params.workDate
    : new Date().toISOString().slice(0, 10);
  const rand = Math.random().toString(36).slice(2, 10);
  const storagePath = `${safeCompany}/${safeDate}/${safeEmp}_${params.actionType}_${Date.now()}_${rand}.jpg`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(ATTENDANCE_SELFIE_BUCKET)
      .upload(storagePath, blob, {
        contentType: 'image/jpeg',
        cacheControl: '86400',
        upsert: false,
      });

    if (uploadError) {
      return null;
    }

    let resolvedUrl = '';
    const { data: signedData, error: signedErr } = await supabase.storage
      .from(ATTENDANCE_SELFIE_BUCKET)
      .createSignedUrl(storagePath, SELFIE_SIGNED_URL_TTL_SECONDS);

    if (!signedErr && signedData?.signedUrl) {
      resolvedUrl = signedData.signedUrl;
    } else {
      const { data: publicData } = supabase.storage
        .from(ATTENDANCE_SELFIE_BUCKET)
        .getPublicUrl(storagePath);
      resolvedUrl = publicData?.publicUrl || '';
    }

    if (!resolvedUrl) return null;

    const uploadedAtIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + SELFIE_RETENTION_MS).toISOString();

    return {
      selfieUrl: resolvedUrl,
      storagePath,
      bucket: ATTENDANCE_SELFIE_BUCKET,
      uploadedAtIso,
      expiresAtIso,
      sizeKb: Math.round((blob.size / 1024) * 10) / 10,
    };
  } catch {
    return null;
  }
}

export interface DirectAttendanceUpsertInput {
  id: string;
  companyId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string;
  workDate: string;
  clockInTime: string;
  clockOutTime: string;
  breakDurationMinutes: number;
  totalWorkingMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  status: string;
  autoClosed?: boolean;
  hrReviewRequired?: boolean;
  selfieUrl?: string;
  clockOutSelfieUrl?: string;
  selfieStoragePath?: string;
  clockOutSelfieStoragePath?: string;
  selfieUploadedAt?: string;
  clockOutSelfieUploadedAt?: string;
  payload?: Record<string, unknown>;
}

/**
 * Directly writes a clock-in / attendance record into Supabase public.pn_attendance_records
 * from the browser (no server.ts /api/... route required). Non-blocking on failure.
 */
export async function upsertAttendanceRecordDirect(
  input: DirectAttendanceUpsertInput
): Promise<boolean> {
  const supabase = getBrowserSupabaseClient();
  if (!supabase) return false;

  try {
    const row: Record<string, unknown> = {
      id: input.id,
      company_id: input.companyId,
      employee_id: input.employeeId,
      employee_code: input.employeeCode,
      employee_name: input.employeeName,
      department_name: input.departmentName,
      work_date: input.workDate,
      clock_in_time: input.clockInTime,
      clock_out_time: input.clockOutTime,
      break_duration_minutes: Math.max(0, Math.round(input.breakDurationMinutes || 0)),
      total_working_minutes: Math.max(0, Math.round(input.totalWorkingMinutes || 0)),
      overtime_minutes: Math.max(0, Math.round(input.overtimeMinutes || 0)),
      late_minutes: Math.max(0, Math.round(input.lateMinutes || 0)),
      status: input.status,
      auto_closed: Boolean(input.autoClosed),
      hr_review_required: Boolean(input.hrReviewRequired),
      payload: input.payload ?? {},
      updated_at: new Date().toISOString(),
    };

    if (input.selfieUrl) row.selfie_url = input.selfieUrl;
    if (input.selfieStoragePath) row.selfie_storage_path = input.selfieStoragePath;
    if (input.selfieUploadedAt) row.selfie_uploaded_at = input.selfieUploadedAt;
    if (input.clockOutSelfieUrl) row.clock_out_selfie_url = input.clockOutSelfieUrl;
    if (input.clockOutSelfieStoragePath) {
      row.clock_out_selfie_storage_path = input.clockOutSelfieStoragePath;
    }
    if (input.clockOutSelfieUploadedAt) {
      row.clock_out_selfie_uploaded_at = input.clockOutSelfieUploadedAt;
    }

    const { error } = await supabase
      .from('pn_attendance_records')
      .upsert(row, { onConflict: 'id' });

    return !error;
  } catch {
    return false;
  }
}

/**
 * Directly updates an existing attendance row in Supabase (break or clock-out)
 * without overwriting clock-in selfie metadata or deleting the row.
 */
export async function updateAttendanceRecordDirect(
  id: string,
  updates: {
    clockOutTime?: string;
    breakDurationMinutes?: number;
    totalWorkingMinutes?: number;
    overtimeMinutes?: number;
    lateMinutes?: number;
    status?: string;
    clockOutSelfieUrl?: string;
    clockOutSelfieStoragePath?: string;
    clockOutSelfieUploadedAt?: string;
    payload?: Record<string, unknown>;
  }
): Promise<boolean> {
  const supabase = getBrowserSupabaseClient();
  if (!supabase || !id) return false;

  try {
    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (updates.clockOutTime !== undefined) patch.clock_out_time = updates.clockOutTime;
    if (updates.breakDurationMinutes !== undefined) {
      patch.break_duration_minutes = Math.max(0, Math.round(updates.breakDurationMinutes));
    }
    if (updates.totalWorkingMinutes !== undefined) {
      patch.total_working_minutes = Math.max(0, Math.round(updates.totalWorkingMinutes));
    }
    if (updates.overtimeMinutes !== undefined) {
      patch.overtime_minutes = Math.max(0, Math.round(updates.overtimeMinutes));
    }
    if (updates.lateMinutes !== undefined) {
      patch.late_minutes = Math.max(0, Math.round(updates.lateMinutes));
    }
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.clockOutSelfieUrl) patch.clock_out_selfie_url = updates.clockOutSelfieUrl;
    if (updates.clockOutSelfieStoragePath) {
      patch.clock_out_selfie_storage_path = updates.clockOutSelfieStoragePath;
    }
    if (updates.clockOutSelfieUploadedAt) {
      patch.clock_out_selfie_uploaded_at = updates.clockOutSelfieUploadedAt;
    }
    if (updates.payload) patch.payload = updates.payload;

    const { error } = await supabase
      .from('pn_attendance_records')
      .update(patch)
      .eq('id', id);

    return !error;
  } catch {
    return false;
  }
}
