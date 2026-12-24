import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Briefcase,
  Check,
  Clock,
  Download,
  FileEdit,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { TimesheetFormValues, timesheetFormSchema } from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  createTimesheetEntry,
  FirestoreTimesheetEntry,
  getIsoWeekKey,
  getTodayIsoDate,
  requestTimesheetCorrection,
  resolveSelfEmployeeIdentity,
  reviewTimesheetEntry,
  TargetAttendanceEmployee,
  TimesheetStatus,
  updateTimesheetDraftOrSubmit,
} from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportTimesheetsToExcel } from '../../utils/excelTimeAttendance';
import { Button } from '../ui/Button';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface TimesheetsViewProps {
  entries: FirestoreTimesheetEntry[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  loading: boolean;
  effectiveRole: UserRole;
}

const STATUS_LABELS: Record<TimesheetStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
  correction_requested: 'Correction Requested',
};

const STATUS_COLORS: Record<TimesheetStatus, string> = {
  draft: 'font-medium text-slate-600 dark:text-slate-400',
  submitted: 'font-medium text-blue-700 dark:text-blue-400',
  approved: 'font-medium text-emerald-700 dark:text-emerald-400',
  rejected: 'font-medium text-red-600 dark:text-red-400',
  correction_requested: 'font-medium text-amber-700 dark:text-amber-400',
};

export function TimesheetsView({
  entries,
  employees,
  departments,
  loading,
  effectiveRole,
}: TimesheetsViewProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [periodMode, setPeriodMode] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [selectedDate, setSelectedDate] = useState(getTodayIsoDate());
  const [statusFilter, setStatusFilter] = useState<'all' | TimesheetStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedTargetEmpId, setSelectedTargetEmpId] = useState<string>('self');
  const [busy, setBusy] = useState(false);

  // Create / Edit Modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<FirestoreTimesheetEntry | null>(null);

  // Correction Modal
  const [correctionTarget, setCorrectionTarget] = useState<FirestoreTimesheetEntry | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');

  // Manager / HR Review Modal
  const [reviewTarget, setReviewTarget] = useState<{
    entry: FirestoreTimesheetEntry;
    decision: 'approved' | 'rejected' | 'draft';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canAuditAll =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canApproveTimesheets = canAuditAll;

  const selfIdentity = useMemo(
    () =>
      userProfile
        ? resolveSelfEmployeeIdentity(userProfile, employees, departments)
        : null,
    [userProfile, employees, departments]
  );

  const activeTargetEmployee: TargetAttendanceEmployee | null = useMemo(() => {
    if (!userProfile) return null;
    if (canAuditAll && selectedTargetEmpId !== 'self') {
      const found = employees.find((e) => e.id === selectedTargetEmpId);
      if (found) {
        return {
          id: found.id,
          employeeCode: found.employeeCode,
          fullName: found.fullName,
          employeeUid: found.linkedUid || userProfile.uid,
          managerUid: found.managerUid ?? '',
          departmentId: found.departmentId,
          departmentName: found.departmentName,
        };
      }
    }
    return selfIdentity;
  }, [canAuditAll, selectedTargetEmpId, employees, selfIdentity, userProfile]);

  const managerScopeDept = useMemo(() => {
    const managedDept = departments.find((d) => userProfile && d.managerUid === userProfile.uid);
    return managedDept?.name || userProfile?.department || departments[0]?.name || '';
  }, [departments, userProfile]);

  const scopedEntries = useMemo(() => {
    if (effectiveRole === UserRole.MANAGER && isHRAdminReal) {
      return managerScopeDept
        ? entries.filter(
            (t) => t.departmentName === managerScopeDept || t.employeeUid === userProfile?.uid
          )
        : entries;
    }
    if (effectiveRole === UserRole.EMPLOYEE && isHRAdminReal && selfIdentity) {
      return entries.filter((t) => t.employeeId === selfIdentity.id);
    }
    return entries;
  }, [entries, effectiveRole, isHRAdminReal, managerScopeDept, userProfile?.uid, selfIdentity]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const targetWeek = getIsoWeekKey(selectedDate);
    const targetMonth = selectedDate.slice(0, 7);

    return scopedEntries.filter((t) => {
      if (periodMode === 'daily' && t.workDate !== selectedDate) return false;
      if (periodMode === 'weekly' && t.weekKey !== targetWeek) return false;
      if (periodMode === 'monthly' && t.monthKey !== targetMonth) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.employeeName.toLowerCase().includes(q) ||
        t.employeeCode.toLowerCase().includes(q) ||
        t.projectName.toLowerCase().includes(q) ||
        t.taskTitle.toLowerCase().includes(q)
      );
    });
  }, [scopedEntries, periodMode, selectedDate, statusFilter, search]);

  const kpiStats = useMemo(() => {
    const totalHours = filteredEntries.reduce((sum, t) => sum + t.hoursWorked, 0);
    const billableHours = filteredEntries
      .filter((t) => t.billable)
      .reduce((sum, t) => sum + t.hoursWorked, 0);
    const approvedHours = filteredEntries
      .filter((t) => t.status === 'approved')
      .reduce((sum, t) => sum + t.hoursWorked, 0);
    const pendingCount = scopedEntries.filter(
      (t) => t.status === 'submitted' || t.status === 'correction_requested'
    ).length;
    return {
      totalHours: Math.round(totalHours * 100) / 100,
      billableHours: Math.round(billableHours * 100) / 100,
      approvedHours: Math.round(approvedHours * 100) / 100,
      pendingCount,
    };
  }, [filteredEntries, scopedEntries]);

  const form = useForm<TimesheetFormValues>({
    resolver: zodResolver(timesheetFormSchema),
    defaultValues: {
      workDate: getTodayIsoDate(),
      projectName: '',
      taskTitle: '',
      hoursWorked: 8,
      billable: true,
      notes: '',
    },
  });

  const openCreateModal = () => {
    setEditingEntry(null);
    form.reset({
      workDate: selectedDate || getTodayIsoDate(),
      projectName: '',
      taskTitle: '',
      hoursWorked: 8,
      billable: true,
      notes: '',
    });
    setEntryModalOpen(true);
  };

  const openEditModal = (entry: FirestoreTimesheetEntry) => {
    setEditingEntry(entry);
    form.reset({
      workDate: entry.workDate,
      projectName: entry.projectName,
      taskTitle: entry.taskTitle,
      hoursWorked: entry.hoursWorked,
      billable: entry.billable,
      notes: entry.notes || '',
    });
    setEntryModalOpen(true);
  };

  const submitWithStatus = (intentStatus: 'draft' | 'submitted') => {
    void form.handleSubmit(async (values) => {
      if (!userProfile || !activeTargetEmployee || !canAuditAll) return;
      setBusy(true);
      try {
        if (editingEntry) {
          await updateTimesheetDraftOrSubmit(companyId, editingEntry, values, intentStatus);
          showToast({
            variant: 'success',
            title:
              intentStatus === 'submitted'
                ? 'Timesheet submitted for approval'
                : 'Timesheet draft updated',
            description: `${values.projectName} · ${values.hoursWorked}h (${values.workDate})`,
          });
        } else {
          await createTimesheetEntry(
            companyId,
            values,
            activeTargetEmployee,
            intentStatus,
            userProfile
          );
          showToast({
            variant: 'success',
            title:
              intentStatus === 'submitted'
                ? 'Timesheet submitted'
                : 'Timesheet saved as draft',
            description: `${activeTargetEmployee.fullName} · ${values.hoursWorked}h on ${values.projectName}`,
          });
        }
        setEntryModalOpen(false);
      } catch (err) {
        showToast({
          variant: 'error',
          title: 'Unable to save timesheet',
          description: err instanceof Error ? err.message : 'Check input values and permissions.',
        });
      } finally {
        setBusy(false);
      }
    })();
  };

  const handleQuickSubmit = async (entry: FirestoreTimesheetEntry) => {
    setBusy(true);
    try {
      await updateTimesheetDraftOrSubmit(
        companyId,
        entry,
        {
          workDate: entry.workDate,
          projectName: entry.projectName,
          taskTitle: entry.taskTitle,
          hoursWorked: entry.hoursWorked,
          billable: entry.billable,
          notes: entry.notes || '',
        },
        'submitted'
      );
      showToast({
        variant: 'success',
        title: 'Timesheet submitted',
        description: `${entry.projectName} (${entry.hoursWorked}h) sent for manager approval.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Unable to submit draft.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestCorrection = async () => {
    if (!correctionTarget || !userProfile) return;
    if (correctionReason.trim().length < 4) {
      showToast({
        variant: 'warning',
        title: 'Correction reason required',
        description: 'Provide at least 4 characters explaining the adjustment.',
      });
      return;
    }
    setBusy(true);
    try {
      await requestTimesheetCorrection(
        companyId,
        correctionTarget,
        correctionReason.trim(),
        userProfile
      );
      showToast({
        variant: 'info',
        title: 'Timesheet correction requested',
        description: `${correctionTarget.projectName} (${correctionTarget.workDate}) flagged for manager return/review.`,
      });
      setCorrectionTarget(null);
      setCorrectionReason('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Request failed',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReview = async () => {
    if (!reviewTarget || !userProfile) return;
    setBusy(true);
    try {
      await reviewTimesheetEntry(
        companyId,
        reviewTarget.entry,
        reviewTarget.decision,
        reviewNote,
        userProfile
      );
      showToast({
        variant: reviewTarget.decision === 'approved' ? 'success' : 'warning',
        title:
          reviewTarget.decision === 'approved'
            ? 'Timesheet approved'
            : reviewTarget.decision === 'rejected'
            ? 'Timesheet rejected'
            : 'Timesheet returned to draft',
        description: `${reviewTarget.entry.employeeName} · ${reviewTarget.entry.hoursWorked}h (${reviewTarget.entry.workDate})`,
      });
      setReviewTarget(null);
      setReviewNote('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Review failed',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setBusy(false);
    }
  };

  const columns: TableColumn<FirestoreTimesheetEntry>[] = [
    {
      key: 'workDate',
      header: 'Date / Week',
      sortable: true,
      sortValue: (t) => t.workDate,
      render: (t) => (
        <div>
          <p className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
            {t.workDate}
          </p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {t.weekKey}
          </p>
        </div>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      sortValue: (t) => t.employeeName,
      render: (t) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{t.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {t.employeeCode} · {t.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'projectName',
      header: 'Project / Deliverable',
      sortable: true,
      sortValue: (t) => t.projectName,
      render: (t) => (
        <div className="max-w-xs">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
            {t.projectName}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {t.taskTitle}
          </p>
        </div>
      ),
    },
    {
      key: 'hoursWorked',
      header: 'Hours',
      align: 'right',
      sortable: true,
      sortValue: (t) => t.hoursWorked,
      render: (t) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {t.hoursWorked.toFixed(2)}h
        </span>
      ),
    },
    {
      key: 'billable',
      header: 'Billing',
      render: (t) => (
        <span
          className={
            t.billable
              ? 'text-xs font-medium text-navy-700 dark:text-blue-400'
              : 'text-xs text-slate-500 dark:text-slate-400'
          }
        >
          {t.billable ? 'Billable' : 'Internal'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <div>
          <span className={`text-xs ${STATUS_COLORS[t.status]}`}>
            {STATUS_LABELS[t.status]}
          </span>
          {t.reviewedByName && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              by {t.reviewedByName}
            </p>
          )}
          {t.status === 'correction_requested' && t.correctionReason && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400 max-w-[160px] truncate">
              {t.correctionReason}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (t) => {
        const isOwnerOrHR = canAuditAll;
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            {isOwnerOrHR && (t.status === 'draft' || t.status === 'rejected') && (
              <>
                <button
                  type="button"
                  onClick={() => openEditModal(t)}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleQuickSubmit(t)}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-navy-50 dark:hover:bg-navy-950/40 cursor-pointer"
                >
                  <Send className="h-3 w-3" />
                  <span>Submit</span>
                </button>
              </>
            )}

            {isOwnerOrHR && (t.status === 'submitted' || t.status === 'approved') && (
              <button
                type="button"
                onClick={() => {
                  setCorrectionReason('');
                  setCorrectionTarget(t);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
              >
                <FileEdit className="h-3 w-3" />
                <span>Correct</span>
              </button>
            )}

            {canApproveTimesheets &&
              (t.status === 'submitted' || t.status === 'correction_requested') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewNote('');
                      setReviewTarget({ entry: t, decision: 'approved' });
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                  >
                    <Check className="h-3 w-3" />
                    <span>Approve</span>
                  </button>
                  {t.status === 'correction_requested' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewNote('');
                        setReviewTarget({ entry: t, decision: 'draft' });
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reopen</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewNote('');
                        setReviewTarget({ entry: t, decision: 'rejected' });
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>Reject</span>
                    </button>
                  )}
                </>
              )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Hours Logged"
          value={`${kpiStats.totalHours.toFixed(1)}h`}
          secondaryLabel={`${filteredEntries.length} entries in selected ${periodMode} view`}
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Billable Project Hours"
          value={`${kpiStats.billableHours.toFixed(1)}h`}
          secondaryLabel={
            kpiStats.totalHours > 0
              ? `${Math.round((kpiStats.billableHours / kpiStats.totalHours) * 100)}% billable utilization`
              : 'No hours logged in period'
          }
          icon={<Briefcase className="h-4 w-4" />}
        />
        <StatCard
          label="Approved Hours"
          value={`${kpiStats.approvedHours.toFixed(1)}h`}
          secondaryLabel="Signed off by Manager / HR"
          icon={<Check className="h-4 w-4" />}
        />
        <StatCard
          label="Pending Approvals"
          value={kpiStats.pendingCount}
          secondaryLabel="Submitted or awaiting correction reopen"
          icon={<FileEdit className="h-4 w-4" />}
        />
      </div>

      {/* Controls Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriodMode(p)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                  periodMode === p
                    ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <input
            type="date"
            aria-label="Filter timesheet period date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono text-slate-900 dark:text-slate-100"
          />

          <select
            aria-label="Filter by timesheet status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TimesheetStatus)}
            className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="correction_requested">Correction Requested</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project or task..."
              aria-label="Search timesheets"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={filteredEntries.length === 0}
            leftIcon={<Download className="h-3.5 w-3.5" />}
            onClick={() => {
              exportTimesheetsToExcel(filteredEntries);
              showToast({
                variant: 'success',
                title: 'Timesheets exported',
                description: `Downloaded ${filteredEntries.length} rows (.xlsx).`,
              });
            }}
          >
            Export Excel
          </Button>

          {canAuditAll && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateModal}
            >
              Log Work Hours
            </Button>
          )}
        </div>
      </div>

      {/* Main Timesheet Table */}
      <DataTable
        columns={columns}
        data={filteredEntries}
        rowKey={(t) => t.id}
        loading={loading}
        emptyTitle="No timesheet entries for this period"
        emptyDescription="Log project hours as a draft or submit directly for Manager and HR review."
        emptyActionLabel="Log Work Hours"
        onEmptyAction={openCreateModal}
      />

      {/* Create / Edit Timesheet Modal */}
      {entryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingEntry ? 'Edit Timesheet Entry' : 'Log Project Timesheet'}
              </h3>
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={(e) => e.preventDefault()}>
              {!editingEntry && canAuditAll && employees.length > 0 && (
                <div>
                  <label className="block text-xs font-medium mb-1">Log Hours For</label>
                  <select
                    value={selectedTargetEmpId}
                    onChange={(e) => setSelectedTargetEmpId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="self">Myself ({userProfile?.displayName})</option>
                    {employees
                      .filter((e) => e.employmentStatus === 'active')
                      .map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Work Date</label>
                  <input
                    type="date"
                    {...form.register('workDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {form.formState.errors.workDate && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {form.formState.errors.workDate.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Hours Worked</label>
                  <input
                    type="number"
                    step="0.25"
                    {...form.register('hoursWorked', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {form.formState.errors.hoursWorked && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {form.formState.errors.hoursWorked.message}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Project / Cost Center</label>
                <input
                  type="text"
                  {...form.register('projectName')}
                  placeholder="e.g. Core Platform v3, Q4 Client Onboarding"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
                {form.formState.errors.projectName && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {form.formState.errors.projectName.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Task / Deliverable Summary</label>
                <input
                  type="text"
                  {...form.register('taskTitle')}
                  placeholder="e.g. Implemented RBAC policy engine & test suite"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
                {form.formState.errors.taskTitle && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {form.formState.errors.taskTitle.message}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-4">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...form.register('billable')}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Client Billable Hours</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Notes (Optional)</label>
                <textarea
                  rows={2}
                  {...form.register('notes')}
                  placeholder="Optional deliverable references or ticket numbers..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEntryModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => submitWithStatus('draft')}
                >
                  Save as Draft
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => submitWithStatus('submitted')}
                >
                  {busy ? 'Saving...' : 'Submit for Approval'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Request Correction Modal */}
      {correctionTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Request Timesheet Correction
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {correctionTarget.projectName} · {correctionTarget.hoursWorked}h ({correctionTarget.workDate})
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">Reason for Adjustment</label>
              <textarea
                rows={3}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="Explain what hours or task details need reopening..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setCorrectionTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void handleRequestCorrection()}
              >
                {busy ? 'Requesting...' : 'Submit Request'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Manager / HR Review Modal */}
      {reviewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {reviewTarget.decision === 'approved'
                ? 'Approve Timesheet Entry'
                : reviewTarget.decision === 'rejected'
                ? 'Reject Timesheet Entry'
                : 'Reopen Timesheet to Draft'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {reviewTarget.entry.employeeName} · {reviewTarget.entry.projectName} ({reviewTarget.entry.hoursWorked}h on {reviewTarget.entry.workDate})
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">Reviewer Note (Optional)</label>
              <textarea
                rows={2}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Add approval comment or rejection feedback..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setReviewTarget(null)}>
                Cancel
              </Button>
              <Button
                variant={reviewTarget.decision === 'rejected' ? 'danger' : 'primary'}
                size="sm"
                disabled={busy}
                onClick={() => void handleConfirmReview()}
              >
                {busy
                  ? 'Processing...'
                  : reviewTarget.decision === 'approved'
                  ? 'Confirm Approval'
                  : reviewTarget.decision === 'rejected'
                  ? 'Confirm Rejection'
                  : 'Reopen Draft'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
