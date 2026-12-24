import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  BadgeCheck,
  Ban,
  Check,
  Clock,
  FileSpreadsheet,
  Plus,
  Receipt,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ExpenseClaimFormValues, expenseClaimFormSchema } from '../../lib/validation';
import {
  ExpenseCategory,
  ExpenseStatus,
  FirestoreExpenseClaim,
  cancelExpenseClaim,
  reviewExpenseAsHR,
  reviewExpenseAsManager,
  submitExpenseClaim,
} from '../../services/growthDocsFirestore';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import { formatCurrencyAmount } from '../../services/payrollFirestore';
import { getTodayIsoDate, resolveSelfEmployeeIdentity } from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportExpenseClaimsToExcel } from '../../utils/excelGrowthDocs';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface ExpensesViewProps {
  claims: FirestoreExpenseClaim[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  loading: boolean;
  effectiveRole: UserRole;
}

const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  pending_manager: 'Pending Manager',
  pending_hr: 'Pending HR Finance',
  approved: 'Approved',
  reimbursed: 'Reimbursed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const EXPENSE_STATUS_CLASS: Record<ExpenseStatus, string> = {
  pending_manager: 'font-medium text-amber-700 dark:text-amber-400',
  pending_hr: 'font-medium text-blue-700 dark:text-blue-400',
  approved: 'font-medium text-indigo-700 dark:text-indigo-400',
  reimbursed: 'font-medium text-emerald-700 dark:text-emerald-400',
  rejected: 'font-medium text-red-600 dark:text-red-400',
  cancelled: 'font-medium text-slate-500 dark:text-slate-400',
};

const CATEGORIES: ExpenseCategory[] = [
  'Travel',
  'Meals',
  'Software',
  'Equipment',
  'Accommodation',
  'Client',
  'Other',
];

export function ExpensesView({
  claims,
  employees,
  departments,
  loading,
  effectiveRole,
}: ExpensesViewProps) {
  const { userProfile, company } = useAuth();
  const { showToast } = useToast();

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const currency = company?.payrollCurrency ?? 'INR';
  const isRealHR =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canReviewHR =
    isRealHR &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canReviewManager = canReviewHR;

  const selfIdentity = useMemo(
    () =>
      userProfile ? resolveSelfEmployeeIdentity(userProfile, employees, departments) : null,
    [userProfile, employees, departments]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [busy, setBusy] = useState(false);

  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [approveOnSubmit, setApproveOnSubmit] = useState(true);
  const [rejectTarget, setRejectTarget] = useState<FirestoreExpenseClaim | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<FirestoreExpenseClaim | null>(null);
  const [reimburseTarget, setReimburseTarget] = useState<FirestoreExpenseClaim | null>(null);
  const [payoutRefInput, setPayoutRefInput] = useState('');

  const filteredClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter((c) => {
      if (effectiveRole === UserRole.EMPLOYEE && userProfile) {
        if (c.employeeUid !== userProfile.uid && c.employeeId !== selfIdentity?.id) {
          return false;
        }
      }
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && c.category !== categoryFilter) return false;
      if (q) {
        return (
          c.title.toLowerCase().includes(q) ||
          c.merchant.toLowerCase().includes(q) ||
          c.employeeName.toLowerCase().includes(q) ||
          c.departmentName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [claims, effectiveRole, userProfile, selfIdentity, statusFilter, categoryFilter, search]);

  const metrics = useMemo(() => {
    const totalClaimed = filteredClaims
      .filter((c) => c.status !== 'cancelled' && c.status !== 'rejected')
      .reduce((s, c) => s + c.amount, 0);
    const reimbursedTotal = filteredClaims
      .filter((c) => c.status === 'reimbursed')
      .reduce((s, c) => s + c.amount, 0);
    const pendingCount = filteredClaims.filter(
      (c) => c.status === 'pending_manager' || c.status === 'pending_hr' || c.status === 'approved'
    ).length;
    const avgAmount =
      filteredClaims.length > 0 ? Math.round(totalClaimed / filteredClaims.length) : 0;

    return { totalClaimed, reimbursedTotal, pendingCount, avgAmount };
  }, [filteredClaims]);

  const claimForm = useForm<ExpenseClaimFormValues>({
    resolver: zodResolver(expenseClaimFormSchema),
    defaultValues: {
      employeeId: selfIdentity?.id || '',
      expenseDate: getTodayIsoDate(),
      category: 'Travel',
      title: '',
      currency,
      amount: 0,
      merchant: '',
      receiptName: '',
      receiptUrl: '',
      notes: '',
    },
  });

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.employmentStatus === 'active'),
    [employees]
  );

  const openSubmitModal = () => {
    setApproveOnSubmit(canReviewHR);
    claimForm.reset({
      employeeId: selfIdentity?.id || activeEmployees[0]?.id || '',
      expenseDate: getTodayIsoDate(),
      category: 'Travel',
      title: '',
      currency,
      amount: 0,
      merchant: '',
      receiptName: '',
      receiptUrl: '',
      notes: '',
    });
    setSubmitModalOpen(true);
  };

  const handleReceiptPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    claimForm.setValue('receiptName', file.name.slice(0, 160), { shouldValidate: true });
  };

  const handleSubmitClaim = claimForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    const emp = activeEmployees.find((e) => e.id === values.employeeId);
    const target = emp
      ? {
          id: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          employeeUid: emp.linkedUid || userProfile.uid,
          managerUid: emp.managerUid ?? '',
          departmentId: emp.departmentId,
          departmentName: emp.departmentName,
        }
      : selfIdentity;

    if (!target) return;

    setBusy(true);
    try {
      const createdId = await submitExpenseClaim({
        companyId,
        values,
        target,
        actor: userProfile,
      });
      if (canReviewHR && approveOnSubmit) {
        await reviewExpenseAsHR({
          companyId,
          claim: {
            id: createdId,
            companyId,
            companyOwnerUid: userProfile.companyOwnerUid,
            hrAdminUids: [userProfile.companyOwnerUid],
            employeeId: target.id,
            employeeCode: target.employeeCode,
            employeeName: target.fullName,
            employeeUid: target.employeeUid,
            managerUid: target.managerUid,
            departmentId: target.departmentId,
            departmentName: target.departmentName,
            expenseDate: values.expenseDate,
            category: values.category,
            title: values.title.slice(0, 120),
            currency: values.currency,
            amount: Number(values.amount),
            merchant: values.merchant.slice(0, 100),
            status: 'pending_manager',
          },
          decision: 'approved',
          rejectionReason: '',
          actor: userProfile,
        });
      }
      showToast({
        variant: 'success',
        title:
          canReviewHR && approveOnSubmit
            ? 'Reimbursement approved for payroll'
            : 'Expense claim submitted',
        description:
          canReviewHR && approveOnSubmit
            ? `${target.fullName} · ${formatCurrencyAmount(
                values.amount,
                values.currency
              )} will be added to their monthly payslip.`
            : `${values.title} (${formatCurrencyAmount(
                values.amount,
                values.currency
              )}) queued for manager approval.`,
      });
      setSubmitModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to submit claim.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleManagerApprove = async (claim: FirestoreExpenseClaim) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      await reviewExpenseAsManager({
        companyId,
        claim,
        decision: 'pending_hr',
        rejectionReason: '',
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: 'Manager endorsement recorded',
        description: `${claim.title} forwarded to HR Finance for reimbursement.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Action blocked',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleHRApprove = async (
    claim: FirestoreExpenseClaim,
    decision: 'approved' | 'reimbursed',
    payoutRef = ''
  ) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      await reviewExpenseAsHR({
        companyId,
        claim,
        decision,
        rejectionReason: '',
        reimbursedRef: payoutRef,
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: decision === 'reimbursed' ? 'Reimbursement disbursed' : 'Expense approved by HR',
        description: `${claim.employeeName} · ${formatCurrencyAmount(claim.amount, claim.currency)}`,
      });
      setReimburseTarget(null);
      setPayoutRefInput('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'HR Finance action blocked',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !rejectTarget) return;
    if (rejectReason.trim().length < 4) {
      showToast({
        variant: 'error',
        title: 'Rejection reason required',
        description: 'Enter at least 4 characters explaining the decline.',
      });
      return;
    }

    setBusy(true);
    try {
      if (rejectTarget.status === 'pending_manager' && !canReviewHR) {
        await reviewExpenseAsManager({
          companyId,
          claim: rejectTarget,
          decision: 'rejected',
          rejectionReason: rejectReason,
          actor: userProfile,
        });
      } else {
        await reviewExpenseAsHR({
          companyId,
          claim: rejectTarget,
          decision: 'rejected',
          rejectionReason: rejectReason,
          actor: userProfile,
        });
      }
      showToast({
        variant: 'warning',
        title: 'Expense claim declined',
        description: `${rejectTarget.title} marked as rejected.`,
      });
      setRejectTarget(null);
      setRejectReason('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to decline claim',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!userProfile || !cancelTarget) return;
    setBusy(true);
    try {
      await cancelExpenseClaim(companyId, cancelTarget, userProfile);
      showToast({
        variant: 'info',
        title: 'Expense claim cancelled',
        description: `${cancelTarget.title} withdrawn.`,
      });
      setCancelTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Cancellation failed',
        description: err instanceof Error ? err.message : 'Unable to cancel claim.',
      });
    } finally {
      setBusy(false);
    }
  };

  const columns: TableColumn<FirestoreExpenseClaim>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (c) => c.expenseDate,
      render: (c) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {c.expenseDate}
        </span>
      ),
    },
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (c) => c.employeeName,
      render: (c) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{c.employeeName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {c.employeeCode} · {c.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'claim',
      header: 'Claim Details',
      sortable: true,
      sortValue: (c) => c.title,
      render: (c) => (
        <div className="max-w-xs">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{c.title}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {c.category} · {c.merchant}
            {c.receiptName ? ` · Receipt: ${c.receiptName}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      sortable: true,
      sortValue: (c) => c.amount,
      render: (c) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {formatCurrencyAmount(c.amount, c.currency)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Pipeline Stage',
      render: (c) => (
        <div>
          <span className={EXPENSE_STATUS_CLASS[c.status]}>
            {EXPENSE_STATUS_LABEL[c.status]}
          </span>
          {c.status === 'approved' && (
            <p className="text-[10px] text-indigo-600 dark:text-indigo-400">
              Included in monthly payroll
            </p>
          )}
          {c.reimbursedRef && (
            <p className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              Ref: {c.reimbursedRef}
            </p>
          )}
          {c.rejectionReason && (
            <p className="text-[11px] text-red-600 dark:text-red-400 max-w-[180px] truncate">
              {c.rejectionReason}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (c) => {
        const isOwner = userProfile && c.employeeUid === userProfile.uid;
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            {c.status === 'pending_manager' && canReviewManager && !canReviewHR && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManagerApprove(c)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Endorse</span>
              </button>
            )}
            {(c.status === 'pending_hr' || (c.status === 'pending_manager' && canReviewHR)) &&
              canReviewHR && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleHRApprove(c, 'approved')}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setReimburseTarget(c);
                      setPayoutRefInput(`UTR-${Date.now().toString().slice(-6)}`);
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <BadgeCheck className="h-3.5 w-3.5" />
                    <span>Reimburse</span>
                  </button>
                </>
              )}
            {c.status === 'approved' && canReviewHR && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setReimburseTarget(c);
                  setPayoutRefInput(`UTR-${Date.now().toString().slice(-6)}`);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
              >
                <BadgeCheck className="h-3.5 w-3.5" />
                <span>Mark Paid</span>
              </button>
            )}
            {(c.status === 'pending_manager' || c.status === 'pending_hr') &&
              (canReviewManager || canReviewHR) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setRejectTarget(c);
                    setRejectReason('');
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Decline</span>
                </button>
              )}
            {(c.status === 'pending_manager' || c.status === 'pending_hr') && isOwner && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setCancelTarget(c)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Ban className="h-3 w-3" />
                <span>Withdraw</span>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Active Claims"
          value={formatCurrencyAmount(metrics.totalClaimed, currency)}
          secondaryLabel={`${filteredClaims.length} recorded expense entries`}
          icon={<Receipt className="h-4 w-4" />}
        />
        <StatCard
          label="Reimbursed Payouts"
          value={formatCurrencyAmount(metrics.reimbursedTotal, currency)}
          secondaryLabel="Settled via HR Finance"
          icon={<BadgeCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Pending Approvals"
          value={metrics.pendingCount}
          secondaryLabel="Awaiting manager or finance review"
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Average Claim Value"
          value={formatCurrencyAmount(metrics.avgAmount, currency)}
          secondaryLabel="Across active expense categories"
          icon={<Wallet className="h-4 w-4" />}
        />
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Expense Claims & Reimbursements
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Two-stage Manager endorsement and HR Finance settlement workflow with receipt logs
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, merchant, employee..."
                className="h-9 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Categories</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="pending_manager">Pending Manager</option>
              <option value="pending_hr">Pending HR Finance</option>
              <option value="approved">Approved</option>
              <option value="reimbursed">Reimbursed</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
              onClick={() => {
                exportExpenseClaimsToExcel(filteredClaims);
                showToast({
                  variant: 'success',
                  title: 'Expense ledger exported',
                  description: `Downloaded ${filteredClaims.length} claims to Excel.`,
                });
              }}
            >
              Export Excel
            </Button>

            {canReviewHR && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={openSubmitModal}
              >
                Submit Claim
              </Button>
            )}
          </div>
        </div>

        <DataTable
          columns={columns}
          data={filteredClaims}
          rowKey={(c) => c.id}
          loading={loading}
          emptyTitle="No expense claims found"
          emptyDescription="Submit travel, software, meal, or equipment reimbursement claims with receipt references."
          emptyActionLabel="Submit Expense Claim"
          onEmptyAction={openSubmitModal}
        />
      </section>

      {/* Submit Claim Modal */}
      {submitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Submit Expense Claim
              </h3>
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSubmitClaim}>
              {canReviewHR && activeEmployees.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Claimant Employee
                  </label>
                  <select
                    {...claimForm.register('employeeId')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expense Date
                  </label>
                  <input
                    type="date"
                    {...claimForm.register('expenseDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    {...claimForm.register('category')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Expense Title
                </label>
                <input
                  type="text"
                  {...claimForm.register('title')}
                  placeholder="e.g. Client Site Flight & Airport Transfer"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                />
                {claimForm.formState.errors.title && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {claimForm.formState.errors.title.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Currency
                  </label>
                  <select
                    {...claimForm.register('currency')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    {...claimForm.register('amount', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Merchant
                  </label>
                  <input
                    type="text"
                    {...claimForm.register('merchant')}
                    placeholder="e.g. IndiGo / AWS"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Attach Receipt File
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={handleReceiptPick}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2 file:rounded-md file:border file:border-slate-200 dark:file:border-slate-700 file:bg-slate-50 dark:file:bg-slate-800 file:px-2.5 file:py-1 file:text-xs file:font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Receipt File Reference
                  </label>
                  <input
                    type="text"
                    {...claimForm.register('receiptName')}
                    placeholder="invoice_march.pdf"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Justification
                </label>
                <textarea
                  rows={2}
                  {...claimForm.register('notes')}
                  placeholder="Project code, client meeting purpose, or cost center..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {canReviewHR && (
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={approveOnSubmit}
                    onChange={(e) => setApproveOnSubmit(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Approve immediately for monthly payroll (add to payslip)</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setSubmitModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Submitting...' : 'Submit Claim'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reimburse Settlement Modal */}
      {reimburseTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              HR Finance Settlement
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {reimburseTarget.employeeName} · {reimburseTarget.title} (
              {formatCurrencyAmount(reimburseTarget.amount, reimburseTarget.currency)})
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Bank Payout Reference / UTR
              </label>
              <input
                type="text"
                value={payoutRefInput}
                onChange={(e) => setPayoutRefInput(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Choose <strong>Approve (Pay in Payroll)</strong> to settle inside this month&apos;s
              payslip, or <strong>Mark Paid Direct</strong> to record direct disbursement (also
              reflected in this month&apos;s payslip).
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setReimburseTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void handleHRApprove(reimburseTarget, 'reimbursed', payoutRefInput)}
              >
                {busy ? 'Processing...' : 'Mark Paid Direct'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void handleHRApprove(reimburseTarget, 'approved')}
              >
                Approve (Pay in Payroll)
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Decline Expense Claim
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {rejectTarget.employeeName} · {rejectTarget.title}
            </p>
            <form className="mt-4 space-y-4" onSubmit={(e) => void handleConfirmReject(e)}>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain missing receipt, policy limit, or duplicate claim..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setRejectTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="danger" size="sm" disabled={busy}>
                  {busy ? 'Declining...' : 'Confirm Decline'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Withdraw Expense Claim?"
        description={
          cancelTarget
            ? `Withdraw ${cancelTarget.title} (${formatCurrencyAmount(
                cancelTarget.amount,
                cancelTarget.currency
              )}) from approval queue?`
            : ''
        }
        confirmLabel="Withdraw Claim"
        variant="danger"
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
