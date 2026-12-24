import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getLocalFallbackCollectionState,
  getLocalFallbackRecordById,
  isFirestorePermissionError,
  mergeWithLocalFallback,
  removeLocalFallbackRecord,
  subscribeLocalFallbackUpdates,
  upsertLocalFallbackRecord,
} from '../lib/localFallbackStorage';
import {
  PayrollRunConfigValues,
  SalaryAdvanceFormValues,
  SalaryStructureFormValues,
} from '../lib/validation';
import { ModuleId, UserRole } from '../types/hrms';
import type { FirestoreExpenseClaim } from './growthDocsFirestore';
import {
  FirestoreCompany,
  FirestoreCompanySettings,
  FirestoreUserProfile,
  writeAuditLog,
} from './hrmsFirestore';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  calculateInclusiveLeaveDays,
  calculateLeaveDurationBreakdown,
} from './leaveNotificationsFirestore';
import {
  FirestoreAttendanceRecord,
  saveAttendanceOvertimeDecision,
} from './timeAttendanceFirestore';
import { FirestoreEmployee, FirestoreEmployeePayrollBank } from './workforceFirestore';

export interface FirestoreSalaryStructure {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  name: string;
  code: string;
  basicPct: number;
  hraPct: number;
  allowancePct: number;
  overtimeEligible: boolean;
  otMultiplier?: number;
  pfRatePct: number;
  esiRatePct: number;
  ptAmount: number;
  tdsRatePct: number;
  description?: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PayrollDraftLine {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  departmentName: string;
  designationTitle: string;
  bankName: string;
  maskedAccountNumber: string;
  workingDays: number;
  paidDays: number;
  paidLeaveDays?: number;
  unpaidLeaveDays: number;
  leaveSummaryLabel?: string;
  overtimeHours: number;
  monthlyBasicSalary?: number;
  basicPay: number;
  hraPay: number;
  otherAllowances: number;
  overtimePay: number;
  bonusPay: number;
  reimbursementPay?: number;
  advanceDeduction?: number;
  grossPay: number;
  pfEmployee: number;
  esiEmployee: number;
  professionalTax: number;
  tdsTax: number;
  lopDeduction: number;
  otherDeductions: number;
  totalDeductions: number;
  employerPf: number;
  netPay: number;
}

export type SalaryAdvanceStatus =
  | 'pending'
  | 'approved'
  | 'deducted'
  | 'rejected'
  | 'cancelled';

export interface FirestoreSalaryAdvance {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid?: string;
  departmentName: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  amount: number;
  advanceDate: string;
  repaymentMonthKey: string;
  reason: string;
  status: SalaryAdvanceStatus;
  deductedPayrollRunId?: string;
  approvedByUid?: string;
  approvedByName?: string;
  rejectionReason?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PayrollRunStatus = 'draft' | 'in_review' | 'finalized';

export interface FirestorePayrollRun {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  monthKey: string;
  payPeriodLabel: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  status: PayrollRunStatus;
  employeeCount: number;
  totalGross: number;
  totalDeductions: number;
  totalNetPay: number;
  totalEmployerPf: number;
  pfEnabled: boolean;
  esiEnabled: boolean;
  tdsEnabled: boolean;
  professionalTaxEnabled: boolean;
  draftLinesJson: string;
  notes?: string;
  generatedByUid: string;
  generatedByName: string;
  finalizedByUid?: string;
  finalizedByName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestorePayslipRecord {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  payrollRunId: string;
  monthKey: string;
  payPeriodLabel: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid?: string;
  departmentName: string;
  designationTitle: string;
  bankName?: string;
  maskedAccountNumber?: string;
  workingDays: number;
  paidDays: number;
  unpaidLeaveDays: number;
  overtimeHours: number;
  basicPay: number;
  hraPay: number;
  otherAllowances: number;
  overtimePay: number;
  bonusPay: number;
  reimbursementPay?: number;
  grossPay: number;
  pfEmployee: number;
  esiEmployee: number;
  professionalTax: number;
  tdsTax: number;
  lopDeduction: number;
  otherDeductions: number;
  totalDeductions: number;
  employerPf: number;
  netPay: number;
  status: 'finalized';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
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

export function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
    return monthKey;
  }
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatCurrencyAmount(amount: number, currency: string = 'INR'): string {
  const safeCurrency = ['INR', 'USD', 'EUR', 'GBP'].includes(currency) ? currency : 'INR';
  return new Intl.NumberFormat(safeCurrency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency: safeCurrency,
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function maskBankAccount(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return 'XXXX-XXXX-0000';
  if (val.startsWith('XXXX')) return val.slice(0, 36);
  const tail = val.slice(-4);
  return `XXXX-XXXX-${tail}`.slice(0, 36);
}

export function parsePayrollDraftLines(json: string): PayrollDraftLine[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as PayrollDraftLine[]) : [];
  } catch {
    return [];
  }
}

export function getDaysInMonthKey(monthKey: string): number {
  const [yStr, mStr] = (monthKey || '').split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
    return 30;
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function computeProratedBasicPay(
  monthlyBasicSalary: number,
  paidDays: number,
  workingDays: number
): number {
  const safeMonthly = Math.max(0, Number.isFinite(monthlyBasicSalary) ? monthlyBasicSalary : 0);
  const safeWorkingDays = Math.max(1, Math.round(workingDays));
  const safePaidDays = Math.min(safeWorkingDays, Math.max(0, paidDays));
  return Math.max(0, Math.round(safeMonthly * (safePaidDays / safeWorkingDays)));
}

export interface MonthlyLeaveBreakdownItem {
  leaveTypeName: string;
  leaveTypeCode: string;
  isPaid: boolean;
  days: number;
}

export interface EmployeeMonthLeaveSummary {
  requestedPaidLeaveDays: number;
  paidLeaveDays: number;
  excessPaidLeaveDays: number;
  explicitUnpaidLeaveDays: number;
  unpaidLeaveDays: number;
  totalLeaveDays: number;
  breakdown: MonthlyLeaveBreakdownItem[];
  summaryLabel: string;
}

export function computeEmployeeMonthLeaveSummary(params: {
  employeeId: string;
  monthKey: string;
  leaveRequests: FirestoreLeaveRequest[];
  workingDaysSchedule?: string[];
  holidays?: FirestoreHoliday[];
  paidLeaveAllowance?: number;
  finalizedUnpaidDays?: number;
}): EmployeeMonthLeaveSummary {
  const {
    employeeId,
    monthKey,
    leaveRequests,
    workingDaysSchedule,
    holidays = [],
    paidLeaveAllowance = 1,
    finalizedUnpaidDays,
  } = params;
  const daysInMonth = getDaysInMonthKey(monthKey);
  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;

  const approvedLeaves = leaveRequests.filter(
    (lv) =>
      lv.employeeId === employeeId &&
      lv.status === 'approved' &&
      lv.startDate <= monthEnd &&
      lv.endDate >= monthStart
  );

  let requestedPaidLeaveDays = 0;
  let explicitUnpaidLeaveDays = 0;
  const grouped = new Map<string, MonthlyLeaveBreakdownItem>();

  for (const lv of approvedLeaves) {
    let daysInTargetMonth = lv.totalDays;
    if (lv.startDate < monthStart || lv.endDate > monthEnd) {
      const clampedStart = lv.startDate > monthStart ? lv.startDate : monthStart;
      const clampedEnd = lv.endDate < monthEnd ? lv.endDate : monthEnd;
      const breakdown = calculateLeaveDurationBreakdown(
        clampedStart,
        clampedEnd,
        workingDaysSchedule,
        holidays
      );
      const fallbackDays = calculateInclusiveLeaveDays(clampedStart, clampedEnd);
      daysInTargetMonth = Math.min(
        lv.totalDays,
        breakdown.chargeableDays > 0 ? breakdown.chargeableDays : fallbackDays
      );
    }

    if (daysInTargetMonth <= 0) continue;

    if (lv.isPaid) {
      requestedPaidLeaveDays += daysInTargetMonth;
    } else {
      explicitUnpaidLeaveDays += daysInTargetMonth;
    }

    const groupKey = `${lv.leaveTypeCode || lv.leaveTypeName}:${lv.isPaid ? 'paid' : 'unpaid'}`;
    const existing = grouped.get(groupKey);
    if (existing) {
      existing.days = Math.round((existing.days + daysInTargetMonth) * 2) / 2;
    } else {
      grouped.set(groupKey, {
        leaveTypeName: lv.leaveTypeName,
        leaveTypeCode: lv.leaveTypeCode,
        isPaid: lv.isPaid,
        days: daysInTargetMonth,
      });
    }
  }

  requestedPaidLeaveDays = Math.round(requestedPaidLeaveDays * 2) / 2;
  explicitUnpaidLeaveDays = Math.round(explicitUnpaidLeaveDays * 2) / 2;
  const totalApprovedLeaves = Math.round((requestedPaidLeaveDays + explicitUnpaidLeaveDays) * 2) / 2;

  const safeAllowance = Math.max(0, Math.round(paidLeaveAllowance * 2) / 2);
  let paidLeaveDays = Math.min(requestedPaidLeaveDays, safeAllowance);
  let excessPaidLeaveDays = Math.max(
    0,
    Math.round((requestedPaidLeaveDays - paidLeaveDays) * 2) / 2
  );
  let unpaidLeaveDays = Math.round((explicitUnpaidLeaveDays + excessPaidLeaveDays) * 2) / 2;

  if (finalizedUnpaidDays !== undefined && Number.isFinite(finalizedUnpaidDays)) {
    const safeFinalUnpaid = Math.max(0, Math.round(finalizedUnpaidDays * 2) / 2);
    if (safeFinalUnpaid < unpaidLeaveDays) {
      paidLeaveDays = Math.max(
        0,
        Math.min(
          requestedPaidLeaveDays,
          Math.round((totalApprovedLeaves - safeFinalUnpaid) * 2) / 2
        )
      );
      excessPaidLeaveDays = Math.max(
        0,
        Math.round((requestedPaidLeaveDays - paidLeaveDays) * 2) / 2
      );
    }
    unpaidLeaveDays = Math.max(unpaidLeaveDays, safeFinalUnpaid);
  }

  const totalLeaveDays = Math.round((paidLeaveDays + unpaidLeaveDays) * 2) / 2;
  const breakdown = Array.from(grouped.values()).sort((a, b) => b.days - a.days);

  let summaryLabel = 'No approved leaves';
  if (breakdown.length > 0) {
    const parts = breakdown.map(
      (item) => `${item.leaveTypeName} ${item.days}d`
    );
    summaryLabel =
      excessPaidLeaveDays > 0
        ? `${parts.join(', ')} (${paidLeaveDays}d paid, ${excessPaidLeaveDays}d excess cut)`
        : `${parts.join(', ')} (${paidLeaveDays}d paid, ${unpaidLeaveDays}d unpaid)`;
  }

  return {
    requestedPaidLeaveDays,
    paidLeaveDays,
    excessPaidLeaveDays,
    explicitUnpaidLeaveDays,
    unpaidLeaveDays,
    totalLeaveDays,
    breakdown,
    summaryLabel,
  };
}

function clampNonNegInt(val: unknown, max = 100000000): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.min(max, Math.max(0, Math.round(num)));
}

function clampDays(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(31, Math.max(0, Math.round(num * 2) / 2));
}

function sanitizeLabel(val: unknown, fallback: string, maxLen: number): string {
  const clean = String(val ?? '').trim();
  if (clean.length < 2) return fallback;
  return clean.slice(0, maxLen);
}

export function recomputeDraftLineTotals(
  line: PayrollDraftLine,
  _run?: Pick<
    FirestorePayrollRun,
    'pfEnabled' | 'esiEnabled' | 'tdsEnabled' | 'professionalTaxEnabled'
  >,
  _structure?: FirestoreSalaryStructure | undefined
): PayrollDraftLine {
  const workingDays = Math.min(31, Math.max(1, clampNonNegInt(line.workingDays || 30, 31)));
  const paidDays = Math.min(workingDays, clampDays(line.paidDays ?? workingDays, workingDays));
  const unpaidLeaveDays = Math.min(workingDays, clampDays(line.unpaidLeaveDays ?? (workingDays - paidDays), 0));
  const overtimeHours = Number.isFinite(Number(line.overtimeHours))
    ? Math.min(500, Math.max(0, Math.round(Number(line.overtimeHours) * 10) / 10))
    : 0;
  const basicPay = clampNonNegInt(line.basicPay, 100000000);
  const overtimePay = clampNonNegInt(line.overtimePay, 100000000);
  const bonusPay = clampNonNegInt(line.bonusPay, 100000000);
  const reimbursementPay = clampNonNegInt(line.reimbursementPay ?? 0, 100000000);
  const grossPay = Math.min(
    200000000,
    Math.max(0, Math.round(basicPay + overtimePay + bonusPay + reimbursementPay))
  );
  const advanceDeduction = clampNonNegInt(
    line.advanceDeduction ?? line.otherDeductions ?? 0,
    100000000
  );
  const netPay = Math.min(200000000, Math.max(0, grossPay - advanceDeduction));

  return {
    ...line,
    workingDays,
    paidDays,
    unpaidLeaveDays,
    overtimeHours,
    basicPay,
    hraPay: 0,
    otherAllowances: 0,
    overtimePay,
    bonusPay,
    reimbursementPay,
    advanceDeduction,
    grossPay,
    pfEmployee: 0,
    employerPf: 0,
    esiEmployee: 0,
    professionalTax: 0,
    tdsTax: 0,
    lopDeduction: 0,
    otherDeductions: advanceDeduction,
    totalDeductions: advanceDeduction,
    netPay,
  };
}

export function getMatchingPayrollExpenseClaims(params: {
  employeeId: string;
  employeeCode?: string;
  monthKey: string;
  currency?: string;
  expenseClaims?: FirestoreExpenseClaim[];
  includeAlreadyPayrollSettled?: boolean;
}): FirestoreExpenseClaim[] {
  const {
    employeeId,
    employeeCode,
    monthKey,
    currency,
    expenseClaims = [],
    includeAlreadyPayrollSettled = false,
  } = params;

  const targetCurrency = currency ? currency.toUpperCase() : '';
  const targetPayrollRef = `PAYROLL-${monthKey}`;

  return expenseClaims.filter((claim) => {
    const matchesEmployee =
      claim.employeeId === employeeId ||
      (Boolean(employeeCode) && claim.employeeCode === employeeCode);
    if (!matchesEmployee) return false;
    if ((claim.expenseDate || '').slice(0, 7) !== monthKey) return false;
    if (targetCurrency && (claim.currency || targetCurrency).toUpperCase() !== targetCurrency) {
      return false;
    }

    if (claim.status === 'approved') return true;
    if (claim.status === 'reimbursed') {
      const ref = (claim.reimbursedRef || '').trim();
      if (!ref || !ref.startsWith('PAYROLL-')) {
        return true;
      }
      if (includeAlreadyPayrollSettled && ref === targetPayrollRef) {
        return true;
      }
    }
    return false;
  });
}

export function resolvePayslipReimbursementSummary(
  payslip: Pick<
    FirestorePayslipRecord,
    | 'employeeId'
    | 'employeeCode'
    | 'monthKey'
    | 'currency'
    | 'basicPay'
    | 'overtimePay'
    | 'bonusPay'
    | 'reimbursementPay'
    | 'otherDeductions'
  >,
  expenseClaims: FirestoreExpenseClaim[] = []
): {
  reimbursementPay: number;
  matchingClaims: FirestoreExpenseClaim[];
  grossPay: number;
  advanceDeduction: number;
  netPay: number;
} {
  const matchingClaims = getMatchingPayrollExpenseClaims({
    employeeId: payslip.employeeId,
    employeeCode: payslip.employeeCode,
    monthKey: payslip.monthKey,
    currency: payslip.currency,
    expenseClaims,
    includeAlreadyPayrollSettled: true,
  });

  const liveClaimsTotal = matchingClaims.reduce(
    (sum, claim) => sum + Math.max(0, Math.round(claim.amount || 0)),
    0
  );
  const storedReimbursement = Math.max(0, Math.round(payslip.reimbursementPay ?? 0));
  const reimbursementPay = Math.max(storedReimbursement, liveClaimsTotal);

  const grossPay = Math.max(
    0,
    Math.round(payslip.basicPay + payslip.overtimePay + payslip.bonusPay + reimbursementPay)
  );
  const advanceDeduction = Math.max(0, Math.round(payslip.otherDeductions || 0));
  const netPay = Math.max(0, grossPay - advanceDeduction);

  return {
    reimbursementPay,
    matchingClaims,
    grossPay,
    advanceDeduction,
    netPay,
  };
}

export function recomputeDraftLineAttendance(
  line: PayrollDraftLine,
  updates: { workingDays?: number; paidDays?: number },
  run: Pick<
    FirestorePayrollRun,
    'pfEnabled' | 'esiEnabled' | 'tdsEnabled' | 'professionalTaxEnabled'
  >,
  structure: FirestoreSalaryStructure | undefined
): PayrollDraftLine {
  const prevWorkingDays = Math.min(31, Math.max(1, Math.round(line.workingDays || 30)));
  const prevPaidDays = Math.min(prevWorkingDays, Math.max(0, line.paidDays ?? prevWorkingDays));

  const nextWorkingDays =
    updates.workingDays !== undefined
      ? Math.min(31, Math.max(1, Math.round(updates.workingDays)))
      : prevWorkingDays;

  const nextPaidDays =
    updates.paidDays !== undefined
      ? Math.min(nextWorkingDays, Math.max(0, Math.round(updates.paidDays * 2) / 2))
      : prevPaidDays >= prevWorkingDays
      ? nextWorkingDays
      : Math.min(nextWorkingDays, Math.max(0, prevPaidDays));

  const nextUnpaidDays = Math.max(0, Math.round((nextWorkingDays - nextPaidDays) * 2) / 2);
  const monthlyBasicSalary = line.monthlyBasicSalary ?? line.basicPay;
  const nextBasicPay = computeProratedBasicPay(
    monthlyBasicSalary,
    nextPaidDays,
    nextWorkingDays
  );

  const prevAdvanceDeduction = Math.max(
    0,
    Math.round(line.advanceDeduction ?? line.otherDeductions ?? 0)
  );

  return recomputeDraftLineTotals(
    {
      ...line,
      workingDays: nextWorkingDays,
      paidDays: nextPaidDays,
      unpaidLeaveDays: nextUnpaidDays,
      monthlyBasicSalary,
      basicPay: nextBasicPay,
      overtimePay: Math.max(0, Math.round(line.overtimePay || 0)),
      lopDeduction: 0,
      otherAllowances: 0,
      advanceDeduction: prevAdvanceDeduction,
      otherDeductions: prevAdvanceDeduction,
    },
    run,
    structure
  );
}

// ---------- Overtime Compensation & Instant Payroll Recalculation ----------

export interface ResolvedEmployeeOtCompensation {
  monthlySalary: number;
  daysInMonth: number;
  shiftHours: number;
  hourlyRate: number;
  otMultiplier: number;
  overtimeEligible: boolean;
}

export function computeOtPayoutAmount(
  approvedOtMinutes: number,
  hourlyRate: number,
  otMultiplier: number
): number {
  const safeMinutes = Math.max(0, Math.round(approvedOtMinutes));
  const safeRate = Math.max(0, Number.isFinite(hourlyRate) ? hourlyRate : 0);
  const safeMultiplier = Math.max(1, Math.min(4, Number.isFinite(otMultiplier) ? otMultiplier : 1.5));
  if (safeMinutes <= 0 || safeRate <= 0) return 0;
  return Math.max(0, Math.round((safeMinutes / 60) * safeRate * safeMultiplier));
}

export function resolveDefaultOtMultiplier(
  salaryStructures: FirestoreSalaryStructure[],
  company: FirestoreCompany | null
): { otMultiplier: number; overtimeEligible: boolean } {
  const activeStructure =
    salaryStructures.find((s) => s.status === 'active') ?? salaryStructures[0];
  const overtimeEligible = activeStructure ? activeStructure.overtimeEligible : true;
  const fromStructure =
    activeStructure?.otMultiplier !== undefined &&
    Number.isFinite(activeStructure.otMultiplier) &&
    activeStructure.otMultiplier >= 1
      ? activeStructure.otMultiplier
      : undefined;
  const fromCompany =
    company?.overtimeMultiplier !== undefined &&
    Number.isFinite(company.overtimeMultiplier) &&
    company.overtimeMultiplier > 1
      ? company.overtimeMultiplier
      : undefined;
  const otMultiplier = Math.max(1, Math.min(4, fromStructure ?? fromCompany ?? 1.5));
  return { otMultiplier, overtimeEligible };
}

export async function resolveEmployeeOtCompensation(params: {
  companyId: string;
  record: Pick<FirestoreAttendanceRecord, 'employeeId' | 'workDate' | 'scheduledMinutes'>;
  salaryStructures: FirestoreSalaryStructure[];
  company: FirestoreCompany | null;
  otMultiplierOverride?: number;
}): Promise<ResolvedEmployeeOtCompensation> {
  const { companyId, record, salaryStructures, company, otMultiplierOverride } = params;
  let bankPay: FirestoreEmployeePayrollBank | null = null;
  if (record.employeeId && !record.employeeId.startsWith('self-')) {
    try {
      const snap = await getDoc(
        doc(db, 'companies', companyId, 'employees', record.employeeId, 'restricted', 'payroll')
      );
      bankPay = snap.exists() ? (snap.data() as FirestoreEmployeePayrollBank) : null;
    } catch {
      bankPay = null;
    }
  }

  const monthlySalary = Math.max(
    0,
    (bankPay?.basicSalary ?? 60000) + (bankPay?.hra ?? 0) + (bankPay?.otherAllowances ?? 0)
  );
  const monthKey = (record.workDate || '').slice(0, 7) || new Date().toISOString().slice(0, 7);
  const daysInMonth = getDaysInMonthKey(monthKey);
  const shiftHours =
    record.scheduledMinutes && record.scheduledMinutes >= 60
      ? Math.round((record.scheduledMinutes / 60) * 100) / 100
      : 8;
  const hourlyRate =
    monthlySalary > 0
      ? Math.round((monthlySalary / (daysInMonth * shiftHours)) * 100) / 100
      : 0;

  const { otMultiplier: defaultMultiplier, overtimeEligible } = resolveDefaultOtMultiplier(
    salaryStructures,
    company
  );
  const otMultiplier =
    otMultiplierOverride !== undefined && Number.isFinite(otMultiplierOverride)
      ? Math.max(1, Math.min(4, Math.round(otMultiplierOverride * 100) / 100))
      : defaultMultiplier;

  return {
    monthlySalary,
    daysInMonth,
    shiftHours,
    hourlyRate,
    otMultiplier,
    overtimeEligible,
  };
}

export function getEmployeeApprovedMonthOvertimeSummary(params: {
  employeeId: string;
  employeeCode?: string;
  monthKey: string;
  attendanceRecords: FirestoreAttendanceRecord[];
  hourlyRateFallback?: number;
  otMultiplierFallback?: number;
}): {
  approvedOtMinutes: number;
  overtimeHours: number;
  overtimePay: number;
  approvedRecordsCount: number;
} {
  const {
    employeeId,
    employeeCode,
    monthKey,
    attendanceRecords,
    hourlyRateFallback = 0,
    otMultiplierFallback = 1.5,
  } = params;

  const matching = attendanceRecords.filter(
    (r) =>
      r.otStatus === 'approved' &&
      (r.workDate || '').slice(0, 7) === monthKey &&
      (r.employeeId === employeeId ||
        (Boolean(employeeCode) && r.employeeCode === employeeCode))
  );

  let approvedOtMinutes = 0;
  let overtimePay = 0;

  for (const r of matching) {
    const mins = Math.max(0, Math.round(r.approvedOtMinutes ?? r.overtimeMinutes ?? 0));
    approvedOtMinutes += mins;
    if (typeof r.otPayAmount === 'number' && Number.isFinite(r.otPayAmount) && r.otPayAmount >= 0) {
      overtimePay += Math.round(r.otPayAmount);
    } else if (mins > 0) {
      overtimePay += computeOtPayoutAmount(
        mins,
        r.otHourlyRate ?? hourlyRateFallback,
        r.otMultiplier ?? otMultiplierFallback
      );
    }
  }

  return {
    approvedOtMinutes,
    overtimeHours: Math.round((approvedOtMinutes / 60) * 10) / 10,
    overtimePay: Math.round(overtimePay),
    approvedRecordsCount: matching.length,
  };
}

// ---------- Subscriptions ----------

export function subscribeSalaryStructures(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreSalaryStructure[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/salary_structures`;
  const col = collection(db, 'companies', companyId, 'salary_structures');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : query(col, where('hrAdminUids', 'array-contains', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreSalaryStructure)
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

export function subscribePayrollRuns(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestorePayrollRun[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/payroll_runs`;
  const col = collection(db, 'companies', companyId, 'payroll_runs');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : query(col, where('hrAdminUids', 'array-contains', actor.uid));

  let latestFirestoreItems: FirestorePayrollRun[] = [];
  const matchesActor = (r: FirestorePayrollRun) =>
    actor.role === UserRole.SUPER_ADMIN
      ? r.companyOwnerUid === actor.uid || r.companyOwnerUid === actor.companyOwnerUid
      : (Array.isArray(r.hrAdminUids) && r.hrAdminUids.includes(actor.uid)) ||
        r.companyOwnerUid === actor.companyOwnerUid;

  const emitMerged = () => {
    const merged = mergeWithLocalFallback<FirestorePayrollRun>(
      companyId,
      'payroll_runs',
      latestFirestoreItems,
      matchesActor
    ).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    onData(merged);
  };

  emitMerged();
  const unsubLocal = subscribeLocalFallbackUpdates(companyId, ['payroll_runs'], emitMerged);

  const unsubSnap = onSnapshot(
    q,
    (snap) => {
      latestFirestoreItems = snap.docs.map((d) => d.data() as FirestorePayrollRun);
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

export function subscribePayslips(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestorePayslipRecord[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/payslips`;
  const col = collection(db, 'companies', companyId, 'payslips');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  let latestFirestoreItems: FirestorePayslipRecord[] = [];
  const matchesActor = (p: FirestorePayslipRecord) => {
    if (actor.role === UserRole.SUPER_ADMIN) {
      return p.companyOwnerUid === actor.uid || p.companyOwnerUid === actor.companyOwnerUid;
    }
    if (actor.role === UserRole.HR_ADMIN) {
      return (
        (Array.isArray(p.hrAdminUids) && p.hrAdminUids.includes(actor.uid)) ||
        p.companyOwnerUid === actor.companyOwnerUid
      );
    }
    return p.employeeUid === actor.uid;
  };

  const emitMerged = () => {
    const merged = mergeWithLocalFallback<FirestorePayslipRecord>(
      companyId,
      'payslips',
      latestFirestoreItems,
      matchesActor
    ).sort(
      (a, b) =>
        b.monthKey.localeCompare(a.monthKey) ||
        a.employeeCode.localeCompare(b.employeeCode)
    );
    onData(merged);
  };

  emitMerged();
  const unsubLocal = subscribeLocalFallbackUpdates(companyId, ['payslips'], emitMerged);

  const unsubSnap = onSnapshot(
    q,
    (snap) => {
      latestFirestoreItems = snap.docs.map((d) => d.data() as FirestorePayslipRecord);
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

export function subscribeSalaryAdvances(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreSalaryAdvance[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/salary_advances`;
  const col = collection(db, 'companies', companyId, 'salary_advances');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreSalaryAdvance)
        .sort(
          (a, b) =>
            b.advanceDate.localeCompare(a.advanceDate) ||
            b.repaymentMonthKey.localeCompare(a.repaymentMonthKey)
        );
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

export async function createSalaryAdvance(params: {
  companyId: string;
  values: SalaryAdvanceFormValues;
  employee: FirestoreEmployee;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, values, employee, currency, actor } = params;
  const isHR =
    actor.role === UserRole.SUPER_ADMIN || actor.role === UserRole.HR_ADMIN;
  const id = makeSlugId('adv', `${employee.employeeCode}-${values.repaymentMonthKey}`);
  const path = `companies/${companyId}/salary_advances/${id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      employeeUid: employee.linkedUid || '',
      departmentName: employee.departmentName,
      currency,
      amount: Math.round(values.amount),
      advanceDate: values.advanceDate,
      repaymentMonthKey: values.repaymentMonthKey,
      reason: values.reason.slice(0, 240),
      status: isHR ? 'approved' : 'pending',
      createdByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (isHR) {
      payload.approvedByUid = actor.uid;
      payload.approvedByName = actor.displayName;
    }

    batch.set(doc(db, 'companies', companyId, 'salary_advances', id), payload);

    if (isHR && employee.linkedUid) {
      const notifId = makeSlugId('ntf', 'advance');
      batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        recipientUid: employee.linkedUid,
        category: 'system',
        title: `Salary Advance Recorded (${formatCurrencyAmount(values.amount, currency)})`,
        message: `An advance of ${formatCurrencyAmount(
          values.amount,
          currency
        )} was recorded for ${values.advanceDate} and will be deducted in ${formatMonthLabel(
          values.repaymentMonthKey
        )} payroll.`,
        targetModule: ModuleId.PAYROLL,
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
      action: isHR ? 'SALARY_ADVANCE_RECORDED' : 'SALARY_ADVANCE_REQUESTED',
      targetCollection: 'salary_advances',
      targetId: id,
      summary: `${isHR ? 'Issued' : 'Requested'} salary advance of ${formatCurrencyAmount(
        values.amount,
        currency
      )} for ${employee.fullName} (deduction in ${values.repaymentMonthKey}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function reviewSalaryAdvance(params: {
  companyId: string;
  advance: FirestoreSalaryAdvance;
  decision: 'approved' | 'rejected' | 'cancelled';
  rejectionReason?: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, advance, decision, rejectionReason = '', actor } = params;
  const path = `companies/${companyId}/salary_advances/${advance.id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    if (decision === 'cancelled') {
      batch.update(doc(db, 'companies', companyId, 'salary_advances', advance.id), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(doc(db, 'companies', companyId, 'salary_advances', advance.id), {
        status: decision,
        approvedByUid: actor.uid,
        approvedByName: actor.displayName,
        rejectionReason: rejectionReason.slice(0, 240),
        hrAdminUids,
        updatedAt: serverTimestamp(),
      });

      if (advance.employeeUid) {
        const notifId = makeSlugId('ntf', 'advreview');
        batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
          id: notifId,
          companyId,
          companyOwnerUid: actor.companyOwnerUid,
          hrAdminUids,
          recipientUid: advance.employeeUid,
          category: 'system',
          title: `Salary Advance ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
          message:
            decision === 'approved'
              ? `Your salary advance of ${formatCurrencyAmount(
                  advance.amount,
                  advance.currency
                )} has been approved and will be deducted in ${formatMonthLabel(
                  advance.repaymentMonthKey
                )} payroll.`
              : `Your salary advance request of ${formatCurrencyAmount(
                  advance.amount,
                  advance.currency
                )} was rejected.${rejectionReason ? ` Reason: ${rejectionReason}` : ''}`,
          targetModule: ModuleId.PAYROLL,
          isRead: false,
          createdByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: `SALARY_ADVANCE_${decision.toUpperCase()}`,
      targetCollection: 'salary_advances',
      targetId: advance.id,
      summary: `${decision.toUpperCase()} salary advance of ${formatCurrencyAmount(
        advance.amount,
        advance.currency
      )} for ${advance.employeeName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSalaryAdvance(params: {
  companyId: string;
  advance: FirestoreSalaryAdvance;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, advance, actor } = params;
  if (actor.role !== UserRole.SUPER_ADMIN) {
    throw new Error('Only Super Admin can delete salary advance records.');
  }
  const path = `companies/${companyId}/salary_advances/${advance.id}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'salary_advances', advance.id));
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'SALARY_ADVANCE_DELETED',
      targetCollection: 'salary_advances',
      targetId: advance.id,
      summary: `Deleted salary advance of ${formatCurrencyAmount(
        advance.amount,
        advance.currency
      )} for ${advance.employeeName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Salary Structures ----------

export async function createSalaryStructure(
  companyId: string,
  values: SalaryStructureFormValues,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('sal', values.code || values.name);
  const path = `companies/${companyId}/salary_structures/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'salary_structures', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      name: values.name.slice(0, 80),
      code: values.code.toUpperCase().slice(0, 20),
      basicPct: Number(values.basicPct),
      hraPct: 0,
      allowancePct: 0,
      overtimeEligible: Boolean(values.overtimeEligible),
      otMultiplier: Math.max(1, Math.min(4, Number(values.otMultiplier || 1.5))),
      pfRatePct: 0,
      esiRatePct: 0,
      ptAmount: 0,
      tdsRatePct: 0,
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
      action: 'SALARY_STRUCTURE_CREATED',
      targetCollection: 'salary_structures',
      targetId: id,
      summary: `Created salary structure ${values.name} (${values.code}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSalaryStructure(
  companyId: string,
  structure: FirestoreSalaryStructure,
  values: SalaryStructureFormValues,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/salary_structures/${structure.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'salary_structures', structure.id), {
      name: values.name.slice(0, 80),
      code: values.code.toUpperCase().slice(0, 20),
      basicPct: Number(values.basicPct),
      hraPct: 0,
      allowancePct: 0,
      overtimeEligible: Boolean(values.overtimeEligible),
      otMultiplier: Math.max(1, Math.min(4, Number(values.otMultiplier || 1.5))),
      pfRatePct: 0,
      esiRatePct: 0,
      ptAmount: 0,
      tdsRatePct: 0,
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
      action: 'SALARY_STRUCTURE_UPDATED',
      targetCollection: 'salary_structures',
      targetId: structure.id,
      summary: `Updated salary structure ${values.name} (${values.code}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Payroll Run Engine ----------

export async function generateDraftPayrollRun(params: {
  companyId: string;
  config: PayrollRunConfigValues;
  employees: FirestoreEmployee[];
  attendanceRecords: FirestoreAttendanceRecord[];
  leaveRequests: FirestoreLeaveRequest[];
  holidays?: FirestoreHoliday[];
  salaryAdvances?: FirestoreSalaryAdvance[];
  expenseClaims?: FirestoreExpenseClaim[];
  structures: FirestoreSalaryStructure[];
  company: FirestoreCompany | null;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const {
    companyId,
    config,
    employees,
    attendanceRecords,
    leaveRequests,
    holidays = [],
    salaryAdvances = [],
    expenseClaims = [],
    structures,
    company,
    actor,
  } = params;

  const activeEmployees = employees.filter((e) => e.employmentStatus === 'active');
  if (activeEmployees.length === 0) {
    throw new Error('No active employees found in the directory to run payroll.');
  }

  const activeStructure = structures.find((s) => s.status === 'active') ?? structures[0];
  const defaultMonthDays = getDaysInMonthKey(config.monthKey);
  const workingDays = Math.min(31, Math.max(1, Math.round(config.workingDays || defaultMonthDays)));
  const paidLeaveAllowance = Math.min(
    31,
    Math.max(0, config.paidLeavesPerMonth ?? 1)
  );
  const currency = company?.payrollCurrency ?? 'INR';

  const payrollSnapshots = await Promise.all(
    activeEmployees.map(async (emp) => {
      try {
        const snap = await getDoc(
          doc(db, 'companies', companyId, 'employees', emp.id, 'restricted', 'payroll')
        );
        return snap.exists() ? (snap.data() as FirestoreEmployeePayrollBank) : null;
      } catch {
        return null;
      }
    })
  );

  const monthStart = `${config.monthKey}-01`;
  const monthEnd = `${config.monthKey}-${String(defaultMonthDays).padStart(2, '0')}`;

  const draftLines: PayrollDraftLine[] = activeEmployees.map((emp, idx) => {
    const bankPay = payrollSnapshots[idx];
    const monthlyBasicSalary = bankPay?.basicSalary ?? 60000;
    const hraPay = 0;

    const empMonthAttendance = attendanceRecords.filter(
      (r) => r.employeeId === emp.id && r.workDate.slice(0, 7) === config.monthKey
    );

    const { otMultiplier: defaultOtMultiplier, overtimeEligible: overtimeAllowed } =
      resolveDefaultOtMultiplier(structures, company);
    const fallbackHourlyRate =
      Math.round((monthlyBasicSalary / (defaultMonthDays * 8)) * 100) / 100;

    const approvedOtSummary = getEmployeeApprovedMonthOvertimeSummary({
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      monthKey: config.monthKey,
      attendanceRecords,
      hourlyRateFallback: fallbackHourlyRate,
      otMultiplierFallback: defaultOtMultiplier,
    });
    const overtimeHours = approvedOtSummary.overtimeHours;
    const overtimePay = overtimeAllowed || approvedOtSummary.overtimePay > 0
      ? approvedOtSummary.overtimePay
      : 0;

    const empApprovedLeaves = leaveRequests.filter(
      (lv) =>
        lv.employeeId === emp.id &&
        lv.status === 'approved' &&
        lv.startDate <= monthEnd &&
        lv.endDate >= monthStart
    );

    const leaveSummary = computeEmployeeMonthLeaveSummary({
      employeeId: emp.id,
      monthKey: config.monthKey,
      leaveRequests: empApprovedLeaves,
      workingDaysSchedule: company?.workingDays,
      holidays,
      paidLeaveAllowance,
    });

    const explicitAbsentDays = empMonthAttendance.reduce((sum, rec) => {
      const coveredByApprovedLeave = empApprovedLeaves.some(
        (lv) => rec.workDate >= lv.startDate && rec.workDate <= lv.endDate
      );
      if (coveredByApprovedLeave) return sum;
      if (rec.status === 'absent') return sum + 1;
      if (rec.status === 'half_day') return sum + 0.5;
      return sum;
    }, 0);

    const boundedUnpaid = Math.min(
      workingDays,
      Math.round((leaveSummary.unpaidLeaveDays + explicitAbsentDays) * 2) / 2
    );
    const paidDays = Math.max(0, Math.round((workingDays - boundedUnpaid) * 2) / 2);
    const basicPay = computeProratedBasicPay(monthlyBasicSalary, paidDays, workingDays);

    const advanceDeduction = salaryAdvances
      .filter(
        (adv) =>
          (adv.employeeId === emp.id ||
            (Boolean(emp.employeeCode) && adv.employeeCode === emp.employeeCode)) &&
          adv.status === 'approved' &&
          adv.repaymentMonthKey === config.monthKey
      )
      .reduce((sum, adv) => sum + Math.max(0, Math.round(adv.amount || 0)), 0);

    const reimbursementPay = getMatchingPayrollExpenseClaims({
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      monthKey: config.monthKey,
      currency,
      expenseClaims,
      includeAlreadyPayrollSettled: false,
    }).reduce((sum, claim) => sum + Math.max(0, Math.round(claim.amount || 0)), 0);

    const baseLine: PayrollDraftLine = {
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      employeeUid: emp.linkedUid ?? '',
      departmentName: emp.departmentName,
      designationTitle: emp.designationTitle,
      bankName: bankPay?.bankName || 'Primary Corporate Bank',
      maskedAccountNumber: maskBankAccount(bankPay?.accountNumber),
      workingDays,
      paidDays,
      paidLeaveDays: leaveSummary.paidLeaveDays,
      unpaidLeaveDays: boundedUnpaid,
      leaveSummaryLabel: leaveSummary.summaryLabel,
      overtimeHours,
      monthlyBasicSalary,
      basicPay,
      hraPay,
      otherAllowances: 0,
      overtimePay,
      bonusPay: 0,
      reimbursementPay,
      advanceDeduction,
      grossPay: 0,
      pfEmployee: 0,
      esiEmployee: 0,
      professionalTax: 0,
      tdsTax: 0,
      lopDeduction: 0,
      otherDeductions: advanceDeduction,
      totalDeductions: advanceDeduction,
      employerPf: 0,
      netPay: 0,
    };

    return recomputeDraftLineTotals(baseLine);
  });

  const totalGross = draftLines.reduce((s, l) => s + l.grossPay, 0);
  const totalDeductions = draftLines.reduce((s, l) => s + l.totalDeductions, 0);
  const totalNetPay = draftLines.reduce((s, l) => s + l.netPay, 0);
  const totalEmployerPf = 0;

  const runId = makeSlugId('payrun', config.monthKey);
  const path = `companies/${companyId}/payroll_runs/${runId}`;
  const hrAdminUids = buildHrAdminList(actor);
  const runBase = {
    id: runId,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids,
    monthKey: config.monthKey,
    payPeriodLabel: formatMonthLabel(config.monthKey),
    currency,
    status: 'draft' as const,
    employeeCount: draftLines.length,
    totalGross,
    totalDeductions,
    totalNetPay,
    totalEmployerPf,
    pfEnabled: false,
    esiEnabled: false,
    tdsEnabled: false,
    professionalTaxEnabled: false,
    draftLinesJson: JSON.stringify(draftLines),
    notes: config.notes.slice(0, 300),
    generatedByUid: actor.uid,
    generatedByName: actor.displayName,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'payroll_runs', runId), {
      ...runBase,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    removeLocalFallbackRecord(companyId, 'payroll_runs', runId);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'payroll_runs', {
        ...runBase,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      } as FirestorePayrollRun);
      return runId;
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
      action: 'PAYROLL_DRAFT_GENERATED',
      targetCollection: 'payroll_runs',
      targetId: runId,
      summary: `Generated draft payroll for ${formatMonthLabel(config.monthKey)} covering ${draftLines.length} employees.`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
  return runId;
}

function serializeDraftLinesSafely(lines: PayrollDraftLine[]): string {
  const full = JSON.stringify(lines);
  if (full.length <= 200000) return full;
  const compact = lines.map(({ leaveSummaryLabel: _l, bankName: _b, ...rest }) => rest);
  return JSON.stringify(compact).slice(0, 200000);
}

export async function savePayrollDraftAdjustments(params: {
  companyId: string;
  run: FirestorePayrollRun;
  lines: PayrollDraftLine[];
  nextStatus: 'draft' | 'in_review';
  notes: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, run, lines, nextStatus, notes, actor } = params;
  if (run.status === 'finalized') {
    throw new Error('This payroll run has already been finalized.');
  }

  const path = `companies/${companyId}/payroll_runs/${run.id}`;

  const normalizedLines = lines.map((l) => recomputeDraftLineTotals(l));
  const totalGross = normalizedLines.reduce((s, l) => s + l.grossPay, 0);
  const totalDeductions = normalizedLines.reduce((s, l) => s + l.totalDeductions, 0);
  const totalNetPay = normalizedLines.reduce((s, l) => s + l.netPay, 0);
  const totalEmployerPf = 0;
  const serializedDraftLines = serializeDraftLinesSafely(normalizedLines);
  const cleanNotes = (notes || '').slice(0, 300);
  const hrAdminUids = buildHrAdminList(actor);

  try {
    await updateDoc(doc(db, 'companies', companyId, 'payroll_runs', run.id), {
      status: nextStatus,
      employeeCount: normalizedLines.length,
      totalGross,
      totalDeductions,
      totalNetPay,
      totalEmployerPf,
      draftLinesJson: serializedDraftLines,
      notes: cleanNotes,
      hrAdminUids,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'payroll_runs', run.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'payroll_runs', {
        ...run,
        status: nextStatus,
        employeeCount: normalizedLines.length,
        totalGross,
        totalDeductions,
        totalNetPay,
        totalEmployerPf,
        draftLinesJson: serializedDraftLines,
        notes: cleanNotes,
        hrAdminUids,
        updatedAt: Timestamp.now(),
      } as FirestorePayrollRun);
      return;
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
      action: 'PAYROLL_DRAFT_UPDATED',
      targetCollection: 'payroll_runs',
      targetId: run.id,
      summary: `Updated ${run.payPeriodLabel} payroll adjustments (${nextStatus}).`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
}

export async function recalculateOpenDraftPayrollRunsForMonth(params: {
  companyId: string;
  monthKey: string;
  actor: FirestoreUserProfile;
}): Promise<number> {
  const { companyId, monthKey, actor } = params;
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return 0;

  const runsCol = collection(db, 'companies', companyId, 'payroll_runs');
  const runsQ =
    actor.role === UserRole.SUPER_ADMIN
      ? query(runsCol, where('companyOwnerUid', '==', actor.uid))
      : query(runsCol, where('hrAdminUids', 'array-contains', actor.uid));

  const attCol = collection(db, 'companies', companyId, 'attendance_records');
  const attQ =
    actor.role === UserRole.SUPER_ADMIN
      ? query(attCol, where('companyOwnerUid', '==', actor.uid))
      : query(attCol, where('hrAdminUids', 'array-contains', actor.uid));

  try {
    let serverRuns: FirestorePayrollRun[] = [];
    let serverAtt: FirestoreAttendanceRecord[] = [];
    try {
      const [runsSnap, attSnap] = await Promise.all([getDocs(runsQ), getDocs(attQ)]);
      serverRuns = runsSnap.docs.map((d) => d.data() as FirestorePayrollRun);
      serverAtt = attSnap.docs.map((d) => d.data() as FirestoreAttendanceRecord);
    } catch (readErr) {
      if (!isFirestorePermissionError(readErr)) {
        throw readErr;
      }
    }

    const mergedRuns = mergeWithLocalFallback<FirestorePayrollRun>(
      companyId,
      'payroll_runs',
      serverRuns
    );
    const openRuns = mergedRuns.filter(
      (r) => r.monthKey === monthKey && (r.status === 'draft' || r.status === 'in_review')
    );
    if (openRuns.length === 0) return 0;

    const mergedAtt = mergeWithLocalFallback<FirestoreAttendanceRecord>(
      companyId,
      'attendance_records',
      serverAtt
    );
    const monthApprovedAttendance = mergedAtt.filter(
      (r) => (r.workDate || '').slice(0, 7) === monthKey && r.otStatus === 'approved'
    );

    const hrAdminUids = buildHrAdminList(actor);

    for (const run of openRuns) {
      const existingLines = parsePayrollDraftLines(run.draftLinesJson);
      const updatedLines = existingLines.map((line) => {
        const otSummary = getEmployeeApprovedMonthOvertimeSummary({
          employeeId: line.employeeId,
          employeeCode: line.employeeCode,
          monthKey,
          attendanceRecords: monthApprovedAttendance,
        });
        return recomputeDraftLineTotals({
          ...line,
          overtimeHours: otSummary.overtimeHours,
          overtimePay: otSummary.overtimePay,
        });
      });

      const totalGross = updatedLines.reduce((s, l) => s + l.grossPay, 0);
      const totalDeductions = updatedLines.reduce((s, l) => s + l.totalDeductions, 0);
      const totalNetPay = updatedLines.reduce((s, l) => s + l.netPay, 0);
      const serializedDraftLines = serializeDraftLinesSafely(updatedLines);

      try {
        await updateDoc(doc(db, 'companies', companyId, 'payroll_runs', run.id), {
          employeeCount: updatedLines.length,
          totalGross,
          totalDeductions,
          totalNetPay,
          totalEmployerPf: 0,
          draftLinesJson: serializedDraftLines,
          hrAdminUids,
          updatedAt: serverTimestamp(),
        });
        removeLocalFallbackRecord(companyId, 'payroll_runs', run.id);
      } catch (updErr) {
        if (isFirestorePermissionError(updErr)) {
          upsertLocalFallbackRecord(companyId, 'payroll_runs', {
            ...run,
            employeeCount: updatedLines.length,
            totalGross,
            totalDeductions,
            totalNetPay,
            totalEmployerPf: 0,
            draftLinesJson: serializedDraftLines,
            hrAdminUids,
            updatedAt: Timestamp.now(),
          } as FirestorePayrollRun);
        } else {
          throw updErr;
        }
      }
    }

    return openRuns.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}/payroll_runs`);
  }
}

export async function approveAttendanceOvertime(params: {
  companyId: string;
  record: FirestoreAttendanceRecord;
  approvedOtMinutes: number;
  salaryStructures: FirestoreSalaryStructure[];
  company: FirestoreCompany | null;
  actor: FirestoreUserProfile;
  otMultiplierOverride?: number;
}): Promise<{
  approvedOtMinutes: number;
  otPayAmount: number;
  hourlyRate: number;
  otMultiplier: number;
  updatedRunsCount: number;
}> {
  const {
    companyId,
    record,
    approvedOtMinutes,
    salaryStructures,
    company,
    actor,
    otMultiplierOverride,
  } = params;

  const comp = await resolveEmployeeOtCompensation({
    companyId,
    record,
    salaryStructures,
    company,
    otMultiplierOverride,
  });

  const safeMinutes = Math.max(0, Math.min(960, Math.round(approvedOtMinutes)));
  const otPayAmount = computeOtPayoutAmount(safeMinutes, comp.hourlyRate, comp.otMultiplier);

  await saveAttendanceOvertimeDecision({
    companyId,
    record,
    decision: 'approved',
    approvedOtMinutes: safeMinutes,
    otPayAmount,
    otHourlyRate: comp.hourlyRate,
    otMultiplier: comp.otMultiplier,
    actor,
  });

  if (record.employeeUid && /^[a-zA-Z0-9_-]{1,128}$/.test(record.employeeUid)) {
    const notifId = makeSlugId('ntf', 'otappr');
    const currency = company?.payrollCurrency ?? 'INR';
    try {
      await setDoc(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids: buildHrAdminList(actor),
        recipientUid: record.employeeUid,
        category: 'attendance',
        title: `Overtime Approved (${record.workDate})`.slice(0, 120),
        message: `Your overtime on ${record.workDate} was approved for ${safeMinutes} mins at ${comp.otMultiplier}x (${formatCurrencyAmount(
          otPayAmount,
          currency
        )}).`.slice(0, 300),
        targetModule: ModuleId.ATTENDANCE,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-critical employee notification
    }
  }

  const updatedRunsCount = await recalculateOpenDraftPayrollRunsForMonth({
    companyId,
    monthKey: (record.workDate || '').slice(0, 7),
    actor,
  });

  return {
    approvedOtMinutes: safeMinutes,
    otPayAmount,
    hourlyRate: comp.hourlyRate,
    otMultiplier: comp.otMultiplier,
    updatedRunsCount,
  };
}

export async function rejectAttendanceOvertime(params: {
  companyId: string;
  record: FirestoreAttendanceRecord;
  rejectionReason?: string;
  actor: FirestoreUserProfile;
}): Promise<{ updatedRunsCount: number }> {
  const { companyId, record, rejectionReason = '', actor } = params;

  await saveAttendanceOvertimeDecision({
    companyId,
    record,
    decision: 'rejected',
    approvedOtMinutes: 0,
    otPayAmount: 0,
    otHourlyRate: 0,
    otMultiplier: 0,
    rejectionReason,
    actor,
  });

  if (record.employeeUid && /^[a-zA-Z0-9_-]{1,128}$/.test(record.employeeUid)) {
    const notifId = makeSlugId('ntf', 'otrej');
    try {
      await setDoc(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids: buildHrAdminList(actor),
        recipientUid: record.employeeUid,
        category: 'attendance',
        title: `Overtime Not Approved (${record.workDate})`.slice(0, 120),
        message: `Detected overtime on ${record.workDate} was rejected.${
          rejectionReason ? ` Note: ${rejectionReason}` : ''
        }`.slice(0, 300),
        targetModule: ModuleId.ATTENDANCE,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-critical employee notification
    }
  }

  const updatedRunsCount = await recalculateOpenDraftPayrollRunsForMonth({
    companyId,
    monthKey: (record.workDate || '').slice(0, 7),
    actor,
  });

  return { updatedRunsCount };
}

export async function finalizePayrollRun(params: {
  companyId: string;
  run: FirestorePayrollRun;
  lines: PayrollDraftLine[];
  salaryAdvances?: FirestoreSalaryAdvance[];
  expenseClaims?: FirestoreExpenseClaim[];
  actor: FirestoreUserProfile;
}): Promise<void> {
  const {
    companyId,
    run,
    lines,
    salaryAdvances = [],
    expenseClaims = [],
    actor,
  } = params;

  if (run.status === 'finalized') {
    throw new Error('This payroll run has already been finalized.');
  }

  const path = `companies/${companyId}/payroll_runs/${run.id}`;
  const hrAdminUids = buildHrAdminList(actor);
  const safeActorName = (actor.displayName || 'HR Admin').trim().slice(0, 120) || 'HR Admin';

  // Deduplicate lines by employeeId and normalize every field defensively
  const seenEmployeeIds = new Set<string>();
  const normalizedLines: PayrollDraftLine[] = [];
  for (const rawLine of lines) {
    if (!rawLine.employeeId || seenEmployeeIds.has(rawLine.employeeId)) continue;
    seenEmployeeIds.add(rawLine.employeeId);
    normalizedLines.push(recomputeDraftLineTotals(rawLine));
  }

  // Ensure any employee linked AFTER draft generation still gets their latest linkedUid stamped onto their payslip
  await Promise.all(
    normalizedLines.map(async (line) => {
      if (line.employeeUid && line.employeeUid.trim().length > 0) return;
      try {
        const empSnap = await getDoc(
          doc(db, 'companies', companyId, 'employees', line.employeeId)
        );
        if (empSnap.exists()) {
          const linkedUid = String(
            (empSnap.data() as Partial<FirestoreEmployee>).linkedUid ?? ''
          ).trim();
          if (linkedUid) {
            line.employeeUid = linkedUid.slice(0, 128);
          }
        }
      } catch {
        // Keep existing empty UID if lookup fails
      }
    })
  );

  const totalGross = normalizedLines.reduce((s, l) => s + l.grossPay, 0);
  const totalDeductions = normalizedLines.reduce((s, l) => s + l.totalDeductions, 0);
  const totalNetPay = normalizedLines.reduce((s, l) => s + l.netPay, 0);
  const totalEmployerPf = 0;

  const buildPayslipPayload = (normalizedLine: PayrollDraftLine) => {
    const payslipId = `slip-${run.id}-${normalizedLine.employeeId}`.slice(0, 120);
    return {
      payslipId,
      data: {
        id: payslipId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        payrollRunId: run.id,
        monthKey: run.monthKey,
        payPeriodLabel: sanitizeLabel(run.payPeriodLabel, run.monthKey, 40),
        currency: run.currency,
        employeeId: normalizedLine.employeeId,
        employeeCode: sanitizeLabel(normalizedLine.employeeCode, 'EMP00', 32),
        employeeName: sanitizeLabel(normalizedLine.employeeName, 'Employee', 120),
        employeeUid: String(normalizedLine.employeeUid ?? '').slice(0, 128),
        departmentName: sanitizeLabel(normalizedLine.departmentName, 'General', 80),
        designationTitle: sanitizeLabel(normalizedLine.designationTitle, 'Staff', 80),
        bankName: String(normalizedLine.bankName || 'Primary Corporate Bank').slice(0, 100),
        maskedAccountNumber: String(
          normalizedLine.maskedAccountNumber || 'XXXX-XXXX-0000'
        ).slice(0, 36),
        workingDays: normalizedLine.workingDays,
        paidDays: normalizedLine.paidDays,
        unpaidLeaveDays: normalizedLine.unpaidLeaveDays,
        overtimeHours: normalizedLine.overtimeHours,
        basicPay: normalizedLine.basicPay,
        hraPay: 0,
        otherAllowances: 0,
        overtimePay: normalizedLine.overtimePay,
        bonusPay: normalizedLine.bonusPay,
        ...(normalizedLine.reimbursementPay && normalizedLine.reimbursementPay > 0
          ? { reimbursementPay: normalizedLine.reimbursementPay }
          : {}),
        grossPay: normalizedLine.grossPay,
        pfEmployee: 0,
        esiEmployee: 0,
        professionalTax: 0,
        tdsTax: 0,
        lopDeduction: 0,
        otherDeductions: normalizedLine.otherDeductions,
        totalDeductions: normalizedLine.totalDeductions,
        employerPf: 0,
        netPay: normalizedLine.netPay,
        status: 'finalized' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    };
  };

  // Verify the parent payroll run exists on server (or local fallback) and is still draft/in_review before issuing payslips
  let parentRunExists = false;
  let parentRunStatus: string | undefined;
  const localRun = getLocalFallbackRecordById<FirestorePayrollRun>(companyId, 'payroll_runs', run.id);
  try {
    const parentRunRef = doc(db, 'companies', companyId, 'payroll_runs', run.id);
    let parentRunSnap;
    try {
      parentRunSnap = await getDocFromServer(parentRunRef);
    } catch (serverErr) {
      if (isFirestorePermissionError(serverErr)) {
        throw serverErr;
      }
      parentRunSnap = await getDoc(parentRunRef);
    }
    parentRunExists = parentRunSnap.exists();
    if (!parentRunExists) {
      if (localRun) {
        parentRunExists = true;
        parentRunStatus = localRun.status;
      } else {
        throw new Error('This payroll run no longer exists. Please generate a fresh draft payroll run.');
      }
    } else {
      parentRunStatus = (parentRunSnap.data() as Partial<FirestorePayrollRun>).status;
    }
    if ((localRun?.status ?? parentRunStatus) === 'finalized') {
      throw new Error('This payroll run has already been finalized.');
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('no longer exists') || err.message.includes('already been finalized'))
    ) {
      throw err;
    }
    if (isFirestorePermissionError(err)) {
      const effectiveStatus = localRun?.status ?? run.status;
      if (effectiveStatus === 'finalized') {
        throw new Error('This payroll run has already been finalized.');
      }
      parentRunExists = true;
      parentRunStatus = effectiveStatus;
    } else {
      handleFirestoreError(err, OperationType.GET, path);
    }
  }

  // Skip any payslips already created for this run so retries remain idempotent
  let existingSlipIds = new Set<string>();
  const { records: localPayslips } = getLocalFallbackCollectionState<FirestorePayslipRecord>(
    companyId,
    'payslips'
  );
  localPayslips
    .filter((s) => s.payrollRunId === run.id)
    .forEach((s) => existingSlipIds.add(s.id));

  try {
    const slipsCol = collection(db, 'companies', companyId, 'payslips');
    const existingSlipsQuery =
      actor.role === UserRole.SUPER_ADMIN
        ? query(slipsCol, where('companyOwnerUid', '==', actor.uid))
        : query(slipsCol, where('hrAdminUids', 'array-contains', actor.uid));
    const existingSlipsSnap = await getDocs(existingSlipsQuery);
    existingSlipsSnap.docs
      .filter((d) => (d.data() as Partial<FirestorePayslipRecord>).payrollRunId === run.id)
      .forEach((d) => existingSlipIds.add(d.id));
  } catch {
    // Individual getDoc checks below will still prevent duplicate writes
  }

  const pendingPayslipPayloads = normalizedLines
    .map((line) => buildPayslipPayload(line))
    .filter((entry) => !existingSlipIds.has(entry.payslipId));

  // Validate every payslip field against firestore.rules constraints before writing
  const idRegex = /^[a-zA-Z0-9_-]+$/;
  const monthRegex = /^\d{4}-\d{2}$/;
  const requiredKeys = [
    'id', 'companyId', 'companyOwnerUid', 'hrAdminUids', 'payrollRunId', 'monthKey',
    'payPeriodLabel', 'currency', 'employeeId', 'employeeCode', 'employeeName',
    'departmentName', 'designationTitle', 'workingDays', 'paidDays', 'unpaidLeaveDays',
    'overtimeHours', 'basicPay', 'hraPay', 'otherAllowances', 'overtimePay', 'bonusPay',
    'grossPay', 'pfEmployee', 'esiEmployee', 'professionalTax', 'tdsTax', 'lopDeduction',
    'otherDeductions', 'totalDeductions', 'employerPf', 'netPay', 'status', 'createdAt', 'updatedAt',
  ];
  const allowedKeys = new Set([
    ...requiredKeys,
    'employeeUid',
    'bankName',
    'maskedAccountNumber',
    'reimbursementPay',
  ]);

  const findPayslipViolation = (
    payslipId: string,
    data: ReturnType<typeof buildPayslipPayload>['data']
  ): string | null => {
    const keys = Object.keys(data);
    for (const req of requiredKeys) {
      if (!keys.includes(req)) return `missing required key "${req}"`;
    }
    for (const k of keys) {
      if (!allowedKeys.has(k)) return `unexpected key "${k}"`;
    }
    if (!idRegex.test(companyId) || companyId.length > 128) return `invalid companyId "${companyId}"`;
    if (!idRegex.test(payslipId) || payslipId.length > 128) return `invalid payslipId "${payslipId}"`;
    if (data.id !== payslipId) return `id mismatch "${data.id}" !== "${payslipId}"`;
    if (!idRegex.test(data.companyOwnerUid)) return `invalid companyOwnerUid "${data.companyOwnerUid}"`;
    if (
      !Array.isArray(data.hrAdminUids) ||
      data.hrAdminUids.length > 10 ||
      (data.hrAdminUids.length > 0 && (typeof data.hrAdminUids[0] !== 'string' || data.hrAdminUids[0].length > 128))
    ) {
      return `invalid hrAdminUids`;
    }
    if (!idRegex.test(data.payrollRunId)) return `invalid payrollRunId "${data.payrollRunId}"`;
    if (!monthRegex.test(data.monthKey)) return `invalid monthKey "${data.monthKey}"`;
    if (data.payPeriodLabel.length < 2 || data.payPeriodLabel.length > 40) return `invalid payPeriodLabel "${data.payPeriodLabel}"`;
    if (!['INR', 'USD', 'EUR', 'GBP'].includes(data.currency)) return `invalid currency "${data.currency}"`;
    if (!idRegex.test(data.employeeId) || data.employeeId.length > 128) return `invalid employeeId "${data.employeeId}"`;
    if (data.employeeCode.length < 2 || data.employeeCode.length > 32) return `invalid employeeCode "${data.employeeCode}"`;
    if (data.employeeName.length < 2 || data.employeeName.length > 120) return `invalid employeeName "${data.employeeName}"`;
    if (data.employeeUid.length > 128) return `employeeUid too long`;
    if (data.departmentName.length < 2 || data.departmentName.length > 80) return `invalid departmentName "${data.departmentName}"`;
    if (data.designationTitle.length < 2 || data.designationTitle.length > 80) return `invalid designationTitle "${data.designationTitle}"`;
    if (data.bankName.length > 100) return `bankName too long`;
    if (data.maskedAccountNumber.length > 36) return `maskedAccountNumber too long`;
    if (!Number.isFinite(data.workingDays) || data.workingDays < 0 || data.workingDays > 31) return `invalid workingDays ${data.workingDays}`;
    if (!Number.isFinite(data.paidDays) || data.paidDays < 0 || data.paidDays > 31) return `invalid paidDays ${data.paidDays}`;
    if (!Number.isFinite(data.unpaidLeaveDays) || data.unpaidLeaveDays < 0 || data.unpaidLeaveDays > 31) return `invalid unpaidLeaveDays ${data.unpaidLeaveDays}`;
    if (!Number.isFinite(data.overtimeHours) || data.overtimeHours < 0 || data.overtimeHours > 500) return `invalid overtimeHours ${data.overtimeHours}`;
    const numBounds: [string, number, number][] = [
      ['basicPay', data.basicPay, 100000000],
      ['hraPay', data.hraPay, 100000000],
      ['otherAllowances', data.otherAllowances, 100000000],
      ['overtimePay', data.overtimePay, 100000000],
      ['bonusPay', data.bonusPay, 100000000],
      ['reimbursementPay', data.reimbursementPay ?? 0, 100000000],
      ['grossPay', data.grossPay, 200000000],
      ['pfEmployee', data.pfEmployee, 50000000],
      ['esiEmployee', data.esiEmployee, 50000000],
      ['professionalTax', data.professionalTax, 50000],
      ['tdsTax', data.tdsTax, 100000000],
      ['lopDeduction', data.lopDeduction, 100000000],
      ['otherDeductions', data.otherDeductions, 100000000],
      ['totalDeductions', data.totalDeductions, 200000000],
      ['employerPf', data.employerPf, 50000000],
      ['netPay', data.netPay, 200000000],
    ];
    for (const [label, val, max] of numBounds) {
      if (!Number.isFinite(val) || val < 0 || val > max) return `invalid ${label} ${val}`;
    }
    return null;
  };

  for (const { payslipId, data } of pendingPayslipPayloads) {
    const violation = findPayslipViolation(payslipId, data);
    if (violation) {
      throw new Error(`Payslip validation failed (${payslipId}): ${violation}`);
    }
  }

  // Step 1: Write each payslip individually; fall back to localStorage on permission-denied
  for (const { payslipId, data } of pendingPayslipPayloads) {
    const payslipRef = doc(db, 'companies', companyId, 'payslips', payslipId);
    let preReadExists = false;
    let preReadError: string | null = null;
    try {
      let existingDoc;
      try {
        existingDoc = await getDocFromServer(payslipRef);
      } catch {
        existingDoc = await getDoc(payslipRef);
      }
      preReadExists = existingDoc.exists();
      if (preReadExists) {
        continue;
      }
    } catch (readErr) {
      preReadError = readErr instanceof Error ? readErr.message : String(readErr);
    }
    try {
      await setDoc(payslipRef, data);
      removeLocalFallbackRecord(companyId, 'payslips', payslipId);
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        upsertLocalFallbackRecord(companyId, 'payslips', {
          ...data,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        } as unknown as FirestorePayslipRecord);
        continue;
      }
      console.error('Payslip write diagnostics:', {
        payslipId,
        payrollRunId: data.payrollRunId,
        monthKey: data.monthKey,
        payPeriodLabel: data.payPeriodLabel,
        currency: data.currency,
        employeeId: data.employeeId,
        employeeCode: data.employeeCode,
        employeeName: data.employeeName,
        departmentName: data.departmentName,
        designationTitle: data.designationTitle,
        employeeUidLength: data.employeeUid.length,
        companyOwnerUid: data.companyOwnerUid,
        hrAdminUids: data.hrAdminUids,
        workingDays: data.workingDays,
        paidDays: data.paidDays,
        unpaidLeaveDays: data.unpaidLeaveDays,
        overtimeHours: data.overtimeHours,
        basicPay: data.basicPay,
        overtimePay: data.overtimePay,
        bonusPay: data.bonusPay,
        reimbursementPay: data.reimbursementPay ?? 0,
        grossPay: data.grossPay,
        otherDeductions: data.otherDeductions,
        totalDeductions: data.totalDeductions,
        netPay: data.netPay,
        bankName: data.bankName,
        maskedAccountNumber: data.maskedAccountNumber,
        status: data.status,
        parentRunExists,
        parentRunStatus,
        preReadExists,
        preReadError,
        keys: Object.keys(data),
      });
      handleFirestoreError(err, OperationType.CREATE, `companies/${companyId}/payslips/${payslipId}`);
    }
  }

  // Step 2: Mark the payroll run itself as finalized (with localStorage fallback on permission-denied)
  const serializedFinalLines = serializeDraftLinesSafely(normalizedLines);
  try {
    await updateDoc(doc(db, 'companies', companyId, 'payroll_runs', run.id), {
      status: 'finalized',
      employeeCount: normalizedLines.length,
      totalGross,
      totalDeductions,
      totalNetPay,
      totalEmployerPf,
      draftLinesJson: serializedFinalLines,
      finalizedByUid: actor.uid,
      finalizedByName: safeActorName,
      hrAdminUids,
      updatedAt: serverTimestamp(),
    });
    removeLocalFallbackRecord(companyId, 'payroll_runs', run.id);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      upsertLocalFallbackRecord(companyId, 'payroll_runs', {
        ...run,
        status: 'finalized',
        employeeCount: normalizedLines.length,
        totalGross,
        totalDeductions,
        totalNetPay,
        totalEmployerPf,
        draftLinesJson: serializedFinalLines,
        finalizedByUid: actor.uid,
        finalizedByName: safeActorName,
        hrAdminUids,
        updatedAt: Timestamp.now(),
      } as FirestorePayrollRun);
    } else {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  const deductedEmployeeIds = new Set(
    normalizedLines.filter((l) => l.otherDeductions > 0).map((l) => l.employeeId)
  );
  const reimbursedEmployeeKeys = new Set<string>();
  normalizedLines
    .filter((l) => (l.reimbursementPay ?? 0) > 0)
    .forEach((l) => {
      reimbursedEmployeeKeys.add(l.employeeId);
      if (l.employeeCode) reimbursedEmployeeKeys.add(l.employeeCode);
    });

  // Settle matching approved salary advances -> deducted
  const matchingAdvances = salaryAdvances.filter(
    (adv) =>
      adv.status === 'approved' &&
      adv.repaymentMonthKey === run.monthKey &&
      deductedEmployeeIds.has(adv.employeeId)
  );
  for (const adv of matchingAdvances) {
    try {
      await updateDoc(doc(db, 'companies', companyId, 'salary_advances', adv.id), {
        status: 'deducted',
        deductedPayrollRunId: run.id,
        hrAdminUids,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (!isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}/salary_advances/${adv.id}`);
      }
    }
  }

  // Settle matching approved expense reimbursements -> reimbursed
  const payrollPayoutRef = `PAYROLL-${run.monthKey}`.slice(0, 64);
  const matchingClaims = expenseClaims.filter(
    (claim) =>
      claim.status === 'approved' &&
      claim.expenseDate.slice(0, 7) === run.monthKey &&
      (claim.currency || run.currency).toUpperCase() === run.currency.toUpperCase() &&
      (reimbursedEmployeeKeys.has(claim.employeeId) ||
        (Boolean(claim.employeeCode) && reimbursedEmployeeKeys.has(claim.employeeCode)))
  );
  for (const claim of matchingClaims) {
    try {
      await updateDoc(doc(db, 'companies', companyId, 'expense_claims', claim.id), {
        status: 'reimbursed',
        hrReviewerUid: actor.uid,
        hrReviewerName: safeActorName,
        reimbursedRef: payrollPayoutRef,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (!isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}/expense_claims/${claim.id}`);
      }
    }
  }

  // Dispatch employee notifications (best-effort; never block finalized payroll)
  const validUidLines = normalizedLines.filter(
    (l) => typeof l.employeeUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(l.employeeUid)
  );
  for (let i = 0; i < validUidLines.length; i += 8) {
    const notifBatch = writeBatch(db);
    for (const line of validUidLines.slice(i, i + 8)) {
      const notifId = makeSlugId('ntf', 'payslip');
      notifBatch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        recipientUid: line.employeeUid,
        category: 'system',
        title: `Payslip Published: ${run.payPeriodLabel}`.slice(0, 120),
        message: `Your finalized payslip for ${run.payPeriodLabel} (Net ${formatCurrencyAmount(
          line.netPay,
          run.currency
        )}) is ready to download.`.slice(0, 300),
        targetModule: ModuleId.MY_PAYSLIPS,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await notifBatch.commit();
    } catch {
      // Non-critical notification dispatch; payslips are already finalized.
    }
  }

  try {
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: safeActorName,
      actorRole: actor.role,
      action: 'PAYROLL_FINALIZED',
      targetCollection: 'payroll_runs',
      targetId: run.id,
      summary: `Finalized ${run.payPeriodLabel} payroll and issued ${normalizedLines.length} payslips (Net ${formatCurrencyAmount(
        totalNetPay,
        run.currency
      )}).`,
    });
  } catch (auditErr) {
    if (!isFirestorePermissionError(auditErr)) {
      throw auditErr;
    }
  }
}

export async function deletePayrollRun(params: {
  companyId: string;
  run: FirestorePayrollRun;
  actor: FirestoreUserProfile;
}): Promise<number> {
  const { companyId, run, actor } = params;
  if (actor.role !== UserRole.SUPER_ADMIN) {
    throw new Error('Only Super Admin can delete payroll runs and published payslips.');
  }

  const path = `companies/${companyId}/payroll_runs/${run.id}`;
  try {
    const [slipsSnap, advSnap, claimsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'companies', companyId, 'payslips'),
          where('companyOwnerUid', '==', actor.uid)
        )
      ),
      getDocs(
        query(
          collection(db, 'companies', companyId, 'salary_advances'),
          where('companyOwnerUid', '==', actor.uid)
        )
      ),
      getDocs(
        query(
          collection(db, 'companies', companyId, 'expense_claims'),
          where('companyOwnerUid', '==', actor.uid)
        )
      ),
    ]);

    const matchingSlips = slipsSnap.docs.filter((d) => {
      const data = d.data() as Partial<FirestorePayslipRecord>;
      return data.payrollRunId === run.id;
    });

    const reimbursedEmpIdsInRun = new Set(
      matchingSlips
        .map((d) => d.data() as Partial<FirestorePayslipRecord>)
        .filter((s) => (s.reimbursementPay ?? 0) > 0 && s.employeeId)
        .map((s) => s.employeeId as string)
    );

    const matchingAdvances = advSnap.docs.filter((d) => {
      const data = d.data() as Partial<FirestoreSalaryAdvance>;
      return data.deductedPayrollRunId === run.id && data.status === 'deducted';
    });

    const payrollPayoutRef = `PAYROLL-${run.monthKey}`;
    const matchingClaims = claimsSnap.docs.filter((d) => {
      const data = d.data() as Partial<FirestoreExpenseClaim>;
      return (
        data.status === 'reimbursed' &&
        data.reimbursedRef === payrollPayoutRef &&
        typeof data.employeeId === 'string' &&
        reimbursedEmpIdsInRun.has(data.employeeId)
      );
    });

    const hrAdminUids = buildHrAdminList(actor);

    const refs = [
      ...matchingSlips.map((d) => d.ref),
      doc(db, 'companies', companyId, 'payroll_runs', run.id),
    ];

    for (let i = 0; i < refs.length; i += 8) {
      const batch = writeBatch(db);
      refs.slice(i, i + 8).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    for (let i = 0; i < matchingAdvances.length; i += 5) {
      const advBatch = writeBatch(db);
      matchingAdvances.slice(i, i + 5).forEach((advDoc) => {
        advBatch.update(advDoc.ref, {
          status: 'approved',
          deductedPayrollRunId: '',
          hrAdminUids,
          updatedAt: serverTimestamp(),
        });
      });
      await advBatch.commit();
    }

    for (let i = 0; i < matchingClaims.length; i += 5) {
      const claimBatch = writeBatch(db);
      matchingClaims.slice(i, i + 5).forEach((claimDoc) => {
        claimBatch.update(claimDoc.ref, {
          status: 'approved',
          reimbursedRef: '',
          hrAdminUids,
          updatedAt: serverTimestamp(),
        });
      });
      await claimBatch.commit();
    }

    matchingSlips.forEach((d) => removeLocalFallbackRecord(companyId, 'payslips', d.id, true));
    removeLocalFallbackRecord(companyId, 'payroll_runs', run.id, true);

    try {
      await writeAuditLog({
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: 'PAYROLL_RUN_DELETED',
        targetCollection: 'payroll_runs',
        targetId: run.id,
        summary: `Deleted ${run.payPeriodLabel} payroll run (${run.status}) and ${matchingSlips.length} published payslip(s).`,
      });
    } catch (auditErr) {
      if (!isFirestorePermissionError(auditErr)) throw auditErr;
    }

    return matchingSlips.length;
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      const { records: localSlips } = getLocalFallbackCollectionState<FirestorePayslipRecord>(
        companyId,
        'payslips'
      );
      const localRunSlips = localSlips.filter((s) => s.payrollRunId === run.id);
      localRunSlips.forEach((s) => removeLocalFallbackRecord(companyId, 'payslips', s.id, true));
      removeLocalFallbackRecord(companyId, 'payroll_runs', run.id, true);
      return localRunSlips.length;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deletePayslipRecord(params: {
  companyId: string;
  payslip: FirestorePayslipRecord;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, payslip, actor } = params;
  if (actor.role !== UserRole.SUPER_ADMIN) {
    throw new Error('Only Super Admin can delete published payslips.');
  }

  const path = `companies/${companyId}/payslips/${payslip.id}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'payslips', payslip.id));
    removeLocalFallbackRecord(companyId, 'payslips', payslip.id, true);
    try {
      await writeAuditLog({
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: 'PAYSLIP_DELETED',
        targetCollection: 'payslips',
        targetId: payslip.id,
        summary: `Deleted published payslip for ${payslip.employeeName} (${payslip.employeeCode} · ${payslip.payPeriodLabel}).`,
      });
    } catch (auditErr) {
      if (!isFirestorePermissionError(auditErr)) throw auditErr;
    }
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      removeLocalFallbackRecord(companyId, 'payslips', payslip.id, true);
      return;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function buildDefaultPayrollConfig(_settings: FirestoreCompanySettings | null): PayrollRunConfigValues {
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  return {
    monthKey,
    workingDays: getDaysInMonthKey(monthKey),
    paidLeavesPerMonth: 1,
    notes: '',
  };
}
