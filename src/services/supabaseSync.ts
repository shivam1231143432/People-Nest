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

export interface SupabasePreapprovedUser {
  id: string;
  company_id: string;
  email: string;
  assigned_role: 'SUPER_ADMIN' | 'HR_ADMIN' | 'MANAGER' | 'EMPLOYEE';
  linked_employee_id: string | null;
  linked_employee_code: string | null;
  linked_employee_name: string | null;
  linked_department_name: string | null;
  status: 'active' | 'invited';
  claimed_uid: string | null;
  claimed_at: string | null;
  created_by_uid: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface SavePreapprovedUserInput {
  companyId: string;
  email: string;
  assignedRole: 'SUPER_ADMIN' | 'HR_ADMIN' | 'MANAGER' | 'EMPLOYEE';
  linkedEmployeeId?: string | null;
  linkedEmployeeCode?: string | null;
  linkedEmployeeName?: string | null;
  linkedDepartmentName?: string | null;
  status: 'active' | 'invited';
}

export async function fetchPreapprovedUsers(companyId: string): Promise<{
  users: SupabasePreapprovedUser[];
  tableMissing?: boolean;
  message?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/users/preapproved?companyId=${encodeURIComponent(companyId)}`, {
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as {
    users?: SupabasePreapprovedUser[];
    code?: string;
    error?: string;
  };
  if (res.status === 422 && data.code === 'TABLE_MISSING') {
    return { users: [], tableMissing: true, message: data.error };
  }
  if (!res.ok) {
    throw new Error(data.error || `Failed to load pre-approved emails (${res.status}).`);
  }
  return { users: data.users ?? [] };
}

export async function savePreapprovedUser(
  input: SavePreapprovedUserInput
): Promise<{ user: SupabasePreapprovedUser; updated: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/users/preapproved', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: SupabasePreapprovedUser;
    updated?: boolean;
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || `Failed to save pre-approved user (${res.status}).`);
  }
  return { user: data.user, updated: Boolean(data.updated) };
}

export async function updatePreapprovedUser(
  id: string,
  updates: Partial<SavePreapprovedUserInput> & { companyId: string }
): Promise<SupabasePreapprovedUser> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/users/preapproved/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(updates),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: SupabasePreapprovedUser;
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || `Failed to update pre-approved user (${res.status}).`);
  }
  return data.user;
}

export async function deletePreapprovedUser(id: string, companyId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/users/preapproved/${encodeURIComponent(id)}?companyId=${encodeURIComponent(companyId)}`,
    {
      method: 'DELETE',
      headers,
    }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to delete pre-approved user (${res.status}).`);
  }
}

export async function claimPreapprovedAccess(): Promise<{
  matched: boolean;
  entry: SupabasePreapprovedUser | null;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/auth/claim-preapproved', {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    return { matched: false, entry: null };
  }
  const data = (await res.json().catch(() => ({}))) as {
    matched?: boolean;
    entry?: SupabasePreapprovedUser | null;
  };
  return {
    matched: Boolean(data.matched),
    entry: data.entry ?? null,
  };
}


