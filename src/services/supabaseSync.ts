import { auth } from '../lib/firebase';
import type {
  FirestoreCompany,
} from './hrmsFirestore';
import type {
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
} from './workforceFirestore';
import type {
  FirestoreAttendanceCorrection,
  FirestoreAttendanceRecord,
  FirestoreTimesheetEntry,
} from './timeAttendanceFirestore';
import type {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreLeaveType,
} from './leaveNotificationsFirestore';
import type {
  FirestorePayrollRun,
  FirestorePayslipRecord,
  FirestoreSalaryAdvance,
  FirestoreSalaryStructure,
} from './payrollFirestore';
import type {
  FirestoreEmployeeDocument,
  FirestoreExpenseClaim,
  FirestoreHrLetterRecord,
  FirestorePerformanceGoal,
  FirestorePerformanceReview,
} from './growthDocsFirestore';

export interface SupabaseSyncStatus {
  configured: boolean;
  projectHost: string | null;
  tablesReady: boolean;
  rowCounts: Record<string, number>;
  message?: string;
}

export interface SupabaseWorkspaceSyncInput {
  companyId: string;
  company: FirestoreCompany | null;
  departments: FirestoreDepartment[];
  designations: FirestoreDesignation[];
  employees: FirestoreEmployee[];
  attendanceRecords: FirestoreAttendanceRecord[];
  attendanceCorrections: FirestoreAttendanceCorrection[];
  timesheets: FirestoreTimesheetEntry[];
  leaveTypes: FirestoreLeaveType[];
  leaveRequests: FirestoreLeaveRequest[];
  holidays: FirestoreHoliday[];
  salaryStructures: FirestoreSalaryStructure[];
  payrollRuns: FirestorePayrollRun[];
  payslips: FirestorePayslipRecord[];
  salaryAdvances: FirestoreSalaryAdvance[];
  expenseClaims: FirestoreExpenseClaim[];
  performanceGoals: FirestorePerformanceGoal[];
  performanceReviews: FirestorePerformanceReview[];
  hrLetters: FirestoreHrLetterRecord[];
  employeeDocuments?: FirestoreEmployeeDocument[];
}

export interface SupabaseSyncResult {
  syncedAtIso: string;
  totalRows: number;
  tables: Record<string, number>;
}

async function getAuthHeaders(): Promise<HeadersInit> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in is required before accessing Supabase synchronization.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

export async function fetchSupabaseSyncStatus(): Promise<SupabaseSyncStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/supabase/status', { headers });
  const data = (await res.json().catch(() => ({}))) as Partial<SupabaseSyncStatus> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Unable to check Supabase status (${res.status}).`);
  }
  return {
    configured: Boolean(data.configured),
    projectHost: data.projectHost ?? null,
    tablesReady: Boolean(data.tablesReady),
    rowCounts: data.rowCounts ?? {},
    message: data.message,
  };
}

export async function fetchSupabaseSchemaSql(): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/supabase/schema', { headers });
  const data = (await res.json().catch(() => ({}))) as { sql?: string; error?: string };
  if (!res.ok || !data.sql) {
    throw new Error(data.error || 'Unable to load Supabase SQL schema.');
  }
  return data.sql;
}

export async function syncWorkspaceToSupabase(
  payload: SupabaseWorkspaceSyncInput
): Promise<SupabaseSyncResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/supabase/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SupabaseSyncResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Supabase synchronization failed (${res.status}).`);
  }
  return {
    syncedAtIso: data.syncedAtIso || new Date().toISOString(),
    totalRows: Number(data.totalRows ?? 0),
    tables: data.tables ?? {},
  };
}

export interface UploadedAttendanceSelfieResult {
  selfieUrl: string;
  storagePath: string;
  bucket: string;
  uploadedAtIso: string;
  expiresAtIso: string;
  sizeKb: number;
}

export async function uploadAttendanceSelfie(params: {
  companyId: string;
  employeeCode: string;
  workDate: string;
  actionType: 'clock_in' | 'clock_out' | 'break_in' | 'break_out';
  selfieDataUrl: string;
}): Promise<UploadedAttendanceSelfieResult | null> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/attendance/upload-selfie', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    if (res.status === 503) {
      // Supabase Storage not configured on server; clock action proceeds gracefully.
      return null;
    }
    const data = (await res.json().catch(() => ({}))) as Partial<UploadedAttendanceSelfieResult> & {
      error?: string;
    };
    if (!res.ok || !data.selfieUrl) {
      return null;
    }
    return {
      selfieUrl: data.selfieUrl,
      storagePath: String(data.storagePath || ''),
      bucket: String(data.bucket || 'attendance-selfies'),
      uploadedAtIso: String(data.uploadedAtIso || new Date().toISOString()),
      expiresAtIso: String(
        data.expiresAtIso || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      ),
      sizeKb: Number(data.sizeKb ?? 0),
    };
  } catch {
    return null;
  }
}

export async function triggerSelfieCleanup(companyId: string): Promise<{
  deletedFiles: number;
  clearedRows: number;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/attendance/cleanup-selfies', {
    method: 'POST',
    headers,
    body: JSON.stringify({ companyId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    deletedFiles?: number;
    clearedRows?: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Selfie cleanup failed (${res.status}).`);
  }
  return {
    deletedFiles: Number(data.deletedFiles ?? 0),
    clearedRows: Number(data.clearedRows ?? 0),
  };
}

