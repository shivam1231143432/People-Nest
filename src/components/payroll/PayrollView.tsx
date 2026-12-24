import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Banknote,
  Check,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  PayrollRunConfigValues,
  SalaryAdvanceFormValues,
  SalaryStructureFormValues,
  payrollRunConfigSchema,
  salaryAdvanceFormSchema,
  salaryStructureFormSchema,
} from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
} from '../../services/leaveNotificationsFirestore';
import {
  EmployeeMonthLeaveSummary,
  FirestorePayrollRun,
  FirestorePayslipRecord,
  FirestoreSalaryAdvance,
  FirestoreSalaryStructure,
  PayrollDraftLine,
  PayrollRunStatus,
  SalaryAdvanceStatus,
  buildDefaultPayrollConfig,
  computeEmployeeMonthLeaveSummary,
  computeProratedBasicPay,
  createSalaryAdvance,
  createSalaryStructure,
  deletePayrollRun,
  deletePayslipRecord,
  deleteSalaryAdvance,
  finalizePayrollRun,
  formatCurrencyAmount,
  formatMonthLabel,
  generateDraftPayrollRun,
  getDaysInMonthKey,
  getEmployeeApprovedMonthOvertimeSummary,
  getMatchingPayrollExpenseClaims,
  parsePayrollDraftLines,
  recomputeDraftLineAttendance,
  recomputeDraftLineTotals,
  resolvePayslipReimbursementSummary,
  reviewSalaryAdvance,
  savePayrollDraftAdjustments,
  updateSalaryStructure,
} from '../../services/payrollFirestore';
import { FirestoreExpenseClaim, reviewExpenseAsHR } from '../../services/growthDocsFirestore';
import { FirestoreAttendanceRecord } from '../../services/timeAttendanceFirestore';
import { FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { BRAND_LOGOS } from '../../data/branding';
import { exportPayslipsRegisterToExcel } from '../../utils/excelPayroll';
import { downloadPayslipPdf } from '../../utils/payslipPdf';
import { OvertimeApprovalsPanel } from '../time/OvertimeApprovalsPanel';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface PayrollViewProps {
  salaryStructures: FirestoreSalaryStructure[];
  payrollRuns: FirestorePayrollRun[];
  payslips: FirestorePayslipRecord[];
  salaryAdvances?: FirestoreSalaryAdvance[];
  expenseClaims?: FirestoreExpenseClaim[];
  employees: FirestoreEmployee[];
  attendanceRecords: FirestoreAttendanceRecord[];
  leaveRequests: FirestoreLeaveRequest[];
  holidays?: FirestoreHoliday[];
  loading: boolean;
  effectiveRole: UserRole;
  personalPayslipsOnly?: boolean;
}

type PayrollTab = 'runs' | 'overtime' | 'payslips' | 'advances' | 'structures';

const ADVANCE_STATUS_LABELS: Record<SalaryAdvanceStatus, string> = {
  pending: 'Pending Approval',
  approved: 'Approved (Due Next Payroll)',
  deducted: 'Deducted in Payroll',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const ADVANCE_STATUS_CLASS: Record<SalaryAdvanceStatus, string> = {
  pending: 'font-medium text-amber-700 dark:text-amber-400',
  approved: 'font-medium text-blue-700 dark:text-blue-400',
  deducted: 'font-medium text-emerald-700 dark:text-emerald-400',
  rejected: 'font-medium text-red-600 dark:text-red-400',
  cancelled: 'font-medium text-slate-500 dark:text-slate-400',
};

const RUN_STATUS_LABELS: Record<PayrollRunStatus, string> = {
  draft: 'Draft',
  in_review: 'In Review',
  finalized: 'Finalized',
};

const RUN_STATUS_CLASS: Record<PayrollRunStatus, string> = {
  draft: 'font-medium text-amber-700 dark:text-amber-400',
  in_review: 'font-medium text-blue-700 dark:text-blue-400',
  finalized: 'font-medium text-emerald-700 dark:text-emerald-400',
};

export function PayrollView({
  salaryStructures,
  payrollRuns,
  payslips,
  salaryAdvances = [],
  expenseClaims = [],
  employees,
  attendanceRecords,
  leaveRequests,
  holidays = [],
  loading,
  effectiveRole,
  personalPayslipsOnly = false,
}: PayrollViewProps) {
  const { userProfile, company, companySettings } = useAuth();
  const { showToast } = useToast();

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canManagePayroll =
    !personalPayslipsOnly &&
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canDeletePayroll =
    userProfile?.role === UserRole.SUPER_ADMIN && canManagePayroll;

  const [activeTab, setActiveTab] = useState<PayrollTab>(
    canManagePayroll ? 'runs' : 'payslips'
  );
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [busy, setBusy] = useState(false);

  // Modals
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [structureModalOpen, setStructureModalOpen] = useState(false);
  const [editingStructure, setEditingStructure] = useState<FirestoreSalaryStructure | null>(null);
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);

  // Review Drawer / Modal for Draft Payroll Runs
  const [reviewingRun, setReviewingRun] = useState<FirestorePayrollRun | null>(null);
  const [draftLines, setDraftLines] = useState<PayrollDraftLine[]>([]);
  const [reviewNotes, setReviewNotes] = useState('');
  const [finalizeConfirmOpen, setFinalizeConfirmOpen] = useState(false);

  // Delete Targets
  const [deleteRunTarget, setDeleteRunTarget] = useState<FirestorePayrollRun | null>(null);
  const [deletePayslipTarget, setDeletePayslipTarget] = useState<FirestorePayslipRecord | null>(null);
  const [deleteAdvanceTarget, setDeleteAdvanceTarget] = useState<FirestoreSalaryAdvance | null>(
    null
  );

  // Payslip detail viewer
  const [previewPayslip, setPreviewPayslip] = useState<FirestorePayslipRecord | null>(null);

  const effectiveTab: PayrollTab = canManagePayroll ? activeTab : 'payslips';

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.employmentStatus === 'active'),
    [employees]
  );

  const selfEmployee = useMemo(() => {
    if (!userProfile) return null;
    const byUid = employees.find((e) => e.linkedUid === userProfile.uid);
    if (byUid) return byUid;
    const normalizedName = userProfile.displayName?.trim().toLowerCase();
    if (normalizedName) {
      const byName = employees.find(
        (e) => e.fullName.trim().toLowerCase() === normalizedName
      );
      if (byName) return byName;
    }
    return null;
  }, [employees, userProfile]);

  const runForm = useForm<PayrollRunConfigValues>({
    resolver: zodResolver(payrollRunConfigSchema),
    defaultValues: buildDefaultPayrollConfig(companySettings),
  });

  const structureForm = useForm<SalaryStructureFormValues>({
    resolver: zodResolver(salaryStructureFormSchema),
    defaultValues: {
      name: '',
      code: '',
      basicPct: 100,
      overtimeEligible: true,
      otMultiplier: 1.5,
      description: '',
      status: 'active',
    },
  });

  const todayIsoDate = new Date().toISOString().slice(0, 10);
  const currentMonthKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(
    2,
    '0'
  )}`;

  const advanceForm = useForm<SalaryAdvanceFormValues>({
    resolver: zodResolver(salaryAdvanceFormSchema),
    defaultValues: {
      employeeId: '',
      amount: 0,
      advanceDate: todayIsoDate,
      repaymentMonthKey: currentMonthKey,
      reason: '',
    },
  });

  const pendingOvertimeCount = useMemo(
    () =>
      attendanceRecords.filter(
        (r) => r.otStatus === 'pending' || (!r.otStatus && (r.detectedOtMinutes ?? 0) > 0)
      ).length,
    [attendanceRecords]
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    payslips.forEach((p) => {
      if (canManagePayroll || (userProfile && p.employeeUid === userProfile.uid)) {
        set.add(p.monthKey);
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [payslips, canManagePayroll, userProfile]);

  const filteredPayslips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payslips.filter((p) => {
      if (!canManagePayroll && userProfile && p.employeeUid !== userProfile.uid) {
        return false;
      }
      if (monthFilter !== 'all' && p.monthKey !== monthFilter) return false;
      if (!q) return true;
      return (
        p.employeeName.toLowerCase().includes(q) ||
        p.employeeCode.toLowerCase().includes(q) ||
        p.departmentName.toLowerCase().includes(q) ||
        p.payPeriodLabel.toLowerCase().includes(q)
      );
    });
  }, [payslips, canManagePayroll, userProfile, monthFilter, search]);

  const filteredAdvances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salaryAdvances.filter((adv) => {
      if (!canManagePayroll && userProfile && adv.employeeUid !== userProfile.uid) {
        return false;
      }
      if (!q) return true;
      return (
        adv.employeeName.toLowerCase().includes(q) ||
        adv.employeeCode.toLowerCase().includes(q) ||
        adv.departmentName.toLowerCase().includes(q) ||
        adv.reason.toLowerCase().includes(q) ||
        adv.repaymentMonthKey.toLowerCase().includes(q)
      );
    });
  }, [salaryAdvances, canManagePayroll, userProfile, search]);

  const kpiSummary = useMemo(() => {
    const latestRun = canManagePayroll ? payrollRuns[0] : undefined;
    const finalizedRuns = canManagePayroll
      ? payrollRuns.filter((r) => r.status === 'finalized')
      : [];
    const latestFinalized = finalizedRuns[0];
    const latestSlip = filteredPayslips[0];
    const latestSlipSummary = latestSlip
      ? resolvePayslipReimbursementSummary(latestSlip, expenseClaims)
      : null;
    const latestSlipGross = latestSlipSummary?.grossPay ?? 0;
    const latestSlipNet = latestSlipSummary?.netPay ?? 0;

    return {
      currency: latestRun?.currency || latestSlip?.currency || company?.payrollCurrency || 'INR',
      latestNet: canManagePayroll
        ? latestFinalized?.totalNetPay ?? latestRun?.totalNetPay ?? latestSlipNet
        : latestSlipNet,
      latestGross: canManagePayroll
        ? latestFinalized?.totalGross ?? latestRun?.totalGross ?? latestSlipGross
        : latestSlipGross,
      payslipCount: filteredPayslips.length,
      pendingRunsCount: canManagePayroll
        ? payrollRuns.filter((r) => r.status !== 'finalized').length
        : 0,
      activeStructuresCount: canManagePayroll
        ? salaryStructures.filter((s) => s.status === 'active').length
        : 0,
      openAdvancesAmount: canManagePayroll
        ? filteredAdvances
            .filter((a) => a.status === 'approved' || a.status === 'pending')
            .reduce((sum, a) => sum + (a.amount || 0), 0)
        : 0,
    };
  }, [
    canManagePayroll,
    payrollRuns,
    filteredPayslips,
    filteredAdvances,
    expenseClaims,
    company?.payrollCurrency,
    salaryStructures,
  ]);

  const openNewRunModal = () => {
    runForm.reset(buildDefaultPayrollConfig(companySettings));
    setRunModalOpen(true);
  };

  const openAdvanceModal = () => {
    const defaultEmpId = canManagePayroll
      ? activeEmployees[0]?.id || employees[0]?.id || ''
      : selfEmployee?.id || '';
    advanceForm.reset({
      employeeId: defaultEmpId,
      amount: 0,
      advanceDate: new Date().toISOString().slice(0, 10),
      repaymentMonthKey: `${new Date().getFullYear()}-${String(
        new Date().getMonth() + 1
      ).padStart(2, '0')}`,
      reason: '',
    });
    setAdvanceModalOpen(true);
  };

  const openCreateStructure = () => {
    setEditingStructure(null);
    structureForm.reset({
      name: '',
      code: '',
      basicPct: 100,
      overtimeEligible: true,
      otMultiplier: 1.5,
      description: '',
      status: 'active',
    });
    setStructureModalOpen(true);
  };

  const openEditStructure = (s: FirestoreSalaryStructure) => {
    setEditingStructure(s);
    const clampedBasic = Math.min(100, Math.max(10, Math.round(s.basicPct || 100)));
    structureForm.reset({
      name: s.name,
      code: s.code,
      basicPct: clampedBasic,
      overtimeEligible: s.overtimeEligible,
      otMultiplier: s.otMultiplier ?? 1.5,
      description: s.description || '',
      status: s.status,
    });
    setStructureModalOpen(true);
  };

  const getPayslipLeaveSummary = (p: FirestorePayslipRecord): EmployeeMonthLeaveSummary =>
    computeEmployeeMonthLeaveSummary({
      employeeId: p.employeeId,
      monthKey: p.monthKey,
      leaveRequests,
      workingDaysSchedule: company?.workingDays,
      holidays,
      finalizedUnpaidDays: p.unpaidLeaveDays,
    });

  const buildSyncedDraftLines = (run: FirestorePayrollRun, sourceLines: PayrollDraftLine[]) =>
    sourceLines.map((line) => {
      const monthlyBasicSalary = line.monthlyBasicSalary ?? line.basicPay;
      const workingDays = Math.min(31, Math.max(1, Math.round(line.workingDays || 30)));
      const paidDays = Math.min(workingDays, Math.max(0, line.paidDays ?? workingDays));
      const liveLeaveSummary = computeEmployeeMonthLeaveSummary({
        employeeId: line.employeeId,
        monthKey: run.monthKey,
        leaveRequests,
        workingDaysSchedule: company?.workingDays,
        holidays,
        finalizedUnpaidDays: line.unpaidLeaveDays,
      });
      const liveReimbursementTotal = getMatchingPayrollExpenseClaims({
        employeeId: line.employeeId,
        employeeCode: line.employeeCode,
        monthKey: run.monthKey,
        currency: run.currency,
        expenseClaims,
        includeAlreadyPayrollSettled: false,
      }).reduce((sum, claim) => sum + Math.max(0, Math.round(claim.amount || 0)), 0);
      const liveAdvanceTotal = salaryAdvances
        .filter(
          (adv) =>
            (adv.employeeId === line.employeeId ||
              (Boolean(line.employeeCode) && adv.employeeCode === line.employeeCode)) &&
            adv.status === 'approved' &&
            adv.repaymentMonthKey === run.monthKey
        )
        .reduce((sum, adv) => sum + Math.max(0, Math.round(adv.amount || 0)), 0);
      const reimbursementPay = Math.max(
        Math.max(0, Math.round(line.reimbursementPay ?? 0)),
        liveReimbursementTotal
      );
      const advanceDeduction = Math.max(
        Math.max(0, Math.round(line.advanceDeduction ?? line.otherDeductions ?? 0)),
        liveAdvanceTotal
      );
      const approvedOtSummary = getEmployeeApprovedMonthOvertimeSummary({
        employeeId: line.employeeId,
        employeeCode: line.employeeCode,
        monthKey: run.monthKey,
        attendanceRecords,
      });

      return recomputeDraftLineTotals({
        ...line,
        workingDays,
        paidDays,
        paidLeaveDays: line.paidLeaveDays ?? liveLeaveSummary.paidLeaveDays,
        unpaidLeaveDays: Math.max(0, Math.round((workingDays - paidDays) * 2) / 2),
        leaveSummaryLabel: line.leaveSummaryLabel ?? liveLeaveSummary.summaryLabel,
        overtimeHours: approvedOtSummary.overtimeHours,
        overtimePay: approvedOtSummary.overtimePay,
        monthlyBasicSalary,
        basicPay: computeProratedBasicPay(monthlyBasicSalary, paidDays, workingDays),
        reimbursementPay,
        advanceDeduction,
        otherDeductions: advanceDeduction,
      });
    });

  const openReviewRun = (run: FirestorePayrollRun) => {
    setReviewingRun(run);
    setDraftLines(buildSyncedDraftLines(run, parsePayrollDraftLines(run.draftLinesJson)));
    setReviewNotes(run.notes || '');
  };

  const handleSyncDraftExpensesAndAdvances = () => {
    if (!reviewingRun) return;
    setDraftLines((prev) => buildSyncedDraftLines(reviewingRun, prev));
    showToast({
      variant: 'success',
      title: 'Synced live claims & advances',
      description: `Updated approved/reimbursed expenses and advances for ${reviewingRun.payPeriodLabel}.`,
    });
  };

  const getPendingMonthClaimsForEmployee = (
    employeeId: string,
    employeeCode: string | undefined,
    monthKey: string,
    currency: string
  ) =>
    expenseClaims.filter(
      (claim) =>
        (claim.employeeId === employeeId ||
          (Boolean(employeeCode) && claim.employeeCode === employeeCode)) &&
        (claim.status === 'pending_manager' || claim.status === 'pending_hr') &&
        (claim.expenseDate || '').slice(0, 7) === monthKey &&
        (claim.currency || currency).toUpperCase() === currency.toUpperCase()
    );

  const handleQuickApprovePendingClaims = async (
    pendingClaims: FirestoreExpenseClaim[],
    targetEmployeeId?: string
  ) => {
    if (!userProfile || pendingClaims.length === 0) return;
    setBusy(true);
    try {
      let approvedTotal = 0;
      for (const claim of pendingClaims) {
        await reviewExpenseAsHR({
          companyId,
          claim,
          decision: 'approved',
          rejectionReason: '',
          actor: userProfile,
        });
        approvedTotal += Math.max(0, Math.round(claim.amount || 0));
      }
      if (targetEmployeeId && approvedTotal > 0) {
        setDraftLines((prev) =>
          prev.map((line) =>
            line.employeeId === targetEmployeeId
              ? recomputeDraftLineTotals({
                  ...line,
                  reimbursementPay: Math.max(0, Math.round(line.reimbursementPay ?? 0)) + approvedTotal,
                })
              : line
          )
        );
      }
      showToast({
        variant: 'success',
        title: 'Expense claim approved for payroll',
        description: `Included ${formatCurrencyAmount(
          approvedTotal,
          pendingClaims[0]?.currency || 'INR'
        )} reimbursement in payslip.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Approval failed',
        description: err instanceof Error ? err.message : 'Unable to approve expense claim.',
      });
    } finally {
      setBusy(false);
    }
  };


  const handleSaveStructure = structureForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      if (editingStructure) {
        await updateSalaryStructure(companyId, editingStructure, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Salary structure updated',
          description: `${values.name} (${values.code}) saved.`,
        });
      } else {
        await createSalaryStructure(companyId, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Salary structure created',
          description: `${values.name} (${values.code}) is now active.`,
        });
      }
      setStructureModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleGenerateRun = runForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      await generateDraftPayrollRun({
        companyId,
        config: values,
        employees,
        attendanceRecords,
        leaveRequests,
        holidays,
        salaryAdvances,
        expenseClaims,
        structures: salaryStructures,
        company,
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: 'Draft payroll run generated',
        description: `Calculated Basic salary, approved leaves, reimbursements, advances, overtime, and working days for ${values.monthKey}.`,
      });
      setRunModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Payroll generation failed',
        description: err instanceof Error ? err.message : 'Unable to generate payroll run.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleAdjustLineField = (
    employeeId: string,
    field: 'bonusPay' | 'reimbursementPay' | 'advanceDeduction',
    rawValue: number
  ) => {
    if (!reviewingRun) return;
    const safeVal = Number.isNaN(rawValue) ? 0 : Math.max(0, Math.min(10000000, rawValue));
    setDraftLines((prev) =>
      prev.map((line) => {
        if (line.employeeId !== employeeId) return line;
        const rounded = Math.round(safeVal);
        const updated =
          field === 'advanceDeduction'
            ? { ...line, advanceDeduction: rounded, otherDeductions: rounded }
            : field === 'reimbursementPay'
            ? { ...line, reimbursementPay: rounded }
            : { ...line, bonusPay: rounded };
        return recomputeDraftLineTotals(updated);
      })
    );
  };

  const handleAdjustLineDays = (
    employeeId: string,
    field: 'workingDays' | 'paidDays',
    rawValue: number
  ) => {
    if (!reviewingRun || Number.isNaN(rawValue)) return;
    const activeStructure =
      salaryStructures.find((s) => s.status === 'active') ?? salaryStructures[0];
    setDraftLines((prev) =>
      prev.map((line) => {
        if (line.employeeId !== employeeId) return line;
        return recomputeDraftLineAttendance(
          line,
          field === 'workingDays' ? { workingDays: rawValue } : { paidDays: rawValue },
          reviewingRun,
          activeStructure
        );
      })
    );
  };

  const handleSaveDraftReview = async (nextStatus: 'draft' | 'in_review') => {
    if (!reviewingRun || !userProfile) return;
    setBusy(true);
    try {
      await savePayrollDraftAdjustments({
        companyId,
        run: reviewingRun,
        lines: draftLines,
        nextStatus,
        notes: reviewNotes,
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: nextStatus === 'in_review' ? 'Moved to Pre-Finalization Review' : 'Draft Saved',
        description: `${reviewingRun.payPeriodLabel} payroll totals updated.`,
      });
      setReviewingRun(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to update draft.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmFinalize = async () => {
    if (!reviewingRun || !userProfile) return;
    setFinalizeConfirmOpen(false);
    setBusy(true);
    try {
      await finalizePayrollRun({
        companyId,
        run: reviewingRun,
        lines: draftLines,
        salaryAdvances,
        expenseClaims,
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: 'Payroll finalized & payslips issued',
        description: `Published ${draftLines.length} payslips for ${reviewingRun.payPeriodLabel} and notified employees.`,
      });
      setReviewingRun(null);
      setActiveTab('payslips');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Finalization blocked',
        description: err instanceof Error ? err.message : 'Unable to finalize payroll run.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteRun = async () => {
    if (!deleteRunTarget || !userProfile) return;
    const target = deleteRunTarget;
    setDeleteRunTarget(null);
    setBusy(true);
    try {
      const removedPayslips = await deletePayrollRun({
        companyId,
        run: target,
        actor: userProfile,
      });
      if (reviewingRun?.id === target.id) {
        setReviewingRun(null);
      }
      if (previewPayslip?.payrollRunId === target.id) {
        setPreviewPayslip(null);
      }
      if (monthFilter === target.monthKey) {
        setMonthFilter('all');
      }
      showToast({
        variant: 'info',
        title:
          target.status === 'finalized'
            ? 'Published payroll deleted'
            : 'Payroll run deleted',
        description:
          removedPayslips > 0
            ? `Removed ${target.payPeriodLabel} payroll run and ${removedPayslips} published payslip(s).`
            : `Removed ${target.payPeriodLabel} payroll run.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Unable to delete payroll run.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeletePayslip = async () => {
    if (!deletePayslipTarget || !userProfile) return;
    const target = deletePayslipTarget;
    setDeletePayslipTarget(null);
    setBusy(true);
    try {
      await deletePayslipRecord({
        companyId,
        payslip: target,
        actor: userProfile,
      });
      if (previewPayslip?.id === target.id) {
        setPreviewPayslip(null);
      }
      showToast({
        variant: 'info',
        title: 'Published payslip deleted',
        description: `Removed payslip for ${target.employeeName} (${target.payPeriodLabel}).`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Unable to delete payslip.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAdvance = advanceForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    const targetEmployee =
      (values.employeeId && employees.find((e) => e.id === values.employeeId)) ||
      selfEmployee;
    if (!targetEmployee) {
      showToast({
        variant: 'error',
        title: 'Select an employee',
        description: 'No employee profile is linked to this advance entry.',
      });
      return;
    }
    setBusy(true);
    try {
      await createSalaryAdvance({
        companyId,
        values,
        employee: targetEmployee,
        currency: company?.payrollCurrency ?? 'INR',
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: canManagePayroll ? 'Salary advance recorded' : 'Advance request submitted',
        description: `${formatCurrencyAmount(
          values.amount,
          company?.payrollCurrency ?? 'INR'
        )} scheduled for ${formatMonthLabel(values.repaymentMonthKey)} payroll deduction.`,
      });
      setAdvanceModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to record salary advance.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleReviewAdvance = async (
    advance: FirestoreSalaryAdvance,
    decision: 'approved' | 'rejected' | 'cancelled'
  ) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      await reviewSalaryAdvance({
        companyId,
        advance,
        decision,
        actor: userProfile,
      });
      showToast({
        variant: decision === 'approved' ? 'success' : 'info',
        title:
          decision === 'approved'
            ? 'Salary advance approved'
            : decision === 'rejected'
            ? 'Salary advance rejected'
            : 'Advance request cancelled',
        description: `${advance.employeeName} · ${formatCurrencyAmount(
          advance.amount,
          advance.currency
        )}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unable to update advance status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteAdvance = async () => {
    if (!deleteAdvanceTarget || !userProfile) return;
    const target = deleteAdvanceTarget;
    setDeleteAdvanceTarget(null);
    setBusy(true);
    try {
      await deleteSalaryAdvance({
        companyId,
        advance: target,
        actor: userProfile,
      });
      showToast({
        variant: 'info',
        title: 'Salary advance deleted',
        description: `Removed ${formatCurrencyAmount(target.amount, target.currency)} advance for ${
          target.employeeName
        }.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Unable to delete salary advance.',
      });
    } finally {
      setBusy(false);
    }
  };

  const runColumns: TableColumn<FirestorePayrollRun>[] = [
    {
      key: 'payPeriodLabel',
      header: 'Pay Period',
      sortable: true,
      sortValue: (r) => r.monthKey,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.payPeriodLabel}</p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{r.monthKey}</p>
        </div>
      ),
    },
    {
      key: 'employeeCount',
      header: 'Headcount',
      align: 'right',
      render: (r) => <span className="font-mono text-xs tabular-nums">{r.employeeCount}</span>,
    },
    {
      key: 'totalGross',
      header: 'Total Earnings',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.totalGross,
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
          {formatCurrencyAmount(r.totalGross, r.currency)}
        </span>
      ),
    },
    {
      key: 'totalNetPay',
      header: 'Net Disbursement',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.totalNetPay,
      render: (r) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatCurrencyAmount(r.totalNetPay, r.currency)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Workflow Stage',
      render: (r) => (
        <div>
          <span className={`text-xs ${RUN_STATUS_CLASS[r.status]}`}>
            {RUN_STATUS_LABELS[r.status]}
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.finalizedByName ? `Finalized by ${r.finalizedByName}` : `By ${r.generatedByName}`}
          </p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          {r.status !== 'finalized' ? (
            <button
              type="button"
              onClick={() => openReviewRun(r)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>Review & Finalize</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMonthFilter(r.monthKey);
                setActiveTab('payslips');
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Eye className="h-3 w-3" />
              <span>View Payslips</span>
            </button>
          )}

          {canDeletePayroll && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeleteRunTarget(r)}
              aria-label={`Delete ${r.payPeriodLabel} payroll`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>Delete</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  const getPayslipSummary = (p: FirestorePayslipRecord) =>
    resolvePayslipReimbursementSummary(p, expenseClaims);

  const getPayslipReimbursement = (p: FirestorePayslipRecord) =>
    getPayslipSummary(p).reimbursementPay;

  const getPayslipGrossTotal = (p: FirestorePayslipRecord) =>
    getPayslipSummary(p).grossPay;

  const getPayslipAdvanceDeduction = (p: FirestorePayslipRecord) =>
    getPayslipSummary(p).advanceDeduction;

  const getCleanPayslipTotal = (p: FirestorePayslipRecord) =>
    getPayslipSummary(p).netPay;

  const payslipColumns: TableColumn<FirestorePayslipRecord>[] = [
    {
      key: 'payPeriodLabel',
      header: 'Pay Period',
      sortable: true,
      sortValue: (p) => p.monthKey,
      render: (p) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{p.payPeriodLabel}</p>
          <p className="font-mono text-[11px] text-slate-500">{p.monthKey}</p>
        </div>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      sortValue: (p) => p.employeeName,
      render: (p) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{p.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {p.employeeCode} · {p.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'paidDays',
      header: 'Paid / Working',
      align: 'right',
      render: (p) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {p.paidDays}/{p.workingDays}d
        </span>
      ),
    },
    {
      key: 'leaves',
      header: 'Leaves (Auto)',
      align: 'right',
      render: (p) => {
        const leaveSummary = getPayslipLeaveSummary(p);
        const unpaid = Math.max(p.unpaidLeaveDays || 0, leaveSummary.unpaidLeaveDays);
        const paid = leaveSummary.paidLeaveDays;
        const total = Math.round((paid + unpaid) * 2) / 2;
        if (total === 0) {
          return <span className="font-mono text-xs text-slate-400">0d</span>;
        }
        return (
          <div className="text-right">
            <p className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
              {total}d total
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {paid}d Paid · {unpaid}d Unpaid
            </p>
          </div>
        );
      },
    },
    {
      key: 'basicPay',
      header: 'Basic Salary',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.basicPay,
      render: (p) => (
        <span className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
          {formatCurrencyAmount(p.basicPay, p.currency)}
        </span>
      ),
    },
    {
      key: 'reimbursementPay',
      header: 'Reimbursement',
      align: 'right',
      sortable: true,
      sortValue: (p) => getPayslipReimbursement(p),
      render: (p) => {
        const reimb = getPayslipReimbursement(p);
        return (
          <span
            className={`font-mono text-xs tabular-nums ${
              reimb > 0
                ? 'font-medium text-blue-700 dark:text-blue-400'
                : 'text-slate-400'
            }`}
          >
            {reimb > 0 ? `+${formatCurrencyAmount(reimb, p.currency)}` : formatCurrencyAmount(0, p.currency)}
          </span>
        );
      },
    },
    {
      key: 'otherDeductions',
      header: 'Advance Cut',
      align: 'right',
      sortable: true,
      sortValue: (p) => getPayslipAdvanceDeduction(p),
      render: (p) => {
        const adv = getPayslipAdvanceDeduction(p);
        return (
          <span
            className={`font-mono text-xs tabular-nums ${
              adv > 0
                ? 'font-medium text-amber-700 dark:text-amber-400'
                : 'text-slate-400'
            }`}
          >
            {adv > 0 ? `-${formatCurrencyAmount(adv, p.currency)}` : formatCurrencyAmount(0, p.currency)}
          </span>
        );
      },
    },
    {
      key: 'netPay',
      header: 'Net Pay',
      align: 'right',
      sortable: true,
      sortValue: (p) => getCleanPayslipTotal(p),
      render: (p) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatCurrencyAmount(getCleanPayslipTotal(p), p.currency)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Payslip',
      align: 'right',
      render: (p) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setPreviewPayslip(p)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Eye className="h-3 w-3" />
            <span>View</span>
          </button>
          <button
            type="button"
            onClick={() => {
              downloadPayslipPdf(
                p,
                company?.name,
                getPayslipLeaveSummary(p),
                salaryAdvances,
                expenseClaims
              );
              showToast({
                variant: 'success',
                title: 'PDF Payslip downloaded',
                description: `${p.employeeCode} · ${p.payPeriodLabel}`,
              });
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3 w-3" />
            <span>PDF</span>
          </button>
          {canDeletePayroll && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeletePayslipTarget(p)}
              aria-label={`Delete payslip for ${p.employeeName}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>Delete</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  const structureColumns: TableColumn<FirestoreSalaryStructure>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (s) => (
        <span className="font-mono text-xs font-semibold text-navy-700 dark:text-blue-400">
          {s.code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Structure Name',
      render: (s) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{s.name}</p>
          {s.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
              {s.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'split',
      header: 'Basic Salary',
      render: (s) => (
        <span className="font-mono text-xs tabular-nums">
          {s.basicPct}%
        </span>
      ),
    },
    {
      key: 'overtimeEligible',
      header: 'Overtime',
      render: (s) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {s.overtimeEligible
            ? `Eligible (${s.otMultiplier ?? 1.5}x)`
            : 'Not Eligible'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <span
          className={`text-xs font-medium ${
            s.status === 'active'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {s.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <button
          type="button"
          onClick={() => openEditStructure(s)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Pencil className="h-3 w-3" />
          <span>Edit</span>
        </button>
      ),
    },
  ];

  const advanceColumns: TableColumn<FirestoreSalaryAdvance>[] = [
    {
      key: 'advanceDate',
      header: 'Advance Date',
      sortable: true,
      sortValue: (a) => a.advanceDate,
      render: (a) => (
        <div>
          <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
            {a.advanceDate}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Deduct in {formatMonthLabel(a.repaymentMonthKey)}
          </p>
        </div>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      sortValue: (a) => a.employeeName,
      render: (a) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{a.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {a.employeeCode} · {a.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Advance Amount',
      align: 'right',
      sortable: true,
      sortValue: (a) => a.amount,
      render: (a) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {formatCurrencyAmount(a.amount, a.currency)}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (a) => (
        <span className="text-xs text-slate-600 dark:text-slate-300 max-w-xs block truncate">
          {a.reason}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => (
        <div>
          <span className={`text-xs ${ADVANCE_STATUS_CLASS[a.status]}`}>
            {ADVANCE_STATUS_LABELS[a.status]}
          </span>
          {a.approvedByName && a.status !== 'pending' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">By {a.approvedByName}</p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (a) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          {canManagePayroll && a.status === 'pending' && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReviewAdvance(a, 'approved')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-50"
              >
                <Check className="h-3 w-3" />
                <span>Approve</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReviewAdvance(a, 'rejected')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
              >
                <X className="h-3 w-3" />
                <span>Reject</span>
              </button>
            </>
          )}
          {!canManagePayroll &&
            a.status === 'pending' &&
            userProfile &&
            a.createdByUid === userProfile.uid && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReviewAdvance(a, 'cancelled')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <span>Cancel</span>
              </button>
            )}
          {canDeletePayroll && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeleteAdvanceTarget(a)}
              aria-label={`Delete advance for ${a.employeeName}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>Delete</span>
            </button>
          )}
        </div>
      ),
    },
  ];

  const reviewTotals = useMemo(() => {
    return draftLines.reduce(
      (acc, l) => ({
        gross: acc.gross + l.grossPay,
        advance: acc.advance + Math.round(l.advanceDeduction ?? l.otherDeductions ?? 0),
        net: acc.net + l.netPay,
      }),
      { gross: 0, advance: 0, net: 0 }
    );
  }, [draftLines]);

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${
          canManagePayroll ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        }`}
      >
        <StatCard
          label={canManagePayroll ? 'Latest Net Payroll' : 'Latest Net Payslip'}
          value={formatCurrencyAmount(kpiSummary.latestNet, kpiSummary.currency)}
          secondaryLabel={
            canManagePayroll
              ? `${kpiSummary.pendingRunsCount} draft/review runs open`
              : 'Most recent finalized payout'
          }
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          label={canManagePayroll ? 'Gross Compensation' : 'Latest Gross Pay'}
          value={formatCurrencyAmount(kpiSummary.latestGross, kpiSummary.currency)}
          secondaryLabel="Basic + Overtime + Bonus + Reimbursement"
          icon={<Layers className="h-4 w-4" />}
        />
        {canManagePayroll && (
          <StatCard
            label="Active Structures"
            value={kpiSummary.activeStructuresCount}
            secondaryLabel="Basic salary & overtime templates"
            icon={<CheckCircle2 className="h-4 w-4" />}
          />
        )}
        <StatCard
          label={canManagePayroll ? 'Published Payslips' : 'My Published Payslips'}
          value={kpiSummary.payslipCount}
          secondaryLabel="Available for instant PDF download"
          icon={<FileText className="h-4 w-4" />}
        />
      </div>


      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {canManagePayroll ? (
            (
              [
                { id: 'runs', label: 'Payroll Runs' },
                {
                  id: 'overtime',
                  label:
                    pendingOvertimeCount > 0
                      ? `Overtime Approvals (${pendingOvertimeCount})`
                      : 'Overtime Approvals',
                },
                { id: 'payslips', label: 'Published Payslips' },
                { id: 'advances', label: 'Salary Advances' },
                { id: 'structures', label: 'Salary Structures' },
              ] as { id: PayrollTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  effectiveTab === tab.id
                    ? 'bg-navy-900 text-white dark:bg-blue-600'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))
          ) : (
            <span className="rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-blue-600">
              My Monthly Payslips
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {effectiveTab === 'payslips' && (
            <>
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search employee or period..."
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs"
                />
              </div>
              <select
                aria-label="Filter payslips by month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium cursor-pointer"
              >
                <option value="all">All Pay Periods</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {canManagePayroll && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={filteredPayslips.length === 0}
                  leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
                  onClick={() => {
                    exportPayslipsRegisterToExcel(
                      filteredPayslips,
                      'peoplenest_payroll_register',
                      (p) => getPayslipLeaveSummary(p).paidLeaveDays,
                      expenseClaims
                    );
                    showToast({
                      variant: 'success',
                      title: 'Payroll register exported',
                      description: `Downloaded ${filteredPayslips.length} payslip rows (.xlsx).`,
                    });
                  }}
                >
                  Export Excel
                </Button>
              )}
            </>
          )}

          {effectiveTab === 'advances' && (
            <>
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search employee or reason..."
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs"
                />
              </div>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Banknote className="h-3.5 w-3.5" />}
                onClick={openAdvanceModal}
              >
                {canManagePayroll ? 'Record Advance' : 'Request Advance'}
              </Button>
            </>
          )}

          {canManagePayroll && effectiveTab === 'runs' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Banknote className="h-3.5 w-3.5" />}
                onClick={openAdvanceModal}
              >
                Record Advance
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Play className="h-3.5 w-3.5" />}
                onClick={openNewRunModal}
              >
                Run Monthly Payroll
              </Button>
            </div>
          )}

          {canManagePayroll && effectiveTab === 'structures' && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateStructure}
            >
              Add Structure
            </Button>
          )}
        </div>
      </div>

      {/* Main Content */}
      {effectiveTab === 'runs' && canManagePayroll && (
        <DataTable
          columns={runColumns}
          data={payrollRuns}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No monthly payroll runs yet"
          emptyDescription="Generate a draft payroll run to calculate employee Basic salary, overtime, and bonuses."
          emptyActionLabel="Run Monthly Payroll"
          onEmptyAction={openNewRunModal}
        />
      )}

      {effectiveTab === 'overtime' && canManagePayroll && (
        <OvertimeApprovalsPanel
          records={attendanceRecords}
          salaryStructures={salaryStructures}
          loading={loading}
        />
      )}

      {effectiveTab === 'payslips' && (
        <DataTable
          columns={payslipColumns}
          data={filteredPayslips}
          rowKey={(p) => p.id}
          loading={loading}
          emptyTitle={canManagePayroll ? 'No finalized payslips available' : 'No payslips published yet'}
          emptyDescription={
            canManagePayroll
              ? 'Finalize a monthly payroll run to publish employee payslips.'
              : 'Your finalized monthly payslips will appear here once published by HR. If you do not see a payslip after payroll is finalized, ask your admin to link your account in Settings → User Access.'
          }
        />
      )}

      {effectiveTab === 'advances' && (
        <DataTable
          columns={advanceColumns}
          data={filteredAdvances}
          rowKey={(a) => a.id}
          loading={loading}
          emptyTitle="No salary advances recorded"
          emptyDescription={
            canManagePayroll
              ? 'Record an advance given to an employee; approved advances are automatically deducted in the chosen monthly payroll.'
              : 'Request a salary advance to have it reviewed by HR and automatically adjusted in your monthly payslip.'
          }
          emptyActionLabel={canManagePayroll ? 'Record Advance' : 'Request Advance'}
          onEmptyAction={openAdvanceModal}
        />
      )}

      {effectiveTab === 'structures' && canManagePayroll && (
        <DataTable
          columns={structureColumns}
          data={salaryStructures}
          rowKey={(s) => s.id}
          loading={loading}
          emptyTitle="No salary structures defined"
          emptyDescription="Add a salary template specifying Basic percentage and overtime eligibility."
          emptyActionLabel="Add Structure"
          onEmptyAction={openCreateStructure}
        />
      )}

      {/* Generate Monthly Payroll Run Modal */}
      {runModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Generate Monthly Payroll Draft
              </h3>
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleGenerateRun}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Payroll Month (YYYY-MM)</label>
                  <input
                    type="month"
                    {...runForm.register('monthKey', {
                      onChange: (e) => {
                        const nextMonth = String(e.target.value || '');
                        if (/^\d{4}-\d{2}$/.test(nextMonth)) {
                          runForm.setValue('workingDays', getDaysInMonthKey(nextMonth), {
                            shouldValidate: true,
                          });
                        }
                      },
                    })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {runForm.formState.errors.monthKey && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {runForm.formState.errors.monthKey.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Working Days in Month</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    {...runForm.register('workingDays', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                  />
                  {runForm.formState.errors.workingDays && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {runForm.formState.errors.workingDays.message}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  Paid Leaves Allowed / Month
                </label>
                <input
                  type="number"
                  min={0}
                  max={31}
                  step={0.5}
                  {...runForm.register('paidLeavesPerMonth', { valueAsNumber: true })}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                />
                {runForm.formState.errors.paidLeavesPerMonth && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {runForm.formState.errors.paidLeavesPerMonth.message}
                  </p>
                )}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                1 paid leave per month is covered automatically; any extra leaves or absences deduct
                from worked days and pro-rate basic salary (Worked Days ÷ Working Days).
              </p>

              <div>
                <label className="block text-xs font-medium mb-1">Run Notes (Optional)</label>
                <textarea
                  rows={2}
                  {...runForm.register('notes')}
                  placeholder="e.g. Includes Q4 performance incentives and verified overtime."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setRunModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Calculating...' : 'Generate Draft'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pre-Finalization Draft Review & Adjustment Modal */}
      {reviewingRun && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-5xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[92vh] flex flex-col gap-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Pre-Finalization Payroll Review · {reviewingRun.payPeriodLabel}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Adjust paid/working days, bonuses, or reimbursements per employee before locking payslips.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={handleSyncDraftExpensesAndAdvances}
                >
                  Sync Reimbursements
                </Button>
                <button
                  type="button"
                  onClick={() => setReviewingRun(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                <p className="text-[11px] text-slate-500">Employees Included</p>
                <p className="font-mono text-sm font-bold tabular-nums">{draftLines.length}</p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                <p className="text-[11px] text-slate-500">Total Gross</p>
                <p className="font-mono text-sm font-bold tabular-nums">
                  {formatCurrencyAmount(reviewTotals.gross, reviewingRun.currency)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                <p className="text-[11px] text-slate-500">Advance Cut</p>
                <p className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                  -{formatCurrencyAmount(reviewTotals.advance, reviewingRun.currency)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                <p className="text-[11px] text-slate-500">Net Disbursement</p>
                <p className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatCurrencyAmount(reviewTotals.net, reviewingRun.currency)}
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 sticky top-0">
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th className="px-3 py-2.5 font-medium">Employee</th>
                    <th className="px-3 py-2.5 font-medium text-right">Worked / Month Days</th>
                    <th className="px-3 py-2.5 font-medium text-right">Leaves (Auto)</th>
                    <th className="px-3 py-2.5 font-medium text-right">Basic + OT</th>
                    <th className="px-3 py-2.5 font-medium text-right">Bonus</th>
                    <th className="px-3 py-2.5 font-medium text-right">Reimbursement</th>
                    <th className="px-3 py-2.5 font-medium text-right">Advance Cut</th>
                    <th className="px-3 py-2.5 font-medium text-right">Net Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {draftLines.map((line) => (
                    <tr key={line.employeeId}>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {line.employeeName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {line.employeeCode} · {line.departmentName}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1 font-mono tabular-nums">
                          <input
                            type="number"
                            aria-label={`Paid days for ${line.employeeName}`}
                            min={0}
                            max={line.workingDays}
                            step={0.5}
                            value={line.paidDays}
                            onChange={(e) =>
                              handleAdjustLineDays(
                                line.employeeId,
                                'paidDays',
                                Number(e.target.value)
                              )
                            }
                            className="h-7 w-14 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 text-right font-mono text-xs tabular-nums"
                          />
                          <span className="text-slate-400">/</span>
                          <input
                            type="number"
                            aria-label={`Working days for ${line.employeeName}`}
                            min={1}
                            max={31}
                            value={line.workingDays}
                            onChange={(e) =>
                              handleAdjustLineDays(
                                line.employeeId,
                                'workingDays',
                                Number(e.target.value)
                              )
                            }
                            className="h-7 w-12 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 text-right font-mono text-xs tabular-nums"
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <p className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
                          {line.paidLeaveDays ?? 0}d P · {line.unpaidLeaveDays}d U
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 max-w-[160px] ml-auto truncate">
                          {line.leaveSummaryLabel || 'No approved leaves'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {formatCurrencyAmount(
                            line.basicPay + line.overtimePay,
                            reviewingRun.currency
                          )}
                        </p>
                        {line.overtimePay > 0 || line.overtimeHours > 0 ? (
                          <p className="text-[10px] text-emerald-700 dark:text-emerald-400">
                            OT +{formatCurrencyAmount(line.overtimePay, reviewingRun.currency)} (
                            {line.overtimeHours}h)
                          </p>
                        ) : line.monthlyBasicSalary !== undefined ? (
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            Monthly {formatCurrencyAmount(line.monthlyBasicSalary, reviewingRun.currency)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min={0}
                          value={line.bonusPay}
                          onChange={(e) =>
                            handleAdjustLineField(
                              line.employeeId,
                              'bonusPay',
                              Number(e.target.value)
                            )
                          }
                          className="h-7 w-20 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-right font-mono text-xs tabular-nums"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {(() => {
                          const matchedClaims = getMatchingPayrollExpenseClaims({
                            employeeId: line.employeeId,
                            employeeCode: line.employeeCode,
                            monthKey: reviewingRun.monthKey,
                            currency: reviewingRun.currency,
                            expenseClaims,
                            includeAlreadyPayrollSettled: false,
                          });
                          const pendingClaims = getPendingMonthClaimsForEmployee(
                            line.employeeId,
                            line.employeeCode,
                            reviewingRun.monthKey,
                            reviewingRun.currency
                          );
                          const pendingTotal = pendingClaims.reduce(
                            (sum, c) => sum + Math.max(0, Math.round(c.amount || 0)),
                            0
                          );
                          return (
                            <div className="inline-flex flex-col items-end gap-1">
                              <input
                                type="number"
                                min={0}
                                aria-label={`Reimbursement for ${line.employeeName}`}
                                value={line.reimbursementPay ?? 0}
                                onChange={(e) =>
                                  handleAdjustLineField(
                                    line.employeeId,
                                    'reimbursementPay',
                                    Number(e.target.value)
                                  )
                                }
                                className="h-7 w-20 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-right font-mono text-xs tabular-nums text-blue-700 dark:text-blue-400"
                              />
                              {matchedClaims.length > 0 && (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {matchedClaims.length} claim(s) synced
                                </span>
                              )}
                              {pendingClaims.length > 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleQuickApprovePendingClaims(
                                      pendingClaims,
                                      line.employeeId
                                    )
                                  }
                                  className="text-[10px] font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer disabled:opacity-50"
                                >
                                  + Approve {formatCurrencyAmount(pendingTotal, reviewingRun.currency)} pending
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min={0}
                          aria-label={`Advance cut for ${line.employeeName}`}
                          value={line.advanceDeduction ?? line.otherDeductions ?? 0}
                          onChange={(e) =>
                            handleAdjustLineField(
                              line.employeeId,
                              'advanceDeduction',
                              Number(e.target.value)
                            )
                          }
                          className="h-7 w-20 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-right font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatCurrencyAmount(line.netPay, reviewingRun.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Review Sign-off Notes</label>
              <input
                type="text"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Finance check notes before final lock..."
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setReviewingRun(null)}>
                Close
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void handleSaveDraftReview('in_review')}
              >
                Save Review Adjustments
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => setFinalizeConfirmOpen(true)}
              >
                Finalize & Publish Payslips
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Payslip Detail Preview Modal */}
      {previewPayslip && (() => {
        const previewLeaveSummary = getPayslipLeaveSummary(previewPayslip);
        const previewUnpaidLeaves = Math.max(
          previewPayslip.unpaidLeaveDays || 0,
          previewLeaveSummary.unpaidLeaveDays
        );
        const previewTotalLeaves =
          Math.round((previewLeaveSummary.paidLeaveDays + previewUnpaidLeaves) * 2) / 2;
        const previewSummary = getPayslipSummary(previewPayslip);
        const previewReimbursement = previewSummary.reimbursementPay;
        const previewAdvanceCut = previewSummary.advanceDeduction;
        const previewGross = previewSummary.grossPay;
        const previewMatchingClaims = previewSummary.matchingClaims;
        const previewPendingClaims = getPendingMonthClaimsForEmployee(
          previewPayslip.employeeId,
          previewPayslip.employeeCode,
          previewPayslip.monthKey,
          previewPayslip.currency
        );
        const previewPendingTotal = previewPendingClaims.reduce(
          (sum, c) => sum + Math.max(0, Math.round(c.amount || 0)),
          0
        );
        const previewMatchingAdvances = salaryAdvances.filter(
          (adv) =>
            (adv.employeeId === previewPayslip.employeeId ||
              (Boolean(previewPayslip.employeeCode) &&
                adv.employeeCode === previewPayslip.employeeCode)) &&
            adv.repaymentMonthKey === previewPayslip.monthKey &&
            (adv.status === 'deducted' || adv.status === 'approved')
        );

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
              <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 shrink-0">
                    <img
                      src={BRAND_LOGOS.stackedMark}
                      alt="BIMACE logo"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      Payslip · {previewPayslip.payPeriodLabel}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {previewPayslip.employeeName} ({previewPayslip.employeeCode}) ·{' '}
                      {previewPayslip.departmentName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewPayslip(null)}
                  className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 p-3.5 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Attendance &amp; Leave Summary
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Total Leaves: {previewTotalLeaves}d
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                    <p className="text-[10px] text-slate-500">Month Days</p>
                    <p className="font-mono font-semibold tabular-nums">
                      {previewPayslip.workingDays}d
                    </p>
                  </div>
                  <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                    <p className="text-[10px] text-slate-500">Paid Days</p>
                    <p className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {previewPayslip.paidDays}d
                    </p>
                  </div>
                  <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                    <p className="text-[10px] text-slate-500">Paid Leaves</p>
                    <p className="font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                      {previewLeaveSummary.paidLeaveDays}d
                    </p>
                  </div>
                  <div className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5">
                    <p className="text-[10px] text-slate-500">Unpaid / LOP</p>
                    <p className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                      {previewUnpaidLeaves}d
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Leave Breakdown: {previewLeaveSummary.summaryLabel}
                </p>
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Earnings &amp; Adjustments
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Worked {previewPayslip.paidDays} / {previewPayslip.workingDays} days
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    Basic Pay ({previewPayslip.paidDays}/{previewPayslip.workingDays} days)
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyAmount(previewPayslip.basicPay, previewPayslip.currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Overtime ({previewPayslip.overtimeHours}h)</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyAmount(previewPayslip.overtimePay, previewPayslip.currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Bonus</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyAmount(previewPayslip.bonusPay, previewPayslip.currency)}
                  </span>
                </div>
                <div className="flex justify-between text-blue-700 dark:text-blue-400">
                  <span>Expense Reimbursement</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyAmount(previewReimbursement, previewPayslip.currency)}
                  </span>
                </div>
                {previewReimbursement > 0 && previewMatchingClaims.length > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Reimbursement Ref:{' '}
                    {previewMatchingClaims
                      .map(
                        (c) =>
                          `${c.expenseDate}: ${formatCurrencyAmount(c.amount, c.currency)} (${
                            c.category
                          } · ${c.title})`
                      )
                      .join(' · ')}
                  </p>
                )}
                {previewPendingClaims.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                    <span>
                      {previewPendingClaims.length} pending expense claim(s) totaling{' '}
                      {formatCurrencyAmount(previewPendingTotal, previewPayslip.currency)} awaiting approval
                    </span>
                    {canManagePayroll && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickApprovePendingClaims(previewPendingClaims)}
                        className="font-semibold underline hover:text-amber-950 dark:hover:text-amber-200 cursor-pointer disabled:opacity-50"
                      >
                        Approve &amp; Add to Payslip
                      </button>
                    )}
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-100 dark:border-slate-800 pt-2 font-semibold">
                  <span>Total Gross Earnings</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrencyAmount(previewGross, previewPayslip.currency)}
                  </span>
                </div>
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>Less: Advance Salary Taken</span>
                  <span className="font-mono tabular-nums">
                    {previewAdvanceCut > 0
                      ? `-${formatCurrencyAmount(previewAdvanceCut, previewPayslip.currency)}`
                      : formatCurrencyAmount(0, previewPayslip.currency)}
                  </span>
                </div>
                {previewAdvanceCut > 0 && previewMatchingAdvances.length > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Advance Ref:{' '}
                    {previewMatchingAdvances
                      .map(
                        (a) =>
                          `${a.advanceDate}: ${formatCurrencyAmount(a.amount, a.currency)} (${
                            a.reason
                          })`
                      )
                      .join(' · ')}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between rounded-lg bg-navy-900 text-white px-4 py-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wide text-blue-200">
                    Net Pay Disbursement
                  </p>
                  <p className="text-[11px] text-blue-100">
                    {previewPayslip.bankName} · {previewPayslip.maskedAccountNumber}
                  </p>
                </div>
                <p className="font-mono text-lg font-bold tabular-nums">
                  {formatCurrencyAmount(
                    getCleanPayslipTotal(previewPayslip),
                    previewPayslip.currency
                  )}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  {canDeletePayroll && (
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => setDeletePayslipTarget(previewPayslip)}
                    >
                      Delete Payslip
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setPreviewPayslip(null)}>
                    Close
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                    onClick={() =>
                      downloadPayslipPdf(
                        previewPayslip,
                        company?.name,
                        previewLeaveSummary,
                        salaryAdvances,
                        expenseClaims
                      )
                    }
                  >
                    Download PDF
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Salary Structure Modal */}
      {structureModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold">
                {editingStructure ? 'Edit Salary Structure' : 'New Salary Structure'}
              </h3>
              <button
                type="button"
                onClick={() => setStructureModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSaveStructure}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Template Name</label>
                  <input
                    type="text"
                    {...structureForm.register('name')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Code</label>
                  <input
                    type="text"
                    {...structureForm.register('code')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Basic Salary %</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    {...structureForm.register('basicPct', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                  />
                  {structureForm.formState.errors.basicPct && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {structureForm.formState.errors.basicPct.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">OT Rate Multiplier (x)</label>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    step={0.25}
                    {...structureForm.register('otMultiplier', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                  />
                  {structureForm.formState.errors.otMultiplier && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {structureForm.formState.errors.otMultiplier.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...structureForm.register('overtimeEligible')}
                    className="h-4 w-4"
                  />
                  <span>Overtime Eligible</span>
                </label>
                <select
                  {...structureForm.register('status')}
                  className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Description</label>
                <textarea
                  rows={2}
                  {...structureForm.register('description')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setStructureModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Structure'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record / Request Salary Advance Modal */}
      {advanceModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {canManagePayroll ? 'Record Salary Advance' : 'Request Salary Advance'}
              </h3>
              <button
                type="button"
                onClick={() => setAdvanceModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleCreateAdvance}>
              {canManagePayroll ? (
                <div>
                  <label className="block text-xs font-medium mb-1">Employee</label>
                  <select
                    {...advanceForm.register('employeeId')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs">
                  <p className="text-[11px] text-slate-500">Requesting For</p>
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {selfEmployee
                      ? `${selfEmployee.fullName} (${selfEmployee.employeeCode})`
                      : userProfile?.displayName}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Advance Amount ({company?.payrollCurrency ?? 'INR'})
                  </label>
                  <input
                    type="number"
                    min={1}
                    {...advanceForm.register('amount', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums"
                  />
                  {advanceForm.formState.errors.amount && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {advanceForm.formState.errors.amount.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Advance Date</label>
                  <input
                    type="date"
                    {...advanceForm.register('advanceDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {advanceForm.formState.errors.advanceDate && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {advanceForm.formState.errors.advanceDate.message}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  Deduct in Payroll Month (YYYY-MM)
                </label>
                <input
                  type="month"
                  {...advanceForm.register('repaymentMonthKey')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                />
                {advanceForm.formState.errors.repaymentMonthKey && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {advanceForm.formState.errors.repaymentMonthKey.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Reason / Note</label>
                <textarea
                  rows={2}
                  {...advanceForm.register('reason')}
                  placeholder="e.g. Medical emergency advance or mid-month cash advance."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
                {advanceForm.formState.errors.reason && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {advanceForm.formState.errors.reason.message}
                  </p>
                )}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Approved advances are automatically subtracted from Net Pay when running payroll for
                the selected deduction month and itemized on the payslip.
              </p>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setAdvanceModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : canManagePayroll ? 'Save Advance' : 'Submit Request'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Finalize Payroll */}
      <ConfirmDialog
        open={finalizeConfirmOpen}
        title="Finalize Monthly Payroll & Issue Payslips?"
        description={
          reviewingRun
            ? `Lock ${reviewingRun.payPeriodLabel} payroll for ${draftLines.length} employees (${formatCurrencyAmount(
                reviewTotals.net,
                reviewingRun.currency
              )} net disbursement) and publish immutable payslips?`
            : ''
        }
        confirmLabel="Finalize & Publish"
        variant="primary"
        onConfirm={() => void handleConfirmFinalize()}
        onCancel={() => setFinalizeConfirmOpen(false)}
      />

      {/* Confirm Delete Payroll Run */}
      <ConfirmDialog
        open={Boolean(deleteRunTarget)}
        title={
          deleteRunTarget?.status === 'finalized'
            ? 'Delete Published Payroll & Payslips?'
            : 'Delete Draft Payroll Run?'
        }
        description={
          deleteRunTarget
            ? deleteRunTarget.status === 'finalized'
              ? `Permanently delete the ${deleteRunTarget.payPeriodLabel} payroll run and all published payslips for this run? Employees will no longer be able to view or download them.`
              : `Permanently delete the ${deleteRunTarget.payPeriodLabel} draft payroll run?`
            : ''
        }
        confirmLabel="Delete Payroll"
        variant="danger"
        onConfirm={() => void handleConfirmDeleteRun()}
        onCancel={() => setDeleteRunTarget(null)}
      />

      {/* Confirm Delete Individual Payslip */}
      <ConfirmDialog
        open={Boolean(deletePayslipTarget)}
        title="Delete Published Payslip?"
        description={
          deletePayslipTarget
            ? `Permanently delete ${deletePayslipTarget.employeeName} (${deletePayslipTarget.employeeCode})'s published payslip for ${deletePayslipTarget.payPeriodLabel}?`
            : ''
        }
        confirmLabel="Delete Payslip"
        variant="danger"
        onConfirm={() => void handleConfirmDeletePayslip()}
        onCancel={() => setDeletePayslipTarget(null)}
      />

      {/* Confirm Delete Salary Advance */}
      <ConfirmDialog
        open={Boolean(deleteAdvanceTarget)}
        title="Delete Salary Advance Record?"
        description={
          deleteAdvanceTarget
            ? `Permanently delete ${deleteAdvanceTarget.employeeName}'s ${formatCurrencyAmount(
                deleteAdvanceTarget.amount,
                deleteAdvanceTarget.currency
              )} advance record for ${formatMonthLabel(deleteAdvanceTarget.repaymentMonthKey)}?`
            : ''
        }
        confirmLabel="Delete Advance"
        variant="danger"
        onConfirm={() => void handleConfirmDeleteAdvance()}
        onCancel={() => setDeleteAdvanceTarget(null)}
      />
    </div>
  );
}
