import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  isFirestorePermissionError,
  mergeWithLocalFallback,
  removeLocalFallbackRecord,
  subscribeLocalFallbackUpdates,
  upsertLocalFallbackRecord,
} from '../lib/localFallbackStorage';
import {
  AttendanceCorrectionFormValues,
  ShiftAssignmentFormValues,
  ShiftTemplateFormValues,
  TimesheetFormValues,
} from '../lib/validation';
import { UserRole } from '../types/hrms';
import {
  FirestoreCompany,
  FirestoreCompanySettings,
  FirestoreUserProfile,
  writeAuditLog,
} from './hrmsFirestore';
import { FirestoreDepartment, FirestoreEmployee } from './workforceFirestore';
import type { VerifiedAttendanceBiometricProof } from './faceVerificationFirestore';
import {
  updateAttendanceRecordDirect,
  upsertAttendanceRecordDirect,
} from '../lib/supabaseClient';

export interface FirestoreShiftTemplate {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  managerUids: string[];
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  isRotational: boolean;
  rotationCycle: 'None' | 'Weekly' | 'Bi-Weekly' | 'Monthly';
  workingDays: string[];
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreShiftAssignment {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  scope: 'employee' | 'department';
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  employeeUid?: string;
  managerUid?: string;
  departmentId: string;
  departmentName: string;
  shiftId: string;
  shiftName: string;
  shiftStartTime: string;
  shiftEndTime: string;
  breakMinutes: number;
  isRotational: boolean;
  rotationPattern: 'Standard' | 'Weekly Rotation' | 'Bi-Weekly Rotation';
  effectiveFrom: string;
  effectiveTo?: string;
  status: 'active' | 'completed';
  assignedByUid: string;
  assignedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AttendanceStatus =
  | 'clocked_in'
  | 'on_break'
  | 'present'
  | 'late'
  | 'half_day'
  | 'absent';

export const MAX_DAILY_BREAKS = 12;

export const BREAK_LABEL_OPTIONS = [
  'Short Break',
  'Lunch Break',
  'Tea / Coffee',
  'Personal / Rest',
] as const;

export interface AttendanceBreakLog {
  id: string;
  label: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  breakInProofId: string;
  breakOutProofId: string;
  breakInConfidence: number;
  breakOutConfidence: number;
}

export type OvertimeApprovalStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface FirestoreAttendanceRecord {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentId: string;
  departmentName: string;
  workDate: string;
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  scheduledMinutes: number;
  clockInTime?: string;
  clockOutTime?: string;
  activeBreakStart?: string;
  breakDurationMinutes: number;
  breakLogs?: AttendanceBreakLog[];
  totalWorkingMinutes: number;
  overtimeMinutes: number;
  detectedOtMinutes?: number;
  approvedOtMinutes?: number;
  otStatus?: OvertimeApprovalStatus;
  otPayAmount?: number;
  otHourlyRate?: number;
  otMultiplier?: number;
  approvedBy?: string;
  approvedByUid?: string;
  approvedAt?: string;
  otRejectionReason?: string;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  status: AttendanceStatus;
  clockInFaceVerified?: boolean;
  clockInFaceConfidence?: number;
  clockInFaceMethod?: 'enrolled_match' | 'first_enrollment' | 'hr_correction';
  clockInFaceNote?: string;
  clockInVerifiedAt?: string;
  clockOutFaceVerified?: boolean;
  clockOutFaceConfidence?: number;
  clockOutFaceMethod?: 'enrolled_match' | 'first_enrollment' | 'hr_correction';
  clockOutFaceNote?: string;
  clockOutVerifiedAt?: string;
  breakInFaceVerified?: boolean;
  breakInFaceConfidence?: number;
  breakInFaceMethod?: 'enrolled_match' | 'first_enrollment' | 'hr_correction';
  breakInFaceNote?: string;
  breakInVerifiedAt?: string;
  breakInProofId?: string;
  breakOutFaceVerified?: boolean;
  breakOutFaceConfidence?: number;
  breakOutFaceMethod?: 'enrolled_match' | 'first_enrollment' | 'hr_correction';
  breakOutFaceNote?: string;
  breakOutVerifiedAt?: string;
  breakOutProofId?: string;
  notes?: string;
  otMinutes?: number;
  autoClosed?: boolean;
  autoClosedAt?: string;
  autoCloseReason?: string;
  hrReviewRequired?: boolean;
  hrReviewedBy?: string;
  hrReviewedAt?: string;
  selfieUrl?: string | null;
  selfieStoragePath?: string | null;
  selfieUploadedAt?: string | null;
  selfieExpiresAt?: string | null;
  clockOutSelfieUrl?: string | null;
  clockOutSelfieStoragePath?: string | null;
  clockOutSelfieUploadedAt?: string | null;
  clockOutSelfieExpiresAt?: string | null;
  selfieExpired?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreAttendanceCorrection {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  attendanceRecordId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentName: string;
  workDate: string;
  requestedClockIn: string;
  requestedClockOut: string;
  requestedBreakMinutes: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  requestType?: 'standard' | 'out_of_zone_clock_out';
  approvedClockOut?: string;
  outOfZoneGpsLat?: number;
  outOfZoneGpsLng?: number;
  outOfZoneDistanceMeters?: number;
  geofenceRadiusMeters?: number;
  outOfZoneSelfieDataUrl?: string;
  outOfZoneFaceVerified?: boolean;
  outOfZoneFaceConfidence?: number;
  outOfZoneCapturedAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TimesheetStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'correction_requested';

export interface FirestoreTimesheetEntry {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentName: string;
  workDate: string;
  weekKey: string;
  monthKey: string;
  projectName: string;
  taskTitle: string;
  hoursWorked: number;
  billable: boolean;
  notes?: string;
  status: TimesheetStatus;
  correctionReason?: string;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// ---------- Time & Attendance Calculations ----------

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function diffMinutesAcrossMidnight(startHHMM: string, endHHMM: string): number {
  const start = parseTimeToMinutes(startHHMM);
  const end = parseTimeToMinutes(endHHMM);
  if (end >= start) return end - start;
  return 24 * 60 - start + end;
}

export function formatMinutesAsDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

function normalizeBreakEntry(entry: Partial<AttendanceBreakLog>, index: number): AttendanceBreakLog {
  return {
    id: (entry.id || `break-${index + 1}`).slice(0, 32),
    label: (entry.label || `Break #${index + 1}`).trim().slice(0, 40) || `Break #${index + 1}`,
    startTime: entry.startTime || '00:00',
    endTime: entry.endTime || '',
    durationMinutes: Math.max(0, Math.min(480, Math.round(entry.durationMinutes ?? 0))),
    breakInProofId: (entry.breakInProofId || '').slice(0, 48),
    breakOutProofId: (entry.breakOutProofId || '').slice(0, 48),
    breakInConfidence: Math.max(0, Math.min(100, Math.round(entry.breakInConfidence ?? 0))),
    breakOutConfidence: Math.max(0, Math.min(100, Math.round(entry.breakOutConfidence ?? 0))),
  };
}

export function getEffectiveBreakLogs(record: FirestoreAttendanceRecord): AttendanceBreakLog[] {
  if (Array.isArray(record.breakLogs) && record.breakLogs.length > 0) {
    return record.breakLogs.map((b, idx) => normalizeBreakEntry(b, idx));
  }
  const hasLegacyBreak = Boolean(
    record.activeBreakStart ||
      record.breakDurationMinutes > 0 ||
      record.breakInFaceVerified ||
      record.breakOutFaceVerified
  );
  if (!hasLegacyBreak) return [];

  const legacyStart =
    record.activeBreakStart ||
    (record.breakInVerifiedAt && /^\d{2}:\d{2}/.test(record.breakInVerifiedAt.slice(11, 16))
      ? record.breakInVerifiedAt.slice(11, 16)
      : record.clockInTime || record.scheduledStartTime || '13:00');
  const legacyEnd = record.activeBreakStart
    ? ''
    : record.breakOutVerifiedAt && /^\d{2}:\d{2}/.test(record.breakOutVerifiedAt.slice(11, 16))
    ? record.breakOutVerifiedAt.slice(11, 16)
    : record.clockOutTime || '';

  return [
    normalizeBreakEntry(
      {
        id: 'break-1',
        label: 'Break #1',
        startTime: legacyStart,
        endTime: legacyEnd,
        durationMinutes: record.breakDurationMinutes || 0,
        breakInProofId: record.breakInProofId || '',
        breakOutProofId: record.breakOutProofId || '',
        breakInConfidence: record.breakInFaceConfidence ?? 0,
        breakOutConfidence: record.breakOutFaceConfidence ?? 0,
      },
      0
    ),
  ];
}

export function formatBreakTimelineSummary(record: FirestoreAttendanceRecord): string {
  const logs = getEffectiveBreakLogs(record);
  if (logs.length === 0) return 'None';
  return logs
    .map((b) =>
      b.endTime
        ? `${b.label}: ${b.startTime}-${b.endTime} (${b.durationMinutes}m)`
        : `${b.label}: ${b.startTime}-Active`
    )
    .join('; ');
}

export function getIsoWeekKey(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '2026-W01';
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function computeDetectedOvertimeAfterShiftEnd(params: {
  clockInTime: string;
  clockOutTime: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  graceMinutes: number;
}): number {
  const schedStart = parseTimeToMinutes(params.scheduledStartTime);
  const schedEnd = parseTimeToMinutes(params.scheduledEndTime);
  const schedSpan =
    schedEnd >= schedStart ? schedEnd - schedStart : 1440 - schedStart + schedEnd;
  const clockOutRel = diffMinutesAcrossMidnight(params.scheduledStartTime, params.clockOutTime);
  const grossWorked = diffMinutesAcrossMidnight(params.clockInTime, params.clockOutTime);
  const signedRelClockOut =
    clockOutRel > 1200 && grossWorked < 1200 ? clockOutRel - 1440 : clockOutRel;
  const minutesPastShiftEnd = signedRelClockOut - schedSpan;
  const safeGrace = Math.max(0, Math.round(params.graceMinutes ?? 15));
  if (minutesPastShiftEnd <= safeGrace) return 0;
  return Math.max(0, Math.min(960, Math.round(minutesPastShiftEnd)));
}

export function computeCompletedAttendanceMetrics(params: {
  clockInTime: string;
  clockOutTime: string;
  breakDurationMinutes: number;
  scheduledStartTime: string;
  scheduledEndTime: string;
  scheduledMinutes: number;
  lateGraceMinutes: number;
}): {
  totalWorkingMinutes: number;
  overtimeMinutes: number;
  detectedOtMinutes: number;
  approvedOtMinutes: number;
  otStatus: OvertimeApprovalStatus;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  status: AttendanceStatus;
} {
  const grossMinutes = diffMinutesAcrossMidnight(params.clockInTime, params.clockOutTime);
  const totalWorkingMinutes = Math.max(0, Math.min(1440, grossMinutes - params.breakDurationMinutes));
  const schedStart = parseTimeToMinutes(params.scheduledStartTime);
  const schedEnd = parseTimeToMinutes(params.scheduledEndTime);
  const clockInMin = parseTimeToMinutes(params.clockInTime);
  const clockOutMin = parseTimeToMinutes(params.clockOutTime);

  const lateMinutes = Math.max(0, Math.min(720, clockInMin - (schedStart + params.lateGraceMinutes)));
  const isOvernightShift = schedEnd < schedStart;
  const earlyDepartureMinutes = isOvernightShift
    ? Math.max(0, params.scheduledMinutes - totalWorkingMinutes)
    : Math.max(0, Math.min(720, schedEnd - clockOutMin));

  const detectedOtMinutes = computeDetectedOvertimeAfterShiftEnd({
    clockInTime: params.clockInTime,
    clockOutTime: params.clockOutTime,
    scheduledStartTime: params.scheduledStartTime,
    scheduledEndTime: params.scheduledEndTime,
    graceMinutes: params.lateGraceMinutes,
  });

  let status: AttendanceStatus = 'present';
  if (totalWorkingMinutes < Math.round(params.scheduledMinutes * 0.5)) {
    status = 'half_day';
  } else if (lateMinutes > 0) {
    status = 'late';
  }

  return {
    totalWorkingMinutes,
    overtimeMinutes: 0,
    detectedOtMinutes,
    approvedOtMinutes: 0,
    otStatus: detectedOtMinutes > 0 ? 'pending' : 'none',
    lateMinutes,
    earlyDepartureMinutes,
    status,
  };
}

function makeSlugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${clean || 'item'}-${suffix}`;
}

function buildHrAdminList(actor: FirestoreUserProfile): string[] {
  const ids = new Set<string>([actor.companyOwnerUid]);
  if (actor.role === UserRole.HR_ADMIN || actor.role === UserRole.SUPER_ADMIN) {
    ids.add(actor.uid);
  }
  return Array.from(ids).slice(0, 10);
}

function collectManagerUids(employees: FirestoreEmployee[], actor: FirestoreUserProfile): string[] {
  const uids = new Set<string>([actor.companyOwnerUid]);
  for (const emp of employees) {
    if (emp.managerUid) uids.add(emp.managerUid);
    if (emp.linkedUid) uids.add(emp.linkedUid);
  }
  return Array.from(uids).slice(0, 10);
}

export interface TargetAttendanceEmployee {
  id: string;
  employeeCode: string;
  fullName: string;
  employeeUid: string;
  managerUid: string;
  departmentId: string;
  departmentName: string;
}

export function resolveSelfEmployeeIdentity(
  actor: FirestoreUserProfile,
  employees: FirestoreEmployee[],
  departments: FirestoreDepartment[]
): TargetAttendanceEmployee {
  const linked =
    employees.find((e) => e.linkedUid === actor.uid) ??
    employees.find((e) => e.fullName.toLowerCase() === actor.displayName.toLowerCase());
  if (linked) {
    return {
      id: linked.id,
      employeeCode: linked.employeeCode,
      fullName: linked.fullName,
      employeeUid: linked.linkedUid || actor.uid,
      managerUid: linked.managerUid ?? '',
      departmentId: linked.departmentId,
      departmentName: linked.departmentName,
    };
  }
  return {
    id: `self-${actor.uid}`.slice(0, 64),
    employeeCode: actor.role === UserRole.SUPER_ADMIN ? 'EXEC-01' : 'SELF-01',
    fullName: actor.displayName,
    employeeUid: actor.uid,
    managerUid: '',
    departmentId: departments[0]?.id || 'dept-general',
    departmentName: actor.department || departments[0]?.name || 'General',
  };
}

export function resolveEmployeeShiftSchedule(
  emp: TargetAttendanceEmployee,
  assignments: FirestoreShiftAssignment[],
  company: FirestoreCompany | null
): {
  shiftName: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  scheduledMinutes: number;
} {
  const empAssign = assignments.find(
    (a) => a.status === 'active' && a.scope === 'employee' && a.employeeId === emp.id
  );
  const deptAssign = assignments.find(
    (a) => a.status === 'active' && a.scope === 'department' && a.departmentId === emp.departmentId
  );
  const chosen = empAssign ?? deptAssign;
  if (chosen) {
    const gross = diffMinutesAcrossMidnight(chosen.shiftStartTime, chosen.shiftEndTime);
    return {
      shiftName: chosen.shiftName,
      scheduledStartTime: chosen.shiftStartTime,
      scheduledEndTime: chosen.shiftEndTime,
      scheduledMinutes: Math.max(60, Math.min(960, gross - chosen.breakMinutes)),
    };
  }
  const start = company?.officeStartTime || '09:30';
  const end = company?.officeEndTime || '18:30';
  const gross = diffMinutesAcrossMidnight(start, end);
  return {
    shiftName: 'General Shift',
    scheduledStartTime: start,
    scheduledEndTime: end,
    scheduledMinutes: Math.max(60, Math.min(960, gross - 60)),
  };
}

// ---------- Subscriptions ----------

export function subscribeShifts(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreShiftTemplate[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/shifts`;
  const col = collection(db, 'companies', companyId, 'shifts');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : query(col, where('managerUids', 'array-contains', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreShiftTemplate)
        .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.name.localeCompare(b.name));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribeShiftAssignments(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreShiftAssignment[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/shift_assignments`;
  const col = collection(db, 'companies', companyId, 'shift_assignments');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : actor.role === UserRole.MANAGER
      ? query(col, where('managerUid', '==', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreShiftAssignment)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribeAttendanceRecords(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreAttendanceRecord[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/attendance_records`;
  const col = collection(db, 'companies', companyId, 'attendance_records');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : actor.role === UserRole.MANAGER
      ? query(col, where('managerUid', '==', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  let latestFirestoreItems: FirestoreAttendanceRecord[] = [];
  const matchesActor = (r: FirestoreAttendanceRecord) => {
    if (actor.role === UserRole.SUPER_ADMIN) {
      return r.companyOwnerUid === actor.uid || r.companyOwnerUid === actor.companyOwnerUid;
    }
    if (actor.role === UserRole.HR_ADMIN) {
      return (
        (Array.isArray(r.hrAdminUids) && r.hrAdminUids.includes(actor.uid)) ||
        r.companyOwnerUid === actor.companyOwnerUid
      );
    }
    if (actor.role === UserRole.MANAGER) {
      return r.managerUid === actor.uid || r.employeeUid === actor.uid;
    }
    return r.employeeUid === actor.uid;
  };

  const emitMerged = () => {
    const merged = mergeWithLocalFallback<FirestoreAttendanceRecord>(
      companyId,
      'attendance_records',
      latestFirestoreItems,
      matchesActor
    ).sort(
      (a, b) =>
        b.workDate.localeCompare(a.workDate) || a.employeeCode.localeCompare(b.employeeCode)
    );
    onData(merged);
  };

  emitMerged();
  const unsubLocal = subscribeLocalFallbackUpdates(companyId, ['attendance_records'], emitMerged);

  const unsubSnap = onSnapshot(
    q,
    (snap) => {
      latestFirestoreItems = snap.docs.map((d) => d.data() as FirestoreAttendanceRecord);
      emitMerged();
    },
    (error) => {
      emitMerged();
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );

  return () => {
    unsubSnap();
    unsubLocal();
  };
}

export function subscribeAttendanceCorrections(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreAttendanceCorrection[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/attendance_corrections`;
  const col = collection(db, 'companies', companyId, 'attendance_corrections');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : actor.role === UserRole.MANAGER
      ? query(col, where('managerUid', '==', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  let latestFirestoreItems: FirestoreAttendanceCorrection[] = [];
  const matchesActor = (c: FirestoreAttendanceCorrection) => {
    if (actor.role === UserRole.SUPER_ADMIN) {
      return c.companyOwnerUid === actor.uid || c.companyOwnerUid === actor.companyOwnerUid;
    }
    if (actor.role === UserRole.HR_ADMIN) {
      return (
        (Array.isArray(c.hrAdminUids) && c.hrAdminUids.includes(actor.uid)) ||
        c.companyOwnerUid === actor.companyOwnerUid
      );
    }
    if (actor.role === UserRole.MANAGER) {
      return c.managerUid === actor.uid || c.employeeUid === actor.uid;
    }
    return c.employeeUid === actor.uid;
  };

  const emitMerged = () => {
    const merged = mergeWithLocalFallback<FirestoreAttendanceCorrection>(
      companyId,
      'attendance_corrections',
      latestFirestoreItems,
      matchesActor
    ).sort((a, b) => b.workDate.localeCompare(a.workDate));
    onData(merged);
  };

  emitMerged();
  const unsubLocal = subscribeLocalFallbackUpdates(companyId, ['attendance_corrections'], emitMerged);

  const unsubSnap = onSnapshot(
    q,
    (snap) => {
      latestFirestoreItems = snap.docs.map((d) => d.data() as FirestoreAttendanceCorrection);
      emitMerged();
    },
    (error) => {
      emitMerged();
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );

  return () => {
    unsubSnap();
    unsubLocal();
  };
}

export function subscribeTimesheets(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreTimesheetEntry[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/timesheets`;
  const col = collection(db, 'companies', companyId, 'timesheets');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : actor.role === UserRole.MANAGER
      ? query(col, where('managerUid', '==', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreTimesheetEntry)
        .sort((a, b) => b.workDate.localeCompare(a.workDate));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

// ---------- Shift Management ----------

export async function createShiftTemplate(
  companyId: string,
  values: ShiftTemplateFormValues,
  employees: FirestoreEmployee[],
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('shift', values.code || values.name);
  const path = `companies/${companyId}/shifts/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'shifts', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      managerUids: collectManagerUids(employees, actor),
      name: values.name.slice(0, 80),
      code: values.code.toUpperCase().slice(0, 20),
      startTime: values.startTime,
      endTime: values.endTime,
      breakMinutes: Number(values.breakMinutes),
      isRotational: values.isRotational,
      rotationCycle: values.isRotational ? values.rotationCycle : 'None',
      workingDays: values.workingDays.slice(0, 7),
      status: values.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'SHIFT_CREATED',
      targetCollection: 'shifts',
      targetId: id,
      summary: `Created shift ${values.name} (${values.startTime}–${values.endTime}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateShiftTemplate(
  companyId: string,
  shift: FirestoreShiftTemplate,
  values: ShiftTemplateFormValues,
  employees: FirestoreEmployee[],
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/shifts/${shift.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'shifts', shift.id), {
      name: values.name.slice(0, 80),
      code: values.code.toUpperCase().slice(0, 20),
      startTime: values.startTime,
      endTime: values.endTime,
      breakMinutes: Number(values.breakMinutes),
      isRotational: values.isRotational,
      rotationCycle: values.isRotational ? values.rotationCycle : 'None',
      workingDays: values.workingDays.slice(0, 7),
      hrAdminUids: buildHrAdminList(actor),
      managerUids: collectManagerUids(employees, actor),
      status: values.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'SHIFT_UPDATED',
      targetCollection: 'shifts',
      targetId: shift.id,
      summary: `Updated shift ${values.name} (${values.startTime}–${values.endTime}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function assignShift(
  companyId: string,
  values: ShiftAssignmentFormValues,
  shift: FirestoreShiftTemplate,
  department: FirestoreDepartment,
  employee: FirestoreEmployee | undefined,
  existingActiveAssignments: FirestoreShiftAssignment[],
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('shftasgn', `${values.scope}-${department.code}`);
  const path = `companies/${companyId}/shift_assignments/${id}`;

  try {
    const batch = writeBatch(db);
    // Complete prior active assignments for the exact same employee or department scope to preserve clean shift history
    const prior = existingActiveAssignments.filter(
      (a) =>
        a.status === 'active' &&
        a.scope === values.scope &&
        (values.scope === 'employee'
          ? a.employeeId === employee?.id
          : a.departmentId === department.id)
    );
    for (const prev of prior) {
      batch.update(doc(db, 'companies', companyId, 'shift_assignments', prev.id), {
        effectiveTo: values.effectiveFrom,
        status: 'completed',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'companies', companyId, 'shift_assignments', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      scope: values.scope,
      employeeId: employee?.id ?? '',
      employeeCode: employee?.employeeCode ?? '',
      employeeName: employee?.fullName ?? '',
      employeeUid: employee?.linkedUid ?? '',
      managerUid:
        values.scope === 'employee'
          ? employee?.managerUid ?? ''
          : department.managerUid ?? '',
      departmentId: department.id,
      departmentName: department.name,
      shiftId: shift.id,
      shiftName: shift.name,
      shiftStartTime: shift.startTime,
      shiftEndTime: shift.endTime,
      breakMinutes: Number(shift.breakMinutes),
      isRotational: values.isRotational,
      rotationPattern: values.isRotational ? values.rotationPattern : 'Standard',
      effectiveFrom: values.effectiveFrom,
      effectiveTo: values.effectiveTo || '',
      status: 'active',
      assignedByUid: actor.uid,
      assignedByName: actor.displayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'SHIFT_ASSIGNED',
      targetCollection: 'shift_assignments',
      targetId: id,
      summary:
        values.scope === 'employee' && employee
          ? `Assigned ${shift.name} to ${employee.fullName} starting ${values.effectiveFrom}.`
          : `Assigned ${shift.name} to ${department.name} department starting ${values.effectiveFrom}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// ---------- Attendance Tracking & Corrections ----------

export async function clockInEmployee(params: {
  companyId: string;
  target: TargetAttendanceEmployee;
  schedule: {
    shiftName: string;
    scheduledStartTime: string;
    scheduledEndTime: string;
    scheduledMinutes: number;
  };
  lateGraceMinutes: number;
  actor: FirestoreUserProfile;
  faceVerification: VerifiedAttendanceBiometricProof;
  workDate?: string;
  clockInTime?: string;
}): Promise<string> {
  if (
    !params.faceVerification ||
    !params.faceVerification.verified ||
    !params.faceVerification.selfieDataUrl
  ) {
    throw new Error(
      'Mandatory facial recognition & selfie verification is required before clocking in.'
    );
  }

  const workDate = params.workDate || getTodayIsoDate();
  const nowHHMM = params.clockInTime || getCurrentHHMM();
  const recordId = `${params.target.id}_${workDate}`.slice(0, 128);
  const ref = doc(db, 'companies', params.companyId, 'attendance_records', recordId);
  const proofRef = doc(
    db,
    'companies',
    params.companyId,
    'attendance_records',
    recordId,
    'selfie_proofs',
    'clock_in'
  );
  const path = `companies/${params.companyId}/attendance_records/${recordId}`;

  const schedStart = parseTimeToMinutes(params.schedule.scheduledStartTime);
  const clockInMin = parseTimeToMinutes(nowHHMM);
  const lateMinutes = Math.max(
    0,
    Math.min(720, clockInMin - (schedStart + params.lateGraceMinutes))
  );
  const hrAdminUids = buildHrAdminList(params.actor);
  const safeEmployeeUid = (params.target.employeeUid || params.actor.uid).slice(0, 128);
  const confidence = Math.min(100, Math.max(0, Math.round(params.faceVerification.confidence)));
  const faceNote = params.faceVerification.reason.slice(0, 160);
  const verifiedAt = params.faceVerification.verifiedAtIso.slice(0, 40);

  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(ref);
      if (existingSnap.exists()) {
        throw new Error(
          `Attendance session already exists for ${params.target.fullName} on ${workDate}. Overlapping sessions are blocked.`
        );
      }

      tx.set(ref, {
        id: recordId,
        companyId: params.companyId,
        companyOwnerUid: params.actor.companyOwnerUid,
        hrAdminUids,
        employeeId: params.target.id,
        employeeCode: params.target.employeeCode,
        employeeName: params.target.fullName,
        employeeUid: safeEmployeeUid,
        managerUid: params.target.managerUid,
        departmentId: params.target.departmentId,
        departmentName: params.target.departmentName,
        workDate,
        shiftName: params.schedule.shiftName,
        scheduledStartTime: params.schedule.scheduledStartTime,
        scheduledEndTime: params.schedule.scheduledEndTime,
        scheduledMinutes: params.schedule.scheduledMinutes,
        clockInTime: nowHHMM,
        clockOutTime: '',
        activeBreakStart: '',
        breakDurationMinutes: 0,
        breakLogs: [],
        totalWorkingMinutes: 0,
        overtimeMinutes: 0,
        detectedOtMinutes: 0,
        approvedOtMinutes: 0,
        otStatus: 'none',
        otPayAmount: 0,
        lateMinutes,
        earlyDepartureMinutes: 0,
        status: lateMinutes > 0 ? 'late' : 'clocked_in',
        clockInFaceVerified: true,
        clockInFaceConfidence: confidence,
        clockInFaceMethod: params.faceVerification.method,
        clockInFaceNote: faceNote,
        clockInVerifiedAt: verifiedAt,
        ...(params.faceVerification.selfieUrl
          ? {
              selfieUrl: params.faceVerification.selfieUrl.slice(0, 1024),
              selfieStoragePath: (params.faceVerification.selfieStoragePath || '').slice(0, 240),
              selfieUploadedAt: (params.faceVerification.selfieUploadedAt || verifiedAt).slice(0, 40),
              selfieExpiresAt: (params.faceVerification.selfieExpiresAt || '').slice(0, 40),
              selfieExpired: false,
            }
          : {}),
        notes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const proofPayload: Record<string, unknown> = {
        id: 'clock_in',
        companyId: params.companyId,
        companyOwnerUid: params.actor.companyOwnerUid,
        hrAdminUids,
        attendanceRecordId: recordId,
        employeeId: params.target.id,
        employeeUid: safeEmployeeUid,
        proofType: 'clock_in',
        verified: true,
        confidence,
        method: params.faceVerification.method,
        reason: faceNote,
        capturedAt: verifiedAt,
        selfieDataUrl: params.faceVerification.selfieDataUrl,
        createdAt: serverTimestamp(),
      };
      if (typeof params.faceVerification.distanceMeters === 'number') {
        proofPayload.distanceMeters = Math.round(params.faceVerification.distanceMeters);
      }
      if (typeof params.faceVerification.geofenceRadiusMeters === 'number') {
        proofPayload.geofenceRadiusMeters = Math.round(params.faceVerification.geofenceRadiusMeters);
      }
      if (typeof params.faceVerification.geofenceVerified === 'boolean') {
        proofPayload.geofenceVerified = params.faceVerification.geofenceVerified;
      }

      tx.set(proofRef, proofPayload);
    });

    await writeAuditLog({
      companyId: params.companyId,
      companyOwnerUid: params.actor.companyOwnerUid,
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      actorRole: params.actor.role,
      action: 'ATTENDANCE_CLOCK_IN',
      targetCollection: 'attendance_records',
      targetId: recordId,
      summary: `${params.target.fullName} clocked in at ${nowHHMM} (${workDate}) with facial verification (${confidence}%).`,
    });

    // Save directly to Supabase public.pn_attendance_records from browser (Netlify-safe, no /api/ call)
    void upsertAttendanceRecordDirect({
      id: recordId,
      companyId: params.companyId,
      employeeId: params.target.id,
      employeeCode: params.target.employeeCode,
      employeeName: params.target.fullName,
      departmentName: params.target.departmentName,
      workDate,
      clockInTime: nowHHMM,
      clockOutTime: '',
      breakDurationMinutes: 0,
      totalWorkingMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes,
      status: lateMinutes > 0 ? 'late' : 'clocked_in',
      selfieUrl: params.faceVerification.selfieUrl,
      selfieStoragePath: params.faceVerification.selfieStoragePath,
      selfieUploadedAt: params.faceVerification.selfieUploadedAt || verifiedAt,
      payload: {
        shiftName: params.schedule.shiftName,
        clockInFaceVerified: true,
        clockInFaceConfidence: confidence,
        clockInFaceMethod: params.faceVerification.method,
        clockInVerifiedAt: verifiedAt,
        geofenceVerified: params.faceVerification.geofenceVerified ?? false,
        distanceMeters: params.faceVerification.distanceMeters,
        ...(params.faceVerification.selfieUrl
          ? {
              selfieUrl: params.faceVerification.selfieUrl,
              selfieStoragePath: params.faceVerification.selfieStoragePath || '',
              selfieUploadedAt: params.faceVerification.selfieUploadedAt || verifiedAt,
              selfieExpiresAt: params.faceVerification.selfieExpiresAt || '',
            }
          : {}),
      },
    });
    return recordId;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Overlapping sessions are blocked')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function startAttendanceBreak(
  companyId: string,
  record: FirestoreAttendanceRecord,
  actor: FirestoreUserProfile,
  faceVerification: VerifiedAttendanceBiometricProof,
  breakLabel?: string
): Promise<void> {
  if (record.clockOutTime) {
    throw new Error('Cannot start a break after clocking out.');
  }
  if (record.status === 'on_break' || record.activeBreakStart) {
    throw new Error('A break is already active. End the current break before starting another.');
  }
  if (!faceVerification || !faceVerification.verified || !faceVerification.selfieDataUrl) {
    throw new Error(
      'Mandatory facial recognition & selfie verification is required before starting a break.'
    );
  }

  const existingLogs = getEffectiveBreakLogs(record);
  if (existingLogs.length >= MAX_DAILY_BREAKS) {
    throw new Error(`Maximum of ${MAX_DAILY_BREAKS} breaks per daily attendance shift reached.`);
  }

  const nowHHMM = getCurrentHHMM();
  const confidence = Math.min(100, Math.max(0, Math.round(faceVerification.confidence)));
  const faceNote = faceVerification.reason.slice(0, 160);
  const verifiedAt = faceVerification.verifiedAtIso.slice(0, 40);
  const proofId = `break_in_${Date.now()}`.slice(0, 48);
  const nextIndex = existingLogs.length + 1;
  const resolvedLabel = (breakLabel?.trim() || `Break #${nextIndex}`).slice(0, 40);
  const nextBreakLogs: AttendanceBreakLog[] = [
    ...existingLogs,
    normalizeBreakEntry(
      {
        id: `break-${nextIndex}`,
        label: resolvedLabel,
        startTime: nowHHMM,
        endTime: '',
        durationMinutes: 0,
        breakInProofId: proofId,
        breakOutProofId: '',
        breakInConfidence: confidence,
        breakOutConfidence: 0,
      },
      nextIndex - 1
    ),
  ];
  const hrAdminUids = buildHrAdminList(actor);
  const path = `companies/${companyId}/attendance_records/${record.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      activeBreakStart: nowHHMM,
      breakLogs: nextBreakLogs,
      status: 'on_break',
      breakInFaceVerified: true,
      breakInFaceConfidence: confidence,
      breakInFaceMethod: faceVerification.method,
      breakInFaceNote: faceNote,
      breakInVerifiedAt: verifiedAt,
      breakInProofId: proofId,
      updatedAt: serverTimestamp(),
    });

    const proofPayload: Record<string, unknown> = {
      id: proofId,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      attendanceRecordId: record.id,
      employeeId: record.employeeId,
      employeeUid: (record.employeeUid || actor.uid).slice(0, 128),
      proofType: 'break_in',
      verified: true,
      confidence,
      method: faceVerification.method,
      reason: `${resolvedLabel}: ${faceNote}`.slice(0, 160),
      capturedAt: verifiedAt,
      selfieDataUrl: faceVerification.selfieDataUrl,
      createdAt: serverTimestamp(),
    };
    if (typeof faceVerification.distanceMeters === 'number') {
      proofPayload.distanceMeters = Math.round(faceVerification.distanceMeters);
    }
    if (typeof faceVerification.geofenceRadiusMeters === 'number') {
      proofPayload.geofenceRadiusMeters = Math.round(faceVerification.geofenceRadiusMeters);
    }
    if (typeof faceVerification.geofenceVerified === 'boolean') {
      proofPayload.geofenceVerified = faceVerification.geofenceVerified;
    }

    batch.set(
      doc(db, 'companies', companyId, 'attendance_records', record.id, 'selfie_proofs', proofId),
      proofPayload
    );
    await batch.commit();

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_BREAK_START',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary: `${record.employeeName} started ${resolvedLabel} (#${nextIndex}) at ${nowHHMM} with facial verification (${confidence}%).`,
    });

    void updateAttendanceRecordDirect(record.id, {
      status: 'on_break',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function endAttendanceBreak(
  companyId: string,
  record: FirestoreAttendanceRecord,
  actor: FirestoreUserProfile,
  faceVerification: VerifiedAttendanceBiometricProof
): Promise<void> {
  if (!record.activeBreakStart) {
    throw new Error('No active break found.');
  }
  if (!faceVerification || !faceVerification.verified || !faceVerification.selfieDataUrl) {
    throw new Error(
      'Mandatory facial recognition & selfie verification is required before ending a break.'
    );
  }

  const nowHHMM = getCurrentHHMM();
  const breakAdded = Math.max(
    0,
    Math.min(480, diffMinutesAcrossMidnight(record.activeBreakStart, nowHHMM))
  );
  const nextBreakTotal = Math.min(480, record.breakDurationMinutes + breakAdded);
  const confidence = Math.min(100, Math.max(0, Math.round(faceVerification.confidence)));
  const faceNote = faceVerification.reason.slice(0, 160);
  const verifiedAt = faceVerification.verifiedAtIso.slice(0, 40);
  const proofId = `break_out_${Date.now()}`.slice(0, 48);

  const existingLogs = getEffectiveBreakLogs(record);
  let openIdx = -1;
  for (let i = existingLogs.length - 1; i >= 0; i -= 1) {
    if (!existingLogs[i].endTime) {
      openIdx = i;
      break;
    }
  }
  const nextBreakLogs = [...existingLogs];
  let closedLabel = `Break #${Math.max(1, nextBreakLogs.length)}`;
  if (openIdx >= 0) {
    closedLabel = nextBreakLogs[openIdx].label;
    nextBreakLogs[openIdx] = normalizeBreakEntry(
      {
        ...nextBreakLogs[openIdx],
        endTime: nowHHMM,
        durationMinutes: breakAdded,
        breakOutProofId: proofId,
        breakOutConfidence: confidence,
      },
      openIdx
    );
  } else if (nextBreakLogs.length < MAX_DAILY_BREAKS) {
    const nextNum = nextBreakLogs.length + 1;
    closedLabel = `Break #${nextNum}`;
    nextBreakLogs.push(
      normalizeBreakEntry(
        {
          id: `break-${nextNum}`,
          label: closedLabel,
          startTime: record.activeBreakStart,
          endTime: nowHHMM,
          durationMinutes: breakAdded,
          breakInProofId: record.breakInProofId || '',
          breakOutProofId: proofId,
          breakInConfidence: record.breakInFaceConfidence ?? 0,
          breakOutConfidence: confidence,
        },
        nextNum - 1
      )
    );
  }

  const hrAdminUids = buildHrAdminList(actor);
  const path = `companies/${companyId}/attendance_records/${record.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      activeBreakStart: '',
      breakDurationMinutes: nextBreakTotal,
      breakLogs: nextBreakLogs,
      status: record.lateMinutes > 0 ? 'late' : 'clocked_in',
      breakOutFaceVerified: true,
      breakOutFaceConfidence: confidence,
      breakOutFaceMethod: faceVerification.method,
      breakOutFaceNote: faceNote,
      breakOutVerifiedAt: verifiedAt,
      breakOutProofId: proofId,
      updatedAt: serverTimestamp(),
    });

    const proofPayload: Record<string, unknown> = {
      id: proofId,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      attendanceRecordId: record.id,
      employeeId: record.employeeId,
      employeeUid: (record.employeeUid || actor.uid).slice(0, 128),
      proofType: 'break_out',
      verified: true,
      confidence,
      method: faceVerification.method,
      reason: `${closedLabel}: ${faceNote}`.slice(0, 160),
      capturedAt: verifiedAt,
      selfieDataUrl: faceVerification.selfieDataUrl,
      createdAt: serverTimestamp(),
    };
    if (typeof faceVerification.distanceMeters === 'number') {
      proofPayload.distanceMeters = Math.round(faceVerification.distanceMeters);
    }
    if (typeof faceVerification.geofenceRadiusMeters === 'number') {
      proofPayload.geofenceRadiusMeters = Math.round(faceVerification.geofenceRadiusMeters);
    }
    if (typeof faceVerification.geofenceVerified === 'boolean') {
      proofPayload.geofenceVerified = faceVerification.geofenceVerified;
    }

    batch.set(
      doc(db, 'companies', companyId, 'attendance_records', record.id, 'selfie_proofs', proofId),
      proofPayload
    );
    await batch.commit();

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_BREAK_END',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary: `${record.employeeName} ended ${closedLabel} (${breakAdded}m, total ${nextBreakTotal}m) with facial verification (${confidence}%).`,
    });

    void updateAttendanceRecordDirect(record.id, {
      breakDurationMinutes: nextBreakTotal,
      status: record.lateMinutes > 0 ? 'late' : 'clocked_in',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function clockOutEmployee(
  companyId: string,
  record: FirestoreAttendanceRecord,
  settings: FirestoreCompanySettings | null,
  actor: FirestoreUserProfile,
  faceVerification: VerifiedAttendanceBiometricProof,
  overrideClockOutHHMM?: string
): Promise<void> {
  if (record.clockOutTime) {
    throw new Error('This attendance session has already clocked out.');
  }
  if (!faceVerification || !faceVerification.verified || !faceVerification.selfieDataUrl) {
    throw new Error(
      'Mandatory facial recognition & selfie verification is required before clocking out.'
    );
  }

  const nowHHMM = overrideClockOutHHMM || getCurrentHHMM();
  let breakTotal = record.breakDurationMinutes;
  const nextBreakLogs = getEffectiveBreakLogs(record);
  if (record.activeBreakStart) {
    const activeBreakMins = Math.max(
      0,
      Math.min(480, diffMinutesAcrossMidnight(record.activeBreakStart, nowHHMM))
    );
    breakTotal = Math.min(480, breakTotal + activeBreakMins);
    for (let i = nextBreakLogs.length - 1; i >= 0; i -= 1) {
      if (!nextBreakLogs[i].endTime) {
        nextBreakLogs[i] = normalizeBreakEntry(
          {
            ...nextBreakLogs[i],
            endTime: nowHHMM,
            durationMinutes: activeBreakMins,
          },
          i
        );
        break;
      }
    }
  }

  const metrics = computeCompletedAttendanceMetrics({
    clockInTime: record.clockInTime || record.scheduledStartTime,
    clockOutTime: nowHHMM,
    breakDurationMinutes: breakTotal,
    scheduledStartTime: record.scheduledStartTime,
    scheduledEndTime: record.scheduledEndTime,
    scheduledMinutes: record.scheduledMinutes,
    lateGraceMinutes: settings?.lateGraceMinutes ?? 15,
  });

  const confidence = Math.min(100, Math.max(0, Math.round(faceVerification.confidence)));
  const faceNote = faceVerification.reason.slice(0, 160);
  const verifiedAt = faceVerification.verifiedAtIso.slice(0, 40);
  const hrAdminUids = buildHrAdminList(actor);
  const path = `companies/${companyId}/attendance_records/${record.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      clockOutTime: nowHHMM,
      activeBreakStart: '',
      breakDurationMinutes: breakTotal,
      breakLogs: nextBreakLogs,
      totalWorkingMinutes: metrics.totalWorkingMinutes,
      overtimeMinutes: 0,
      detectedOtMinutes: metrics.detectedOtMinutes,
      approvedOtMinutes: 0,
      otStatus: metrics.otStatus,
      otPayAmount: 0,
      lateMinutes: metrics.lateMinutes,
      earlyDepartureMinutes: metrics.earlyDepartureMinutes,
      status: metrics.status,
      clockOutFaceVerified: true,
      clockOutFaceConfidence: confidence,
      clockOutFaceMethod: faceVerification.method,
      clockOutFaceNote: faceNote,
      clockOutVerifiedAt: verifiedAt,
      ...(faceVerification.selfieUrl
        ? {
            clockOutSelfieUrl: faceVerification.selfieUrl.slice(0, 1024),
            clockOutSelfieStoragePath: (faceVerification.selfieStoragePath || '').slice(0, 240),
            clockOutSelfieUploadedAt: (faceVerification.selfieUploadedAt || verifiedAt).slice(0, 40),
            clockOutSelfieExpiresAt: (faceVerification.selfieExpiresAt || '').slice(0, 40),
          }
        : {}),
      updatedAt: serverTimestamp(),
    });

    const proofPayload: Record<string, unknown> = {
      id: 'clock_out',
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      attendanceRecordId: record.id,
      employeeId: record.employeeId,
      employeeUid: (record.employeeUid || actor.uid).slice(0, 128),
      proofType: 'clock_out',
      verified: true,
      confidence,
      method: faceVerification.method,
      reason: faceNote,
      capturedAt: verifiedAt,
      selfieDataUrl: faceVerification.selfieDataUrl,
      createdAt: serverTimestamp(),
    };
    if (typeof faceVerification.distanceMeters === 'number') {
      proofPayload.distanceMeters = Math.round(faceVerification.distanceMeters);
    }
    if (typeof faceVerification.geofenceRadiusMeters === 'number') {
      proofPayload.geofenceRadiusMeters = Math.round(faceVerification.geofenceRadiusMeters);
    }
    if (typeof faceVerification.geofenceVerified === 'boolean') {
      proofPayload.geofenceVerified = faceVerification.geofenceVerified;
    }

    batch.set(
      doc(db, 'companies', companyId, 'attendance_records', record.id, 'selfie_proofs', 'clock_out'),
      proofPayload
    );
    await batch.commit();

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_CLOCK_OUT',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary: `${record.employeeName} clocked out at ${nowHHMM} (${formatMinutesAsDuration(metrics.totalWorkingMinutes)} worked${
        metrics.detectedOtMinutes > 0
          ? `, ${metrics.detectedOtMinutes}m OT pending admin approval`
          : ''
      }) with facial verification (${confidence}%).`,
    });

    void upsertAttendanceRecordDirect({
      id: record.id,
      companyId,
      employeeId: record.employeeId,
      employeeCode: record.employeeCode,
      employeeName: record.employeeName,
      departmentName: record.departmentName,
      workDate: record.workDate,
      clockInTime: record.clockInTime || '',
      clockOutTime: nowHHMM,
      breakDurationMinutes: breakTotal,
      totalWorkingMinutes: metrics.totalWorkingMinutes,
      overtimeMinutes: metrics.detectedOtMinutes,
      lateMinutes: metrics.lateMinutes,
      status: metrics.status,
      selfieUrl: record.selfieUrl || undefined,
      selfieStoragePath: record.selfieStoragePath || undefined,
      selfieUploadedAt: record.selfieUploadedAt || undefined,
      clockOutSelfieUrl: faceVerification.selfieUrl,
      clockOutSelfieStoragePath: faceVerification.selfieStoragePath,
      clockOutSelfieUploadedAt: faceVerification.selfieUrl
        ? faceVerification.selfieUploadedAt || verifiedAt
        : undefined,
      payload: {
        shiftName: record.shiftName,
        clockInFaceVerified: record.clockInFaceVerified ?? true,
        clockOutFaceVerified: true,
        clockOutFaceConfidence: confidence,
        clockOutFaceMethod: faceVerification.method,
        clockOutVerifiedAt: verifiedAt,
        geofenceVerified: faceVerification.geofenceVerified ?? false,
        distanceMeters: faceVerification.distanceMeters,
        ...(record.selfieUrl ? { selfieUrl: record.selfieUrl } : {}),
        ...(faceVerification.selfieUrl
          ? {
              clockOutSelfieUrl: faceVerification.selfieUrl,
              clockOutSelfieStoragePath: faceVerification.selfieStoragePath || '',
              clockOutSelfieUploadedAt: faceVerification.selfieUploadedAt || verifiedAt,
              clockOutSelfieExpiresAt: faceVerification.selfieExpiresAt || '',
            }
          : {}),
      },
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveAttendanceOvertimeDecision(params: {
  companyId: string;
  record: FirestoreAttendanceRecord;
  decision: 'approved' | 'rejected';
  approvedOtMinutes: number;
  otPayAmount: number;
  otHourlyRate: number;
  otMultiplier: number;
  rejectionReason?: string;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const {
    companyId,
    record,
    decision,
    approvedOtMinutes,
    otPayAmount,
    otHourlyRate,
    otMultiplier,
    rejectionReason = '',
    actor,
  } = params;
  const path = `companies/${companyId}/attendance_records/${record.id}`;
  const approvedAt = new Date().toISOString().slice(0, 40);
  const safeApprovedMinutes =
    decision === 'approved' ? Math.max(0, Math.min(960, Math.round(approvedOtMinutes))) : 0;
  const safePayAmount =
    decision === 'approved' ? Math.max(0, Math.min(10000000, Math.round(otPayAmount))) : 0;
  const hrAdminUids = buildHrAdminList(actor);
  const otPatch = {
    otStatus: decision,
    approvedOtMinutes: safeApprovedMinutes,
    overtimeMinutes: safeApprovedMinutes,
    otPayAmount: safePayAmount,
    otHourlyRate: Math.max(0, Math.round(otHourlyRate * 100) / 100),
    otMultiplier: Math.max(0, Math.round(otMultiplier * 100) / 100),
    approvedBy: actor.displayName.slice(0, 120),
    approvedByUid: actor.uid.slice(0, 128),
    approvedAt,
    otRejectionReason: decision === 'rejected' ? rejectionReason.slice(0, 240) : '',
    hrAdminUids,
  };

  try {
    await updateDoc(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      ...otPatch,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_records', record.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_records', {
        ...record,
        ...otPatch,
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceRecord);
      return approvedAt;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: decision === 'approved' ? 'ATTENDANCE_OT_APPROVED' : 'ATTENDANCE_OT_REJECTED',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary:
        decision === 'approved'
          ? `Approved ${safeApprovedMinutes}m overtime (${otMultiplier}x, payout ${safePayAmount}) for ${record.employeeName} on ${record.workDate}.`
          : `Rejected detected overtime (${record.detectedOtMinutes ?? 0}m) for ${record.employeeName} on ${record.workDate}.`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }

  return approvedAt;
}

export async function submitAttendanceCorrection(
  companyId: string,
  values: AttendanceCorrectionFormValues,
  target: TargetAttendanceEmployee,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('attcorr', `${target.employeeCode}-${values.workDate}`);
  const attendanceRecordId = values.attendanceRecordId || `${target.id}_${values.workDate}`;
  const path = `companies/${companyId}/attendance_corrections/${id}`;
  const correctionBase: Omit<FirestoreAttendanceCorrection, 'createdAt' | 'updatedAt'> = {
    id,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids: buildHrAdminList(actor),
    attendanceRecordId,
    employeeId: target.id,
    employeeCode: target.employeeCode,
    employeeName: target.fullName,
    employeeUid: target.employeeUid || actor.uid,
    managerUid: target.managerUid,
    departmentName: target.departmentName,
    workDate: values.workDate,
    requestedClockIn: values.requestedClockIn,
    requestedClockOut: values.requestedClockOut,
    requestedBreakMinutes: Number(values.requestedBreakMinutes),
    reason: values.reason.slice(0, 300),
    status: 'pending',
    reviewedByUid: '',
    reviewedByName: '',
    reviewNote: '',
  };

  try {
    await setDoc(doc(db, 'companies', companyId, 'attendance_corrections', id), {
      ...correctionBase,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_corrections', id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_corrections', {
        ...correctionBase,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceCorrection);
      return id;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_CORRECTION_SUBMITTED',
      targetCollection: 'attendance_corrections',
      targetId: id,
      summary: `${target.fullName} requested correction for ${values.workDate} (${values.requestedClockIn}–${values.requestedClockOut}).`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
  return id;
}

export interface OutOfZoneClockOutParams {
  companyId: string;
  record: FirestoreAttendanceRecord;
  claimedClockOut: string;
  reason: string;
  selfieDataUrl: string;
  faceVerified: boolean;
  faceConfidence: number;
  capturedAtIso: string;
  gps: {
    latitude?: number;
    longitude?: number;
    distanceMeters?: number;
    radiusMeters: number;
  };
  actor: FirestoreUserProfile;
}

export async function submitOutOfZoneClockOutRequest(
  params: OutOfZoneClockOutParams
): Promise<string> {
  const {
    companyId,
    record,
    claimedClockOut,
    reason,
    selfieDataUrl,
    faceVerified,
    faceConfidence,
    capturedAtIso,
    gps,
    actor,
  } = params;

  const trimmedReason = reason.trim();
  if (trimmedReason.length < 4) {
    throw new Error('Please provide a reason (at least 4 characters) for out-of-zone clock-out.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(claimedClockOut)) {
    throw new Error('Enter a valid departure time in 24-hour HH:MM format.');
  }
  if (!selfieDataUrl) {
    throw new Error('Live selfie capture is required for an out-of-zone clock-out request.');
  }

  const id = makeSlugId('oozcorr', `${record.employeeCode}-${record.workDate}`);
  const path = `companies/${companyId}/attendance_corrections/${id}`;
  const requestedClockIn = record.clockInTime || record.scheduledStartTime || '09:30';
  const safeDistance =
    typeof gps.distanceMeters === 'number' && Number.isFinite(gps.distanceMeters)
      ? Math.max(0, Math.round(gps.distanceMeters))
      : undefined;
  const safeLat =
    typeof gps.latitude === 'number' && Number.isFinite(gps.latitude)
      ? Number(gps.latitude.toFixed(6))
      : undefined;
  const safeLng =
    typeof gps.longitude === 'number' && Number.isFinite(gps.longitude)
      ? Number(gps.longitude.toFixed(6))
      : undefined;
  const safeRadius = Math.max(50, Math.min(5000, Math.round(gps.radiusMeters || 200)));

  const correctionBase: Omit<FirestoreAttendanceCorrection, 'createdAt' | 'updatedAt'> = {
    id,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids: buildHrAdminList(actor),
    attendanceRecordId: record.id,
    employeeId: record.employeeId,
    employeeCode: record.employeeCode,
    employeeName: record.employeeName,
    employeeUid: record.employeeUid || actor.uid,
    managerUid: record.managerUid ?? '',
    departmentName: record.departmentName,
    workDate: record.workDate,
    requestedClockIn,
    requestedClockOut: claimedClockOut,
    requestedBreakMinutes: Math.max(0, Math.min(480, Math.round(record.breakDurationMinutes || 0))),
    reason: trimmedReason.slice(0, 300),
    status: 'pending',
    reviewedByUid: '',
    reviewedByName: '',
    reviewNote: '',
    requestType: 'out_of_zone_clock_out',
    ...(safeLat !== undefined ? { outOfZoneGpsLat: safeLat } : {}),
    ...(safeLng !== undefined ? { outOfZoneGpsLng: safeLng } : {}),
    ...(safeDistance !== undefined ? { outOfZoneDistanceMeters: safeDistance } : {}),
    geofenceRadiusMeters: safeRadius,
    outOfZoneSelfieDataUrl: selfieDataUrl.slice(0, 120000),
    outOfZoneFaceVerified: Boolean(faceVerified),
    outOfZoneFaceConfidence: Math.max(0, Math.min(100, Math.round(faceConfidence))),
    outOfZoneCapturedAt: capturedAtIso.slice(0, 40),
  };

  try {
    await setDoc(doc(db, 'companies', companyId, 'attendance_corrections', id), {
      ...correctionBase,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_corrections', id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_corrections', {
        ...correctionBase,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceCorrection);
      return id;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_OUT_OF_ZONE_CLOCK_OUT_REQUESTED',
      targetCollection: 'attendance_corrections',
      targetId: id,
      summary: `${record.employeeName} requested out-of-zone clock-out (${claimedClockOut} on ${record.workDate}, ${
        safeDistance !== undefined ? `${safeDistance}m from office` : 'outside zone'
      }).`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }

  return id;
}

export async function reviewAttendanceCorrection(
  companyId: string,
  correction: FirestoreAttendanceCorrection,
  decision: 'approved' | 'rejected',
  reviewNote: string,
  existingRecord: FirestoreAttendanceRecord | undefined,
  employees: FirestoreEmployee[],
  assignments: FirestoreShiftAssignment[],
  company: FirestoreCompany | null,
  settings: FirestoreCompanySettings | null,
  actor: FirestoreUserProfile,
  approvedClockOutOverride?: string
): Promise<void> {
  const corrPath = `companies/${companyId}/attendance_corrections/${correction.id}`;
  const recPath = `companies/${companyId}/attendance_records/${correction.attendanceRecordId}`;
  const cleanReviewNote = reviewNote.slice(0, 240);
  const finalClockOut =
    decision === 'approved' &&
    approvedClockOutOverride &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(approvedClockOutOverride)
      ? approvedClockOutOverride
      : correction.requestedClockOut;

  const corrPatch: Partial<FirestoreAttendanceCorrection> = {
    status: decision,
    reviewedByUid: actor.uid,
    reviewedByName: actor.displayName,
    reviewNote: cleanReviewNote,
    ...(decision === 'approved' ? { approvedClockOut: finalClockOut } : {}),
  };

  let preparedRecordUpdate:
    | { mode: 'update'; payload: Partial<FirestoreAttendanceRecord>; merged: FirestoreAttendanceRecord }
    | { mode: 'create'; payload: Omit<FirestoreAttendanceRecord, 'createdAt' | 'updatedAt'> }
    | null = null;

  let proofMirrorPayload: Record<string, unknown> | null = null;

  if (decision === 'approved') {
    const empDir = employees.find((e) => e.id === correction.employeeId);
    const targetEmp: TargetAttendanceEmployee = empDir
      ? {
          id: empDir.id,
          employeeCode: empDir.employeeCode,
          fullName: empDir.fullName,
          employeeUid: empDir.linkedUid || correction.employeeUid || actor.uid,
          managerUid: empDir.managerUid ?? '',
          departmentId: empDir.departmentId,
          departmentName: empDir.departmentName,
        }
      : {
          id: correction.employeeId,
          employeeCode: correction.employeeCode,
          fullName: correction.employeeName,
          employeeUid: correction.employeeUid || actor.uid,
          managerUid: correction.managerUid ?? '',
          departmentId: existingRecord?.departmentId || 'dept-general',
          departmentName: correction.departmentName,
        };

    const schedule = existingRecord
      ? {
          shiftName: existingRecord.shiftName,
          scheduledStartTime: existingRecord.scheduledStartTime,
          scheduledEndTime: existingRecord.scheduledEndTime,
          scheduledMinutes: existingRecord.scheduledMinutes,
        }
      : resolveEmployeeShiftSchedule(targetEmp, assignments, company);

    let effectiveBreakDuration = correction.requestedBreakMinutes;
    let nextBreakLogs = existingRecord ? getEffectiveBreakLogs(existingRecord) : [];
    if (existingRecord?.activeBreakStart) {
      const openBreakAdded = Math.max(
        0,
        Math.min(480, diffMinutesAcrossMidnight(existingRecord.activeBreakStart, finalClockOut))
      );
      for (let i = nextBreakLogs.length - 1; i >= 0; i -= 1) {
        if (!nextBreakLogs[i].endTime) {
          nextBreakLogs[i] = normalizeBreakEntry(
            {
              ...nextBreakLogs[i],
              endTime: finalClockOut,
              durationMinutes: openBreakAdded,
            },
            i
          );
          break;
        }
      }
      if (effectiveBreakDuration === existingRecord.breakDurationMinutes) {
        effectiveBreakDuration = Math.min(480, effectiveBreakDuration + openBreakAdded);
      }
    }

    const metrics = computeCompletedAttendanceMetrics({
      clockInTime: correction.requestedClockIn,
      clockOutTime: finalClockOut,
      breakDurationMinutes: effectiveBreakDuration,
      scheduledStartTime: schedule.scheduledStartTime,
      scheduledEndTime: schedule.scheduledEndTime,
      scheduledMinutes: schedule.scheduledMinutes,
      lateGraceMinutes: settings?.lateGraceMinutes ?? 15,
    });

    const reviewedAtIso = new Date().toISOString().slice(0, 40);
    const isOutOfZone = correction.requestType === 'out_of_zone_clock_out';
    const hasOutOfZoneSelfie = Boolean(isOutOfZone && correction.outOfZoneSelfieDataUrl);

    if (hasOutOfZoneSelfie) {
      proofMirrorPayload = {
        id: 'clock_out',
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids: buildHrAdminList(actor),
        attendanceRecordId: correction.attendanceRecordId,
        employeeId: targetEmp.id,
        employeeUid: targetEmp.employeeUid,
        proofType: 'clock_out',
        verified: true,
        confidence: Math.max(0, Math.min(100, Math.round(correction.outOfZoneFaceConfidence ?? 90))),
        method: 'hr_correction',
        reason: `Out-of-zone clock-out approved (${correction.outOfZoneDistanceMeters ?? 0}m from office) by ${actor.displayName}`.slice(
          0,
          160
        ),
        capturedAt: correction.outOfZoneCapturedAt || reviewedAtIso,
        ...(typeof correction.outOfZoneDistanceMeters === 'number'
          ? { distanceMeters: Math.round(correction.outOfZoneDistanceMeters) }
          : {}),
        ...(typeof correction.geofenceRadiusMeters === 'number'
          ? { geofenceRadiusMeters: Math.round(correction.geofenceRadiusMeters) }
          : {}),
        geofenceVerified: false,
        selfieDataUrl: correction.outOfZoneSelfieDataUrl,
        createdAt: serverTimestamp(),
      };
    }

    if (existingRecord) {
      const updateFields: Partial<FirestoreAttendanceRecord> = {
        clockInTime: correction.requestedClockIn,
        clockOutTime: finalClockOut,
        activeBreakStart: '',
        breakDurationMinutes: effectiveBreakDuration,
        breakLogs: nextBreakLogs,
        totalWorkingMinutes: metrics.totalWorkingMinutes,
        overtimeMinutes: 0,
        otMinutes: 0,
        detectedOtMinutes: metrics.detectedOtMinutes,
        approvedOtMinutes: 0,
        otStatus: metrics.otStatus,
        otPayAmount: 0,
        approvedBy: '',
        approvedByUid: '',
        approvedAt: '',
        otRejectionReason: '',
        lateMinutes: metrics.lateMinutes,
        earlyDepartureMinutes: metrics.earlyDepartureMinutes,
        status: metrics.status,
        clockOutFaceMethod: 'hr_correction',
        clockOutFaceVerified: hasOutOfZoneSelfie
          ? Boolean(correction.outOfZoneFaceVerified ?? true)
          : existingRecord.clockOutFaceVerified ?? false,
        ...(hasOutOfZoneSelfie
          ? {
              clockOutFaceConfidence: correction.outOfZoneFaceConfidence ?? 90,
              clockOutFaceNote: `Approved out-of-zone (${correction.outOfZoneDistanceMeters ?? 0}m) by ${actor.displayName}`.slice(
                0,
                160
              ),
              clockOutVerifiedAt: correction.outOfZoneCapturedAt || reviewedAtIso,
            }
          : {}),
        autoClosed: existingRecord.autoClosed ?? false,
        hrReviewRequired: false,
        hrReviewedBy: actor.displayName.slice(0, 120),
        hrReviewedAt: reviewedAtIso,
        notes: (isOutOfZone
          ? `Out-of-zone clock-out approved (${finalClockOut}) by ${actor.displayName}`
          : `Corrected (${actor.displayName})`
        ).slice(0, 240),
      };
      preparedRecordUpdate = {
        mode: 'update',
        payload: updateFields,
        merged: {
          ...existingRecord,
          ...updateFields,
          updatedAt: Timestamp.now(),
        },
      };
    } else {
      const createPayload: Omit<FirestoreAttendanceRecord, 'createdAt' | 'updatedAt'> = {
        id: correction.attendanceRecordId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids: buildHrAdminList(actor),
        employeeId: targetEmp.id,
        employeeCode: targetEmp.employeeCode,
        employeeName: targetEmp.fullName,
        employeeUid: targetEmp.employeeUid,
        managerUid: targetEmp.managerUid,
        departmentId: targetEmp.departmentId,
        departmentName: targetEmp.departmentName,
        workDate: correction.workDate,
        shiftName: schedule.shiftName,
        scheduledStartTime: schedule.scheduledStartTime,
        scheduledEndTime: schedule.scheduledEndTime,
        scheduledMinutes: schedule.scheduledMinutes,
        clockInTime: correction.requestedClockIn,
        clockOutTime: finalClockOut,
        activeBreakStart: '',
        breakDurationMinutes: effectiveBreakDuration,
        breakLogs: [],
        totalWorkingMinutes: metrics.totalWorkingMinutes,
        overtimeMinutes: 0,
        otMinutes: 0,
        detectedOtMinutes: metrics.detectedOtMinutes,
        approvedOtMinutes: 0,
        otStatus: metrics.otStatus,
        otPayAmount: 0,
        lateMinutes: metrics.lateMinutes,
        earlyDepartureMinutes: metrics.earlyDepartureMinutes,
        status: metrics.status,
        clockInFaceVerified: false,
        clockInFaceMethod: 'hr_correction',
        clockInFaceNote: `Approved correction by ${actor.displayName}`.slice(0, 160),
        clockOutFaceVerified: hasOutOfZoneSelfie ? Boolean(correction.outOfZoneFaceVerified ?? true) : false,
        clockOutFaceMethod: 'hr_correction',
        clockOutFaceNote: (hasOutOfZoneSelfie
          ? `Approved out-of-zone (${correction.outOfZoneDistanceMeters ?? 0}m) by ${actor.displayName}`
          : `Approved correction by ${actor.displayName}`
        ).slice(0, 160),
        ...(hasOutOfZoneSelfie
          ? {
              clockOutFaceConfidence: correction.outOfZoneFaceConfidence ?? 90,
              clockOutVerifiedAt: correction.outOfZoneCapturedAt || reviewedAtIso,
            }
          : {}),
        hrReviewRequired: false,
        hrReviewedBy: actor.displayName.slice(0, 120),
        hrReviewedAt: reviewedAtIso,
        notes: `Correction approved (${actor.displayName})`.slice(0, 240),
      };
      preparedRecordUpdate = {
        mode: 'create',
        payload: createPayload,
      };
    }
  }

  // Step 1: Update attendance_corrections document (with localStorage fallback on permission-denied)
  try {
    await updateDoc(doc(db, 'companies', companyId, 'attendance_corrections', correction.id), {
      ...corrPatch,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_corrections', correction.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_corrections', {
        ...correction,
        ...corrPatch,
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceCorrection);
    } else {
      handleFirestoreError(err, OperationType.UPDATE, corrPath);
    }
  }

  // Step 2: Update/create corresponding attendance_records document when approved (with localStorage fallback)
  if (preparedRecordUpdate) {
    const recRef = doc(db, 'companies', companyId, 'attendance_records', correction.attendanceRecordId);
    try {
      if (preparedRecordUpdate.mode === 'update') {
        await updateDoc(recRef, {
          ...preparedRecordUpdate.payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(recRef, {
          ...preparedRecordUpdate.payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      removeLocalFallbackRecord(companyId, 'attendance_records', correction.attendanceRecordId);
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        if (preparedRecordUpdate.mode === 'update') {
          upsertLocalFallbackRecord(companyId, 'attendance_records', preparedRecordUpdate.merged);
        } else {
          upsertLocalFallbackRecord(companyId, 'attendance_records', {
            ...preparedRecordUpdate.payload,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          } as FirestoreAttendanceRecord);
        }
      } else {
        handleFirestoreError(
          err,
          preparedRecordUpdate.mode === 'update' ? OperationType.UPDATE : OperationType.CREATE,
          recPath
        );
      }
    }

    if (proofMirrorPayload) {
      try {
        await setDoc(
          doc(
            db,
            'companies',
            companyId,
            'attendance_records',
            correction.attendanceRecordId,
            'selfie_proofs',
            'clock_out'
          ),
          proofMirrorPayload
        );
      } catch {
        // Non-blocking selfie proof archive
      }
    }
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action:
        decision === 'approved'
          ? correction.requestType === 'out_of_zone_clock_out'
            ? 'ATTENDANCE_OUT_OF_ZONE_APPROVED'
            : 'ATTENDANCE_CORRECTION_APPROVED'
          : 'ATTENDANCE_CORRECTION_REJECTED',
      targetCollection: 'attendance_corrections',
      targetId: correction.id,
      summary: `${decision === 'approved' ? `Approved (${finalClockOut})` : 'Rejected'} ${
        correction.requestType === 'out_of_zone_clock_out' ? 'out-of-zone clock-out' : 'attendance correction'
      } for ${correction.employeeName} (${correction.workDate}).`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
}

// ---------- Midnight Auto-Close Safety Net ----------

function parseIsoDateToLocalMidnightMs(isoDate: string): number | null {
  const parts = (isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

export function evaluateAutoCloseEligibility(
  record: FirestoreAttendanceRecord,
  nowDate: Date = new Date()
): { shouldClose: boolean; reason: string } {
  if (!record || record.clockOutTime || record.autoClosed) {
    return { shouldClose: false, reason: '' };
  }
  if (!['clocked_in', 'on_break', 'late'].includes(record.status)) {
    return { shouldClose: false, reason: '' };
  }

  const workDateMidnightMs = parseIsoDateToLocalMidnightMs(record.workDate);
  if (workDateMidnightMs === null) {
    return { shouldClose: false, reason: '' };
  }

  const nowMs = nowDate.getTime();
  const midnightDeadlineMs = workDateMidnightMs + 24 * 60 * 60 * 1000 - 1; // 23:59:59.999 of workDate

  const schedStartMin = parseTimeToMinutes(record.scheduledStartTime || '09:30');
  const schedEndMin = parseTimeToMinutes(record.scheduledEndTime || '18:30');
  const clockInMin = parseTimeToMinutes(record.clockInTime || record.scheduledStartTime || '09:30');
  const isOvernightShift = schedEndMin < schedStartMin;

  // 1) Past 11:59 PM on workDate (always triggers for any open daytime session after midnight,
  // or for an overnight shift after its shift-end + 3h)
  if (nowMs > midnightDeadlineMs && !isOvernightShift) {
    return {
      shouldClose: true,
      reason: `Auto-closed at scheduled shift end (${record.scheduledEndTime}) because session stayed open past 11:59 PM. Flagged for HR review.`,
    };
  }

  // 2) More than 3 hours past scheduled shift end
  // Guard against evening manual clock-in tests where clockInMin > schedEndMin on a daytime shift:
  // in that case wait until midnightDeadlineMs (handled above) rather than closing immediately.
  if (isOvernightShift || clockInMin <= schedEndMin) {
    const shiftEndMs =
      workDateMidnightMs + ((isOvernightShift ? 1440 : 0) + schedEndMin) * 60_000;
    const threeHoursPastShiftEndMs = shiftEndMs + 3 * 60 * 60 * 1000;
    if (nowMs >= threeHoursPastShiftEndMs) {
      return {
        shouldClose: true,
        reason: `Auto-closed at scheduled shift end (${record.scheduledEndTime}) after remaining open 3+ hours past shift end. Flagged for HR review.`,
      };
    }
  }

  if (nowMs > midnightDeadlineMs) {
    return {
      shouldClose: true,
      reason: `Auto-closed at scheduled shift end (${record.scheduledEndTime}) because session remained open past 11:59 PM. Flagged for HR review.`,
    };
  }

  return { shouldClose: false, reason: '' };
}

export async function autoCloseAttendanceSession(params: {
  companyId: string;
  record: FirestoreAttendanceRecord;
  reason: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, record, reason, actor } = params;
  const path = `companies/${companyId}/attendance_records/${record.id}`;
  const closeTime = record.scheduledEndTime || '18:30';
  const clockInTime = record.clockInTime || record.scheduledStartTime || '09:30';
  const schedStartMin = parseTimeToMinutes(record.scheduledStartTime || '09:30');
  const schedEndMin = parseTimeToMinutes(closeTime);
  const clockInMin = parseTimeToMinutes(clockInTime);
  const isOvernightShift = schedEndMin < schedStartMin;

  let nextBreakDuration = Math.max(0, Math.min(480, Math.round(record.breakDurationMinutes || 0)));
  const nextBreakLogs = getEffectiveBreakLogs(record);
  if (record.activeBreakStart) {
    const breakStartMin = parseTimeToMinutes(record.activeBreakStart);
    const addedBreak =
      !isOvernightShift && breakStartMin > schedEndMin
        ? 0
        : Math.max(0, Math.min(480, diffMinutesAcrossMidnight(record.activeBreakStart, closeTime)));
    nextBreakDuration = Math.min(480, nextBreakDuration + addedBreak);
    for (let i = nextBreakLogs.length - 1; i >= 0; i -= 1) {
      if (!nextBreakLogs[i].endTime) {
        nextBreakLogs[i] = normalizeBreakEntry(
          {
            ...nextBreakLogs[i],
            endTime: closeTime,
            durationMinutes: addedBreak,
          },
          i
        );
        break;
      }
    }
  }

  const grossMinutes =
    !isOvernightShift && clockInMin > schedEndMin
      ? 0
      : diffMinutesAcrossMidnight(clockInTime, closeTime);
  const totalWorkingMinutes = Math.max(0, Math.min(1440, grossMinutes - nextBreakDuration));
  const status: AttendanceStatus =
    totalWorkingMinutes < Math.round((record.scheduledMinutes || 480) * 0.5)
      ? 'half_day'
      : record.lateMinutes > 0
      ? 'late'
      : 'present';
  const autoClosedAt = new Date().toISOString().slice(0, 40);

  const patch: Partial<FirestoreAttendanceRecord> = {
    clockOutTime: closeTime,
    activeBreakStart: '',
    breakDurationMinutes: nextBreakDuration,
    breakLogs: nextBreakLogs,
    totalWorkingMinutes,
    overtimeMinutes: 0,
    otMinutes: 0,
    detectedOtMinutes: 0,
    approvedOtMinutes: 0,
    otStatus: 'none',
    otPayAmount: 0,
    earlyDepartureMinutes: 0,
    status,
    autoClosed: true,
    autoClosedAt,
    autoCloseReason: reason.slice(0, 240),
    hrReviewRequired: true,
    notes: `Auto-closed at ${closeTime} · HR review required`.slice(0, 240),
  };

  try {
    await updateDoc(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_records', record.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_records', {
        ...record,
        ...patch,
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceRecord);
    } else {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_AUTO_CLOSED',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary: `Midnight safety net auto-closed ${record.employeeName} (${record.workDate}) at ${closeTime} with 0 OT; flagged for HR review.`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
}

export async function autoCloseStaleAttendanceSessions(params: {
  companyId: string;
  records: FirestoreAttendanceRecord[];
  actor: FirestoreUserProfile;
  processedIds: Set<string>;
}): Promise<number> {
  const { companyId, records, actor, processedIds } = params;
  const now = new Date();
  let closedCount = 0;

  for (const record of records) {
    if (processedIds.has(record.id)) continue;
    const { shouldClose, reason } = evaluateAutoCloseEligibility(record, now);
    if (!shouldClose) continue;

    processedIds.add(record.id);
    try {
      await autoCloseAttendanceSession({
        companyId,
        record,
        reason,
        actor,
      });
      closedCount += 1;
    } catch {
      processedIds.delete(record.id);
    }
  }

  return closedCount;
}

export async function markAutoClosedRecordReviewed(
  companyId: string,
  record: FirestoreAttendanceRecord,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/attendance_records/${record.id}`;
  const reviewedAt = new Date().toISOString().slice(0, 40);
  const reviewedBy = (actor.displayName || 'HR Reviewer').slice(0, 120);
  const patch: Partial<FirestoreAttendanceRecord> = {
    hrReviewRequired: false,
    hrReviewedBy: reviewedBy,
    hrReviewedAt: reviewedAt,
    notes: record.notes
      ? `${record.notes.replace(/\s*·\s*HR review required/i, '')} · Reviewed by ${reviewedBy}`.slice(0, 240)
      : `Auto-closed session reviewed by ${reviewedBy}`.slice(0, 240),
  };

  try {
    await updateDoc(doc(db, 'companies', companyId, 'attendance_records', record.id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'attendance_records', record.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'attendance_records', {
        ...record,
        ...patch,
        updatedAt: Timestamp.now(),
      } as FirestoreAttendanceRecord);
    } else {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ATTENDANCE_AUTO_CLOSE_REVIEWED',
      targetCollection: 'attendance_records',
      targetId: record.id,
      summary: `Marked auto-closed session for ${record.employeeName} (${record.workDate}) as HR reviewed.`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
}

// ---------- Timesheets ----------

export async function createTimesheetEntry(
  companyId: string,
  values: TimesheetFormValues,
  target: TargetAttendanceEmployee,
  initialStatus: 'draft' | 'submitted',
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('ts', `${target.employeeCode}-${values.workDate}`);
  const path = `companies/${companyId}/timesheets/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'timesheets', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      managerUid: target.managerUid,
      departmentName: target.departmentName,
      workDate: values.workDate,
      weekKey: getIsoWeekKey(values.workDate),
      monthKey: values.workDate.slice(0, 7),
      projectName: values.projectName.slice(0, 100),
      taskTitle: values.taskTitle.slice(0, 160),
      hoursWorked: Number(values.hoursWorked),
      billable: values.billable,
      notes: values.notes.slice(0, 240),
      status: initialStatus,
      correctionReason: '',
      reviewedByUid: '',
      reviewedByName: '',
      reviewNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: initialStatus === 'submitted' ? 'TIMESHEET_SUBMITTED' : 'TIMESHEET_DRAFTED',
      targetCollection: 'timesheets',
      targetId: id,
      summary: `${target.fullName} logged ${values.hoursWorked}h on ${values.projectName} (${initialStatus}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTimesheetDraftOrSubmit(
  companyId: string,
  entry: FirestoreTimesheetEntry,
  values: TimesheetFormValues,
  nextStatus: 'draft' | 'submitted'
): Promise<void> {
  const path = `companies/${companyId}/timesheets/${entry.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'timesheets', entry.id), {
      workDate: values.workDate,
      weekKey: getIsoWeekKey(values.workDate),
      monthKey: values.workDate.slice(0, 7),
      projectName: values.projectName.slice(0, 100),
      taskTitle: values.taskTitle.slice(0, 160),
      hoursWorked: Number(values.hoursWorked),
      billable: values.billable,
      notes: values.notes.slice(0, 240),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function requestTimesheetCorrection(
  companyId: string,
  entry: FirestoreTimesheetEntry,
  reason: string,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/timesheets/${entry.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'timesheets', entry.id), {
      status: 'correction_requested',
      correctionReason: reason.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'TIMESHEET_CORRECTION_REQUESTED',
      targetCollection: 'timesheets',
      targetId: entry.id,
      summary: `Requested timesheet correction for ${entry.projectName} (${entry.workDate}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reviewTimesheetEntry(
  companyId: string,
  entry: FirestoreTimesheetEntry,
  decision: 'approved' | 'rejected' | 'draft',
  reviewNote: string,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/timesheets/${entry.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'timesheets', entry.id), {
      status: decision,
      reviewedByUid: actor.uid,
      reviewedByName: actor.displayName,
      reviewNote: reviewNote.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: `TIMESHEET_${decision.toUpperCase()}`,
      targetCollection: 'timesheets',
      targetId: entry.id,
      summary: `${decision === 'draft' ? 'Returned to draft' : decision} timesheet for ${entry.employeeName} (${entry.hoursWorked}h · ${entry.workDate}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
