import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  HolidayFormValues,
  LeaveRequestFormValues,
  LeaveTypeFormValues,
  NotificationFormValues,
} from '../lib/validation';
import { ModuleId, UserRole } from '../types/hrms';
import {
  FirestoreCompanySettings,
  FirestoreUserProfile,
  writeAuditLog,
} from './hrmsFirestore';
import { TargetAttendanceEmployee } from './timeAttendanceFirestore';

export interface FirestoreLeaveType {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  name: string;
  code: string;
  annualQuota: number;
  isPaid: boolean;
  requiresAttachment: boolean;
  description?: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type LeaveRequestStatus =
  | 'pending_manager'
  | 'pending_hr'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface FirestoreLeaveRequest {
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
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  attachmentName?: string;
  attachmentUrl?: string;
  status: LeaveRequestStatus;
  managerReviewerUid?: string;
  managerReviewerName?: string;
  hrReviewerUid?: string;
  hrReviewerName?: string;
  rejectionReason?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type HolidayType = 'National' | 'Regional' | 'Company';

export interface FirestoreHoliday {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  name: string;
  date: string;
  type: HolidayType;
  location: string;
  isOptional: boolean;
  description?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type NotificationCategory =
  | 'leave'
  | 'attendance'
  | 'milestone'
  | 'document'
  | 'system';

export interface FirestoreNotificationItem {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  recipientUid: string;
  category: NotificationCategory;
  title: string;
  message: string;
  targetModule: string;
  isRead: boolean;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LeaveBalanceSummary {
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  annualQuota: number;
  usedDays: number;
  pendingDays: number;
  availableDays: number;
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

const DAY_INDEX_TO_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DEFAULT_WORKING_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface LeaveDurationBreakdown {
  isValidRange: boolean;
  calendarDays: number;
  workingDaysSchedule: string[];
  nonWorkingWeekdaysCount: number;
  nonWorkingDayNames: string[];
  mandatoryHolidaysExcluded: FirestoreHoliday[];
  optionalHolidaysInRange: FirestoreHoliday[];
  chargeableDays: number;
}

export function formatReadableIsoDate(isoDate: string): string {
  if (!ISO_DATE_REGEX.test(isoDate)) return isoDate;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function calculateInclusiveLeaveDays(startDate: string, endDate: string): number {
  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) return 0;
  const s = new Date(`${startDate}T00:00:00Z`);
  const e = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
  const diffDays = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  return Math.max(0, Math.min(180, diffDays));
}

export function countHolidayOverlaps(
  startDate: string,
  endDate: string,
  holidays: FirestoreHoliday[]
): FirestoreHoliday[] {
  return holidays.filter((h) => !h.isOptional && h.date >= startDate && h.date <= endDate);
}

export function calculateLeaveDurationBreakdown(
  startDate: string,
  endDate: string,
  workingDays?: string[],
  holidays: FirestoreHoliday[] = []
): LeaveDurationBreakdown {
  const schedule =
    workingDays && workingDays.length > 0 ? workingDays : DEFAULT_WORKING_DAYS;
  const activeWeekdaySet = new Set(schedule.map((d) => d.trim().slice(0, 3).toLowerCase()));

  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) {
    return {
      isValidRange: false,
      calendarDays: 0,
      workingDaysSchedule: schedule,
      nonWorkingWeekdaysCount: 0,
      nonWorkingDayNames: [],
      mandatoryHolidaysExcluded: [],
      optionalHolidaysInRange: [],
      chargeableDays: 0,
    };
  }

  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return {
      isValidRange: false,
      calendarDays: 0,
      workingDaysSchedule: schedule,
      nonWorkingWeekdaysCount: 0,
      nonWorkingDayNames: [],
      mandatoryHolidaysExcluded: [],
      optionalHolidaysInRange: [],
      chargeableDays: 0,
    };
  }

  const rawCalendarDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  if (rawCalendarDays > 180) {
    return {
      isValidRange: false,
      calendarDays: rawCalendarDays,
      workingDaysSchedule: schedule,
      nonWorkingWeekdaysCount: 0,
      nonWorkingDayNames: [],
      mandatoryHolidaysExcluded: [],
      optionalHolidaysInRange: [],
      chargeableDays: 0,
    };
  }

  const mandatoryHolidayByDate = new Map<string, FirestoreHoliday>();
  const optionalHolidayByDate = new Map<string, FirestoreHoliday>();
  for (const h of holidays) {
    if (h.date >= startDate && h.date <= endDate) {
      if (h.isOptional) {
        optionalHolidayByDate.set(h.date, h);
      } else {
        mandatoryHolidayByDate.set(h.date, h);
      }
    }
  }

  let nonWorkingWeekdaysCount = 0;
  const nonWorkingNamesSet = new Set<string>();
  const mandatoryHolidaysExcluded: FirestoreHoliday[] = [];
  const optionalHolidaysInRange: FirestoreHoliday[] = [];
  let chargeableDays = 0;

  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    const iso = cursor.toISOString().slice(0, 10);
    const dayShort = DAY_INDEX_TO_SHORT[cursor.getUTCDay()];
    const isScheduledWorkingDay = activeWeekdaySet.has(dayShort.toLowerCase());

    if (!isScheduledWorkingDay) {
      nonWorkingWeekdaysCount += 1;
      nonWorkingNamesSet.add(dayShort);
    } else {
      const mandatoryHoliday = mandatoryHolidayByDate.get(iso);
      if (mandatoryHoliday) {
        mandatoryHolidaysExcluded.push(mandatoryHoliday);
      } else {
        const optionalHoliday = optionalHolidayByDate.get(iso);
        if (optionalHoliday) {
          optionalHolidaysInRange.push(optionalHoliday);
        }
        chargeableDays += 1;
      }
    }

    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return {
    isValidRange: true,
    calendarDays: rawCalendarDays,
    workingDaysSchedule: schedule,
    nonWorkingWeekdaysCount,
    nonWorkingDayNames: Array.from(nonWorkingNamesSet),
    mandatoryHolidaysExcluded,
    optionalHolidaysInRange,
    chargeableDays,
  };
}

export function computeEmployeeLeaveBalances(
  employeeId: string,
  leaveTypes: FirestoreLeaveType[],
  leaveRequests: FirestoreLeaveRequest[],
  year = String(new Date().getFullYear())
): LeaveBalanceSummary[] {
  return leaveTypes
    .filter((lt) => lt.status === 'active')
    .map((lt) => {
      const relevant = leaveRequests.filter(
        (req) =>
          req.employeeId === employeeId &&
          req.leaveTypeId === lt.id &&
          req.startDate.startsWith(year)
      );
      const usedDays = relevant
        .filter((req) => req.status === 'approved')
        .reduce((sum, req) => sum + req.totalDays, 0);
      const pendingDays = relevant
        .filter((req) => req.status === 'pending_manager' || req.status === 'pending_hr')
        .reduce((sum, req) => sum + req.totalDays, 0);
      const availableDays = Math.max(0, lt.annualQuota - usedDays - pendingDays);

      return {
        leaveTypeId: lt.id,
        leaveTypeCode: lt.code,
        leaveTypeName: lt.name,
        isPaid: lt.isPaid,
        annualQuota: lt.annualQuota,
        usedDays,
        pendingDays,
        availableDays,
      };
    });
}

// ---------- Subscriptions ----------

export function subscribeLeaveTypes(
  companyId: string,
  onData: (items: FirestoreLeaveType[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/leave_types`;
  const q = query(
    collection(db, 'companies', companyId, 'leave_types'),
    where('companyId', '==', companyId)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreLeaveType)
        .sort((a, b) => a.name.localeCompare(b.name));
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

export function subscribeHolidays(
  companyId: string,
  onData: (items: FirestoreHoliday[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/holidays`;
  const q = query(
    collection(db, 'companies', companyId, 'holidays'),
    where('companyId', '==', companyId)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreHoliday)
        .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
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

export function subscribeLeaveRequests(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreLeaveRequest[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/leave_requests`;
  const col = collection(db, 'companies', companyId, 'leave_requests');

  const emitMerged = (buckets: Map<string, Map<string, FirestoreLeaveRequest>>) => {
    const merged = new Map<string, FirestoreLeaveRequest>();
    buckets.forEach((bucket) => {
      bucket.forEach((val, key) => merged.set(key, val));
    });
    const list = Array.from(merged.values()).sort(
      (a, b) => b.startDate.localeCompare(a.startDate) || b.employeeCode.localeCompare(a.employeeCode)
    );
    onData(list);
  };

  if (actor.role === UserRole.SUPER_ADMIN) {
    const q = query(col, where('companyOwnerUid', '==', actor.uid));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as FirestoreLeaveRequest)
          .sort((a, b) => b.startDate.localeCompare(a.startDate));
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

  const buckets = new Map<string, Map<string, FirestoreLeaveRequest>>();
  const queries: { key: string; q: ReturnType<typeof query> }[] = [
    { key: 'self', q: query(col, where('employeeUid', '==', actor.uid)) },
  ];

  if (actor.role === UserRole.HR_ADMIN) {
    queries.push({ key: 'hr', q: query(col, where('hrAdminUids', 'array-contains', actor.uid)) });
  } else if (actor.role === UserRole.MANAGER) {
    queries.push({ key: 'mgr', q: query(col, where('managerUid', '==', actor.uid)) });
  }

  const unsubs = queries.map(({ key, q }) =>
    onSnapshot(
      q,
      (snap) => {
        const bucket = new Map<string, FirestoreLeaveRequest>();
        snap.docs.forEach((d) => bucket.set(d.id, d.data() as FirestoreLeaveRequest));
        buckets.set(key, bucket);
        emitMerged(buckets);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeNotifications(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreNotificationItem[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/notifications`;
  const q = query(
    collection(db, 'companies', companyId, 'notifications'),
    where('recipientUid', '==', actor.uid)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreNotificationItem)
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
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

// ---------- Leave Categories ----------

export async function createLeaveType(
  companyId: string,
  values: LeaveTypeFormValues,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('lt', values.code || values.name);
  const path = `companies/${companyId}/leave_types/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'leave_types', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      name: values.name.slice(0, 60),
      code: values.code.toUpperCase().slice(0, 16),
      annualQuota: Number(values.annualQuota),
      isPaid: Boolean(values.isPaid),
      requiresAttachment: Boolean(values.requiresAttachment),
      description: values.description.slice(0, 240),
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
      action: 'LEAVE_TYPE_CREATED',
      targetCollection: 'leave_types',
      targetId: id,
      summary: `Created leave category ${values.name} (${values.code}, ${values.annualQuota} days/year).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateLeaveType(
  companyId: string,
  leaveType: FirestoreLeaveType,
  values: LeaveTypeFormValues,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/leave_types/${leaveType.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'leave_types', leaveType.id), {
      name: values.name.slice(0, 60),
      code: values.code.toUpperCase().slice(0, 16),
      annualQuota: Number(values.annualQuota),
      isPaid: Boolean(values.isPaid),
      requiresAttachment: Boolean(values.requiresAttachment),
      description: values.description.slice(0, 240),
      hrAdminUids: buildHrAdminList(actor),
      status: values.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'LEAVE_TYPE_UPDATED',
      targetCollection: 'leave_types',
      targetId: leaveType.id,
      summary: `Updated leave category ${values.name} (${values.annualQuota} days/year).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Holiday Calendar ----------

export async function createHoliday(
  companyId: string,
  values: HolidayFormValues,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('hol', `${values.date}-${values.name}`);
  const path = `companies/${companyId}/holidays/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'holidays', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      name: values.name.slice(0, 80),
      date: values.date,
      type: values.type,
      location: values.location.slice(0, 80),
      isOptional: Boolean(values.isOptional),
      description: values.description.slice(0, 240),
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
      action: 'HOLIDAY_CREATED',
      targetCollection: 'holidays',
      targetId: id,
      summary: `Added holiday ${values.name} on ${values.date} (${values.type}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateHoliday(
  companyId: string,
  holiday: FirestoreHoliday,
  values: HolidayFormValues,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/holidays/${holiday.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'holidays', holiday.id), {
      name: values.name.slice(0, 80),
      date: values.date,
      type: values.type,
      location: values.location.slice(0, 80),
      isOptional: Boolean(values.isOptional),
      description: values.description.slice(0, 240),
      hrAdminUids: buildHrAdminList(actor),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'HOLIDAY_UPDATED',
      targetCollection: 'holidays',
      targetId: holiday.id,
      summary: `Updated holiday ${values.name} (${values.date}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Leave Requests & Multi-Stage Workflow ----------

export async function applyForLeave(params: {
  companyId: string;
  values: LeaveRequestFormValues;
  leaveType: FirestoreLeaveType;
  target: TargetAttendanceEmployee;
  existingRequests: FirestoreLeaveRequest[];
  actor: FirestoreUserProfile;
  workingDays?: string[];
  holidays?: FirestoreHoliday[];
}): Promise<string> {
  const {
    companyId,
    values,
    leaveType,
    target,
    existingRequests,
    actor,
    workingDays,
    holidays = [],
  } = params;
  const overlapping = existingRequests.find(
    (req) =>
      req.employeeId === target.id &&
      ['pending_manager', 'pending_hr', 'approved'].includes(req.status) &&
      req.startDate <= values.endDate &&
      req.endDate >= values.startDate
  );
  if (overlapping) {
    throw new Error(
      `Overlapping ${overlapping.leaveTypeName} request exists (${overlapping.startDate} to ${overlapping.endDate}).`
    );
  }

  const duration = calculateLeaveDurationBreakdown(
    values.startDate,
    values.endDate,
    workingDays,
    holidays
  );
  if (!duration.isValidRange) {
    throw new Error('Select a valid date range (end date on or after start date, max 180 days).');
  }
  if (duration.chargeableDays < 1) {
    throw new Error(
      'Selected dates only fall on non-working days or mandatory holidays (0 working leave days).'
    );
  }

  const totalDays = duration.chargeableDays;
  const id = makeSlugId('lv', `${target.employeeCode}-${values.startDate}`);
  const path = `companies/${companyId}/leave_requests/${id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'leave_requests', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      managerUid: target.managerUid,
      departmentId: target.departmentId,
      departmentName: target.departmentName,
      leaveTypeId: leaveType.id,
      leaveTypeCode: leaveType.code,
      leaveTypeName: leaveType.name,
      isPaid: leaveType.isPaid,
      startDate: values.startDate,
      endDate: values.endDate,
      totalDays,
      reason: values.reason.slice(0, 300),
      attachmentName: values.attachmentName.slice(0, 160),
      attachmentUrl: values.attachmentUrl.slice(0, 512),
      status: 'pending_manager',
      managerReviewerUid: '',
      managerReviewerName: '',
      hrReviewerUid: '',
      hrReviewerName: '',
      rejectionReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const reviewerRecipients = new Set<string>();
    if (target.managerUid) reviewerRecipients.add(target.managerUid);
    if (actor.companyOwnerUid) reviewerRecipients.add(actor.companyOwnerUid);

    reviewerRecipients.forEach((recipientUid) => {
      const notifId = makeSlugId('ntf', 'leave-new');
      batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        recipientUid,
        category: 'leave',
        title: `New Leave Request: ${target.fullName}`,
        message: `${target.fullName} requested ${totalDays}d ${leaveType.name} (${values.startDate} to ${values.endDate}).`,
        targetModule: ModuleId.LEAVE,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'LEAVE_APPLIED',
      targetCollection: 'leave_requests',
      targetId: id,
      summary: `${target.fullName} applied for ${totalDays}d ${leaveType.name} (${values.startDate} to ${values.endDate}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function reviewLeaveAsManager(params: {
  companyId: string;
  request: FirestoreLeaveRequest;
  decision: 'pending_hr' | 'rejected';
  rejectionReason: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, request, decision, rejectionReason, actor } = params;
  if (decision === 'rejected' && rejectionReason.trim().length < 4) {
    throw new Error('Provide at least 4 characters explaining why the leave was rejected.');
  }
  const path = `companies/${companyId}/leave_requests/${request.id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'leave_requests', request.id), {
      status: decision,
      managerReviewerUid: actor.uid,
      managerReviewerName: actor.displayName,
      rejectionReason: decision === 'rejected' ? rejectionReason.trim().slice(0, 240) : '',
      updatedAt: serverTimestamp(),
    });

    // Notify applicant and, if forwarded to HR, the HR owner
    const employeeNotifId = makeSlugId('ntf', 'leave-mgr');
    batch.set(doc(db, 'companies', companyId, 'notifications', employeeNotifId), {
      id: employeeNotifId,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      recipientUid: request.employeeUid,
      category: 'leave',
      title:
        decision === 'pending_hr'
          ? 'Leave Approved by Manager'
          : 'Leave Rejected by Manager',
      message:
        decision === 'pending_hr'
          ? `${request.leaveTypeName} (${request.startDate} to ${request.endDate}) forwarded to HR for final sign-off.`
          : `${request.leaveTypeName} (${request.startDate} to ${request.endDate}) rejected: ${rejectionReason.trim()}`,
      targetModule: ModuleId.LEAVE,
      isRead: false,
      createdByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (decision === 'pending_hr' && actor.companyOwnerUid !== request.employeeUid) {
      const hrNotifId = makeSlugId('ntf', 'leave-hrq');
      batch.set(doc(db, 'companies', companyId, 'notifications', hrNotifId), {
        id: hrNotifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        recipientUid: actor.companyOwnerUid,
        category: 'leave',
        title: `Leave Awaiting HR Final Sign-off`,
        message: `${request.employeeName} (${request.totalDays}d ${request.leaveTypeName}) endorsed by ${actor.displayName}.`,
        targetModule: ModuleId.LEAVE,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: decision === 'pending_hr' ? 'LEAVE_MANAGER_APPROVED' : 'LEAVE_MANAGER_REJECTED',
      targetCollection: 'leave_requests',
      targetId: request.id,
      summary: `Manager ${decision === 'pending_hr' ? 'forwarded to HR' : 'rejected'} ${request.employeeName}'s ${request.leaveTypeName} (${request.startDate}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reviewLeaveAsHR(params: {
  companyId: string;
  request: FirestoreLeaveRequest;
  decision: 'approved' | 'rejected';
  rejectionReason: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, request, decision, rejectionReason, actor } = params;
  if (decision === 'rejected' && rejectionReason.trim().length < 4) {
    throw new Error('Provide at least 4 characters explaining why the leave was rejected.');
  }
  const path = `companies/${companyId}/leave_requests/${request.id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'leave_requests', request.id), {
      status: decision,
      hrReviewerUid: actor.uid,
      hrReviewerName: actor.displayName,
      rejectionReason: decision === 'rejected' ? rejectionReason.trim().slice(0, 240) : '',
      updatedAt: serverTimestamp(),
    });

    const notifId = makeSlugId('ntf', 'leave-hr');
    batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
      id: notifId,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      recipientUid: request.employeeUid,
      category: 'leave',
      title: decision === 'approved' ? 'Leave Request Approved' : 'Leave Request Declined',
      message:
        decision === 'approved'
          ? `Your ${request.totalDays}d ${request.leaveTypeName} (${request.startDate} to ${request.endDate}) has been finalized by HR.`
          : `Your ${request.leaveTypeName} (${request.startDate} to ${request.endDate}) was declined: ${rejectionReason.trim()}`,
      targetModule: ModuleId.LEAVE,
      isRead: false,
      createdByUid: actor.uid,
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
      action: decision === 'approved' ? 'LEAVE_HR_APPROVED' : 'LEAVE_HR_REJECTED',
      targetCollection: 'leave_requests',
      targetId: request.id,
      summary: `HR ${decision} ${request.employeeName}'s ${request.totalDays}d ${request.leaveTypeName} (${request.startDate}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelLeaveRequest(
  companyId: string,
  request: FirestoreLeaveRequest,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/leave_requests/${request.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'leave_requests', request.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'LEAVE_CANCELLED',
      targetCollection: 'leave_requests',
      targetId: request.id,
      summary: `Cancelled ${request.leaveTypeName} (${request.startDate} to ${request.endDate}) for ${request.employeeName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Notifications ----------

export async function createNotificationItem(
  companyId: string,
  values: NotificationFormValues,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('ntf', values.category);
  const path = `companies/${companyId}/notifications/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'notifications', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      recipientUid: values.recipientUid,
      category: values.category,
      title: values.title.slice(0, 120),
      message: values.message.slice(0, 300),
      targetModule: values.targetModule.slice(0, 40),
      isRead: false,
      createdByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(
  companyId: string,
  notificationId: string
): Promise<void> {
  const path = `companies/${companyId}/notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'notifications', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(
  companyId: string,
  items: FirestoreNotificationItem[]
): Promise<void> {
  const unread = items.filter((n) => !n.isRead);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const item of unread.slice(0, 200)) {
      batch.update(doc(db, 'companies', companyId, 'notifications', item.id), {
        isRead: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}/notifications`);
  }
}
