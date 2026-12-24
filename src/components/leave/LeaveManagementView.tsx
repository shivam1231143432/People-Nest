import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CalendarCheck,
  CalendarDays,
  Check,
  Download,
  FileText,
  Layers,
  Pencil,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  HolidayFormValues,
  LeaveRequestFormValues,
  LeaveTypeFormValues,
  holidayFormSchema,
  leaveRequestFormSchema,
  leaveTypeFormSchema,
} from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreLeaveType,
  HolidayType,
  LeaveRequestStatus,
  applyForLeave,
  calculateLeaveDurationBreakdown,
  cancelLeaveRequest,
  computeEmployeeLeaveBalances,
  createHoliday,
  createLeaveType,
  formatReadableIsoDate,
  reviewLeaveAsHR,
  reviewLeaveAsManager,
  updateHoliday,
  updateLeaveType,
} from '../../services/leaveNotificationsFirestore';
import {
  TargetAttendanceEmployee,
  getTodayIsoDate,
  resolveSelfEmployeeIdentity,
} from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportHolidaysToExcel, exportLeaveRequestsToExcel } from '../../utils/excelLeave';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface LeaveManagementViewProps {
  leaveTypes: FirestoreLeaveType[];
  leaveRequests: FirestoreLeaveRequest[];
  holidays: FirestoreHoliday[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  loading: boolean;
  effectiveRole: UserRole;
}

type LeaveTab = 'applications' | 'balances' | 'holidays' | 'categories';

const LEAVE_STATUS_LABELS: Record<LeaveRequestStatus, string> = {
  pending_manager: 'Pending Manager',
  pending_hr: 'Pending HR',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const LEAVE_STATUS_CLASSES: Record<LeaveRequestStatus, string> = {
  pending_manager: 'font-medium text-amber-700 dark:text-amber-400',
  pending_hr: 'font-medium text-blue-700 dark:text-blue-400',
  approved: 'font-medium text-emerald-700 dark:text-emerald-400',
  rejected: 'font-medium text-red-600 dark:text-red-400',
  cancelled: 'font-medium text-slate-500 dark:text-slate-400',
};

export function LeaveManagementView({
  leaveTypes,
  leaveRequests,
  holidays,
  employees,
  departments,
  loading,
  effectiveRole,
}: LeaveManagementViewProps) {
  const { userProfile, company } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<LeaveTab>('applications');
  const [statusFilter, setStatusFilter] = useState<'all' | LeaveRequestStatus>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [holidayTypeFilter, setHolidayTypeFilter] = useState<'all' | HolidayType>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);

  // Modals
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<FirestoreHoliday | null>(null);
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<FirestoreLeaveType | null>(null);

  // Review / Cancel Dialogs
  const [reviewTarget, setReviewTarget] = useState<{
    request: FirestoreLeaveRequest;
    stage: 'manager' | 'hr';
    decision: 'approve' | 'reject';
  } | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<FirestoreLeaveRequest | null>(null);

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canManagePolicies =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canActAsHR =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canActAsManager = canActAsHR;

  const todayIso = getTodayIsoDate();

  const selfIdentity = useMemo(
    () =>
      userProfile
        ? resolveSelfEmployeeIdentity(userProfile, employees, departments)
        : null,
    [userProfile, employees, departments]
  );

  const activeLeaveTypes = useMemo(
    () => leaveTypes.filter((lt) => lt.status === 'active'),
    [leaveTypes]
  );

  const managerScopeDept = useMemo(() => {
    const managedDept = departments.find((d) => userProfile && d.managerUid === userProfile.uid);
    return managedDept?.name || userProfile?.department || departments[0]?.name || '';
  }, [departments, userProfile]);

  const scopedRequests = useMemo(() => {
    if (effectiveRole === UserRole.MANAGER && isHRAdminReal) {
      return managerScopeDept
        ? leaveRequests.filter(
            (r) => r.departmentName === managerScopeDept || r.employeeUid === userProfile?.uid
          )
        : leaveRequests;
    }
    if (effectiveRole === UserRole.EMPLOYEE && isHRAdminReal && selfIdentity) {
      return leaveRequests.filter((r) => r.employeeId === selfIdentity.id);
    }
    return leaveRequests;
  }, [leaveRequests, effectiveRole, isHRAdminReal, managerScopeDept, userProfile?.uid, selfIdentity]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedRequests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (typeFilter !== 'all' && r.leaveTypeId !== typeFilter) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.departmentName.toLowerCase().includes(q) ||
        r.leaveTypeName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
      );
    });
  }, [scopedRequests, statusFilter, typeFilter, search]);

  const filteredHolidays = useMemo(() => {
    const q = search.trim().toLowerCase();
    return holidays.filter((h) => {
      if (holidayTypeFilter !== 'all' && h.type !== holidayTypeFilter) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.location.toLowerCase().includes(q) ||
        h.date.includes(q)
      );
    });
  }, [holidays, holidayTypeFilter, search]);

  const selfBalances = useMemo(() => {
    if (!selfIdentity) return [];
    return computeEmployeeLeaveBalances(selfIdentity.id, leaveTypes, leaveRequests);
  }, [selfIdentity, leaveTypes, leaveRequests]);

  const kpiStats = useMemo(() => {
    const pendingCount = scopedRequests.filter(
      (r) => r.status === 'pending_manager' || r.status === 'pending_hr'
    ).length;
    const onLeaveToday = scopedRequests.filter(
      (r) => r.status === 'approved' && r.startDate <= todayIso && r.endDate >= todayIso
    ).length;
    const totalAvailablePaid = selfBalances
      .filter((b) => b.isPaid)
      .reduce((sum, b) => sum + b.availableDays, 0);
    const nextHoliday = holidays.find((h) => h.date >= todayIso) ?? holidays[0];
    return {
      pendingCount,
      onLeaveToday,
      totalAvailablePaid,
      nextHoliday,
    };
  }, [scopedRequests, todayIso, selfBalances, holidays]);

  // Forms
  const applyForm = useForm<LeaveRequestFormValues>({
    resolver: zodResolver(leaveRequestFormSchema),
    defaultValues: {
      employeeId: 'self',
      leaveTypeId: '',
      startDate: todayIso,
      endDate: todayIso,
      reason: '',
      attachmentName: '',
      attachmentUrl: '',
    },
  });

  const watchedLeaveTypeId = applyForm.watch('leaveTypeId');
  const watchedStart = applyForm.watch('startDate');
  const watchedEnd = applyForm.watch('endDate');
  const watchedEmpId = applyForm.watch('employeeId');

  const selectedApplyLeaveType = useMemo(
    () => activeLeaveTypes.find((lt) => lt.id === watchedLeaveTypeId) ?? activeLeaveTypes[0],
    [activeLeaveTypes, watchedLeaveTypeId]
  );

  const selectedApplyTarget: TargetAttendanceEmployee | null = useMemo(() => {
    if (!userProfile) return null;
    if (canManagePolicies && watchedEmpId && watchedEmpId !== 'self') {
      const emp = employees.find((e) => e.id === watchedEmpId);
      if (emp) {
        return {
          id: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          employeeUid: emp.linkedUid || userProfile.uid,
          managerUid: emp.managerUid ?? '',
          departmentId: emp.departmentId,
          departmentName: emp.departmentName,
        };
      }
    }
    return selfIdentity;
  }, [canManagePolicies, watchedEmpId, employees, selfIdentity, userProfile]);

  const applyDuration = useMemo(
    () =>
      calculateLeaveDurationBreakdown(
        watchedStart || todayIso,
        watchedEnd || todayIso,
        company?.workingDays,
        holidays
      ),
    [watchedStart, watchedEnd, company?.workingDays, holidays, todayIso]
  );

  const startDateRegistration = applyForm.register('startDate');

  const selectedApplyBalance = useMemo(() => {
    if (!selectedApplyTarget || !selectedApplyLeaveType) return null;
    const balances = computeEmployeeLeaveBalances(
      selectedApplyTarget.id,
      leaveTypes,
      leaveRequests
    );
    return balances.find((b) => b.leaveTypeId === selectedApplyLeaveType.id) ?? null;
  }, [selectedApplyTarget, selectedApplyLeaveType, leaveTypes, leaveRequests]);

  const holidayForm = useForm<HolidayFormValues>({
    resolver: zodResolver(holidayFormSchema),
    defaultValues: {
      name: '',
      date: todayIso,
      type: 'Company',
      location: 'All Locations',
      isOptional: false,
      description: '',
    },
  });

  const typeForm = useForm<LeaveTypeFormValues>({
    resolver: zodResolver(leaveTypeFormSchema),
    defaultValues: {
      name: '',
      code: '',
      annualQuota: 12,
      isPaid: true,
      requiresAttachment: false,
      description: '',
      status: 'active',
    },
  });

  const openApplyModal = () => {
    applyForm.reset({
      employeeId: 'self',
      leaveTypeId: activeLeaveTypes[0]?.id ?? '',
      startDate: todayIso,
      endDate: todayIso,
      reason: '',
      attachmentName: '',
      attachmentUrl: '',
    });
    setApplyModalOpen(true);
  };

  const openCreateHolidayModal = () => {
    setEditingHoliday(null);
    holidayForm.reset({
      name: '',
      date: todayIso,
      type: 'Company',
      location: 'All Locations',
      isOptional: false,
      description: '',
    });
    setHolidayModalOpen(true);
  };

  const openEditHolidayModal = (holiday: FirestoreHoliday) => {
    setEditingHoliday(holiday);
    holidayForm.reset({
      name: holiday.name,
      date: holiday.date,
      type: holiday.type,
      location: holiday.location,
      isOptional: holiday.isOptional,
      description: holiday.description || '',
    });
    setHolidayModalOpen(true);
  };

  const openCreateTypeModal = () => {
    setEditingType(null);
    typeForm.reset({
      name: '',
      code: '',
      annualQuota: 12,
      isPaid: true,
      requiresAttachment: false,
      description: '',
      status: 'active',
    });
    setTypeModalOpen(true);
  };

  const openEditTypeModal = (lt: FirestoreLeaveType) => {
    setEditingType(lt);
    typeForm.reset({
      name: lt.name,
      code: lt.code,
      annualQuota: lt.annualQuota,
      isPaid: lt.isPaid,
      requiresAttachment: lt.requiresAttachment,
      description: lt.description || '',
      status: lt.status,
    });
    setTypeModalOpen(true);
  };


  const handleSubmitApply = applyForm.handleSubmit(async (values) => {
    if (!userProfile || !selectedApplyTarget) return;
    const chosenType = activeLeaveTypes.find((lt) => lt.id === values.leaveTypeId);
    if (!chosenType) {
      showToast({
        variant: 'warning',
        title: 'Leave category missing',
        description: 'Initialize or select an active leave category before applying.',
      });
      return;
    }

    setBusy(true);
    try {
      await applyForLeave({
        companyId,
        values,
        leaveType: chosenType,
        target: selectedApplyTarget,
        existingRequests: leaveRequests,
        actor: userProfile,
        workingDays: company?.workingDays,
        holidays,
      });
      showToast({
        variant: 'success',
        title: 'Leave application submitted',
        description: `${selectedApplyTarget.fullName} · ${applyDuration.chargeableDays}d ${chosenType.name} (${values.startDate} to ${values.endDate}).`,
      });
      setApplyModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Application blocked',
        description: err instanceof Error ? err.message : 'Unable to submit leave request.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleConfirmReview = async () => {
    if (!reviewTarget || !userProfile) return;
    if (reviewTarget.decision === 'reject' && rejectionReason.trim().length < 4) {
      showToast({
        variant: 'warning',
        title: 'Rejection reason required',
        description: 'Enter at least 4 characters explaining why this leave is declined.',
      });
      return;
    }

    setBusy(true);
    try {
      if (reviewTarget.stage === 'manager') {
        await reviewLeaveAsManager({
          companyId,
          request: reviewTarget.request,
          decision: reviewTarget.decision === 'approve' ? 'pending_hr' : 'rejected',
          rejectionReason,
          actor: userProfile,
        });
      } else {
        await reviewLeaveAsHR({
          companyId,
          request: reviewTarget.request,
          decision: reviewTarget.decision === 'approve' ? 'approved' : 'rejected',
          rejectionReason,
          actor: userProfile,
        });
      }
      showToast({
        variant: reviewTarget.decision === 'approve' ? 'success' : 'warning',
        title:
          reviewTarget.decision === 'approve'
            ? reviewTarget.stage === 'manager'
              ? 'Forwarded to HR for final sign-off'
              : 'Leave application approved'
            : 'Leave application declined',
        description: `${reviewTarget.request.employeeName} · ${reviewTarget.request.totalDays}d ${reviewTarget.request.leaveTypeName}`,
      });
      setReviewTarget(null);
      setRejectionReason('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Approval action failed',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || !userProfile) return;
    setBusy(true);
    try {
      await cancelLeaveRequest(companyId, cancelTarget, userProfile);
      showToast({
        variant: 'info',
        title: 'Leave request cancelled',
        description: `${cancelTarget.leaveTypeName} (${cancelTarget.startDate} to ${cancelTarget.endDate}) was withdrawn.`,
      });
      setCancelTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Cancellation failed',
        description: err instanceof Error ? err.message : 'Unable to cancel request.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveHoliday = holidayForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      if (editingHoliday) {
        await updateHoliday(companyId, editingHoliday, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Holiday updated',
          description: `${values.name} (${values.date}) saved.`,
        });
      } else {
        await createHoliday(companyId, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Holiday added to calendar',
          description: `${values.name} on ${values.date} (${values.type}).`,
        });
      }
      setHolidayModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to save holiday',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleSaveLeaveType = typeForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      if (editingType) {
        await updateLeaveType(companyId, editingType, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Leave category updated',
          description: `${values.name} (${values.annualQuota} days/year).`,
        });
      } else {
        await createLeaveType(companyId, values, userProfile);
        showToast({
          variant: 'success',
          title: 'Leave category created',
          description: `${values.name} (${values.code}) added with ${values.annualQuota} days/year quota.`,
        });
      }
      setTypeModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to save leave category',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setBusy(false);
    }
  });

  const requestColumns: TableColumn<FirestoreLeaveRequest>[] = [
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      sortValue: (r) => r.employeeName,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.employeeCode} · {r.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'leaveTypeName',
      header: 'Category',
      sortable: true,
      sortValue: (r) => r.leaveTypeName,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-800 dark:text-slate-200">
            {r.leaveTypeName}{' '}
            <span className="font-mono text-[11px] text-slate-500">({r.leaveTypeCode})</span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.isPaid ? 'Paid Leave' : 'Loss of Pay (Unpaid)'}
          </p>
        </div>
      ),
    },
    {
      key: 'startDate',
      header: 'Period',
      sortable: true,
      sortValue: (r) => r.startDate,
      render: (r) => (
        <div>
          <p className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
            {r.startDate} → {r.endDate}
          </p>
          {r.attachmentName && (
            <p className="text-[11px] text-navy-700 dark:text-blue-400 truncate max-w-[180px]">
              Ref: {r.attachmentName}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'totalDays',
      header: 'Days',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.totalDays,
      render: (r) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {r.totalDays}d
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (r) => (
        <span className="block max-w-[200px] truncate text-xs text-slate-600 dark:text-slate-300">
          {r.reason}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Stage & Status',
      sortable: true,
      sortValue: (r) => r.status,
      render: (r) => (
        <div>
          <span className={`text-xs ${LEAVE_STATUS_CLASSES[r.status]}`}>
            {LEAVE_STATUS_LABELS[r.status]}
          </span>
          {r.hrReviewerName ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              HR: {r.hrReviewerName}
            </p>
          ) : r.managerReviewerName ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Mgr: {r.managerReviewerName}
            </p>
          ) : null}
          {r.status === 'rejected' && r.rejectionReason && (
            <p className="text-[11px] text-red-600 dark:text-red-400 max-w-[160px] truncate">
              {r.rejectionReason}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => {
        const canCancel =
          canActAsHR &&
          (r.status === 'pending_manager' || r.status === 'pending_hr');
        const showManagerButtons = canActAsManager && r.status === 'pending_manager' && !canActAsHR;
        const showHRButtons =
          canActAsHR && (r.status === 'pending_manager' || r.status === 'pending_hr');

        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            {showManagerButtons && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRejectionReason('');
                    setReviewTarget({ request: r, stage: 'manager', decision: 'approve' });
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  <span>Forward to HR</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRejectionReason('');
                    setReviewTarget({ request: r, stage: 'manager', decision: 'reject' });
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  <span>Reject</span>
                </button>
              </>
            )}

            {showHRButtons && (
              <>
                {r.status === 'pending_manager' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRejectionReason('');
                      setReviewTarget({ request: r, stage: 'manager', decision: 'approve' });
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span>Stage 1</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRejectionReason('');
                    setReviewTarget({ request: r, stage: 'hr', decision: 'approve' });
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  <span>Final Approve</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRejectionReason('');
                    setReviewTarget({ request: r, stage: 'hr', decision: 'reject' });
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                  <span>Reject</span>
                </button>
              </>
            )}

            {canCancel && (
              <button
                type="button"
                onClick={() => setCancelTarget(r)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span>Cancel</span>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const holidayColumns: TableColumn<FirestoreHoliday>[] = [
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortValue: (h) => h.date,
      render: (h) => (
        <span className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
          {h.date}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Holiday Name',
      sortable: true,
      sortValue: (h) => h.name,
      render: (h) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{h.name}</p>
          {h.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
              {h.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      sortable: true,
      sortValue: (h) => h.type,
      render: (h) => (
        <span className="text-xs font-medium text-navy-700 dark:text-blue-400">{h.type}</span>
      ),
    },
    {
      key: 'location',
      header: 'Applicable Locations',
      render: (h) => <span className="text-xs text-slate-700 dark:text-slate-300">{h.location}</span>,
    },
    {
      key: 'isOptional',
      header: 'Observance',
      render: (h) => (
        <span
          className={`text-xs font-medium ${
            h.isOptional
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {h.isOptional ? 'Optional / Floating' : 'Mandatory Public'}
        </span>
      ),
    },
    ...(canManagePolicies
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (h: FirestoreHoliday) => (
              <button
                type="button"
                onClick={() => openEditHolidayModal(h)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
            ),
          },
        ]
      : []),
  ];

  const categoryColumns: TableColumn<FirestoreLeaveType>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      sortValue: (lt) => lt.code,
      render: (lt) => (
        <span className="font-mono text-xs font-semibold text-navy-700 dark:text-blue-400">
          {lt.code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Leave Category',
      sortable: true,
      sortValue: (lt) => lt.name,
      render: (lt) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{lt.name}</p>
          {lt.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
              {lt.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'annualQuota',
      header: 'Annual Quota',
      align: 'right',
      sortable: true,
      sortValue: (lt) => lt.annualQuota,
      render: (lt) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {lt.annualQuota} days
        </span>
      ),
    },
    {
      key: 'isPaid',
      header: 'Pay Policy',
      render: (lt) => (
        <span
          className={`text-xs font-medium ${
            lt.isPaid
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {lt.isPaid ? 'Paid Leave' : 'Unpaid (LOP)'}
        </span>
      ),
    },
    {
      key: 'requiresAttachment',
      header: 'Documentation',
      render: (lt) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {lt.requiresAttachment ? 'Certificate Recommended' : 'Optional'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (lt) => (
        <span
          className={`text-xs font-medium ${
            lt.status === 'active'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {lt.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    ...(canManagePolicies
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (lt: FirestoreLeaveType) => (
              <button
                type="button"
                onClick={() => openEditTypeModal(lt)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
            ),
          },
        ]
      : []),
  ];

  const teamBalancesRows = useMemo(() => {
    const visibleEmps =
      effectiveRole === UserRole.MANAGER && managerScopeDept
        ? employees.filter((e) => e.departmentName === managerScopeDept)
        : employees;
    return visibleEmps
      .filter((e) => e.employmentStatus === 'active')
      .map((emp) => {
        const balances = computeEmployeeLeaveBalances(emp.id, leaveTypes, leaveRequests);
        const casual = balances.find((b) => b.leaveTypeCode === 'CL')?.availableDays ?? 0;
        const sick = balances.find((b) => b.leaveTypeCode === 'SL')?.availableDays ?? 0;
        const earned = balances.find((b) => b.leaveTypeCode === 'EL')?.availableDays ?? 0;
        const usedTotal = balances.reduce((s, b) => s + b.usedDays, 0);
        return {
          id: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          departmentName: emp.departmentName,
          casual,
          sick,
          earned,
          usedTotal,
        };
      });
  }, [employees, effectiveRole, managerScopeDept, leaveTypes, leaveRequests]);

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Pending Leave Approvals"
          value={kpiStats.pendingCount}
          secondaryLabel="Awaiting Manager or HR sign-off"
          icon={<CalendarCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Employees On Leave Today"
          value={kpiStats.onLeaveToday}
          secondaryLabel={`Approved absences active on ${todayIso}`}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="My Available Paid Balance"
          value={`${kpiStats.totalAvailablePaid}d`}
          secondaryLabel={`${selfBalances.filter((b) => b.isPaid).length} active paid leave plans`}
          icon={<Layers className="h-4 w-4" />}
        />
        <StatCard
          label="Upcoming Holiday"
          value={kpiStats.nextHoliday ? kpiStats.nextHoliday.date : 'None'}
          secondaryLabel={
            kpiStats.nextHoliday
              ? `${kpiStats.nextHoliday.name} (${kpiStats.nextHoliday.type})`
              : `${holidays.length} holidays configured`
          }
          icon={<CalendarDays className="h-4 w-4" />}
        />
      </div>


      {/* Navigation Tabs + Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'applications', label: 'Applications & Queue' },
              { id: 'balances', label: 'Leave Balances' },
              { id: 'holidays', label: 'Holiday Calendar' },
              { id: 'categories', label: 'Leave Categories' },
            ] as { id: LeaveTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-navy-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(activeTab === 'applications' || activeTab === 'holidays') && (
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeTab === 'holidays'
                    ? 'Search holidays or city...'
                    : 'Search employee or reason...'
                }
                aria-label="Search leave records"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {activeTab === 'applications' && (
            <>
              <select
                aria-label="Filter by leave status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | LeaveRequestStatus)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Statuses</option>
                <option value="pending_manager">Pending Manager</option>
                <option value="pending_hr">Pending HR</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>

              <select
                aria-label="Filter by leave type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Categories</option>
                {leaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.name} ({lt.code})
                  </option>
                ))}
              </select>

              <Button
                variant="secondary"
                size="sm"
                disabled={filteredRequests.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => {
                  exportLeaveRequestsToExcel(filteredRequests);
                  showToast({
                    variant: 'success',
                    title: 'Leave report exported',
                    description: `Downloaded ${filteredRequests.length} applications (.xlsx).`,
                  });
                }}
              >
                Export Excel
              </Button>

              {canActAsHR && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={openApplyModal}
                >
                  Apply for Leave
                </Button>
              )}
            </>
          )}

          {activeTab === 'holidays' && (
            <>
              <select
                aria-label="Filter by holiday type"
                value={holidayTypeFilter}
                onChange={(e) => setHolidayTypeFilter(e.target.value as 'all' | HolidayType)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Holiday Types</option>
                <option value="National">National</option>
                <option value="Regional">Regional</option>
                <option value="Company">Company</option>
              </select>

              <Button
                variant="secondary"
                size="sm"
                disabled={filteredHolidays.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => {
                  exportHolidaysToExcel(filteredHolidays);
                  showToast({
                    variant: 'success',
                    title: 'Holiday calendar exported',
                    description: `Downloaded ${filteredHolidays.length} holidays (.xlsx).`,
                  });
                }}
              >
                Export Excel
              </Button>

              {canManagePolicies && (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={openCreateHolidayModal}
                >
                  Add Holiday
                </Button>
              )}
            </>
          )}

          {activeTab === 'categories' && canManagePolicies && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateTypeModal}
            >
              Add Leave Category
            </Button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'applications' && (
        <DataTable
          columns={requestColumns}
          data={filteredRequests}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No leave requests match this filter"
          emptyDescription="Submit a new leave application to start the Manager and HR approval flow."
          emptyActionLabel="Apply for Leave"
          onEmptyAction={openApplyModal}
        />
      )}

      {activeTab === 'balances' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {selfBalances.map((b) => {
              const pctUsed =
                b.annualQuota > 0
                  ? Math.min(100, Math.round(((b.usedDays + b.pendingDays) / b.annualQuota) * 100))
                  : 0;
              return (
                <div
                  key={b.leaveTypeId}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {b.leaveTypeName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {b.leaveTypeCode} · {b.isPaid ? 'Paid Entitlement' : 'Unpaid Allowance'}
                      </p>
                    </div>
                    <span className="font-mono text-lg font-bold tabular-nums text-navy-900 dark:text-blue-400">
                      {b.availableDays}d
                    </span>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-navy-800 dark:bg-blue-500 transition-all"
                      style={{ width: `${pctUsed}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    <span>Quota: {b.annualQuota}d</span>
                    <span>Used: {b.usedDays}d</span>
                    <span>Pending: {b.pendingDays}d</span>
                  </div>
                </div>
              );
            })}
          </div>

          {canActAsManager && teamBalancesRows.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Employee Leave Balances ({new Date().getFullYear()})
              </h3>
              <DataTable
                columns={[
                  {
                    key: 'employeeCode',
                    header: 'Employee ID',
                    sortable: true,
                    sortValue: (r) => r.employeeCode,
                    render: (r) => (
                      <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {r.employeeCode}
                      </span>
                    ),
                  },
                  {
                    key: 'fullName',
                    header: 'Employee',
                    sortable: true,
                    sortValue: (r) => r.fullName,
                    render: (r) => (
                      <div>
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {r.fullName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {r.departmentName}
                        </p>
                      </div>
                    ),
                  },
                  {
                    key: 'casual',
                    header: 'Casual Avail.',
                    align: 'right',
                    render: (r) => <span className="font-mono text-xs tabular-nums">{r.casual}d</span>,
                  },
                  {
                    key: 'sick',
                    header: 'Sick Avail.',
                    align: 'right',
                    render: (r) => <span className="font-mono text-xs tabular-nums">{r.sick}d</span>,
                  },
                  {
                    key: 'earned',
                    header: 'Earned Avail.',
                    align: 'right',
                    render: (r) => <span className="font-mono text-xs tabular-nums">{r.earned}d</span>,
                  },
                  {
                    key: 'usedTotal',
                    header: 'Total Used YTD',
                    align: 'right',
                    sortable: true,
                    sortValue: (r) => r.usedTotal,
                    render: (r) => (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {r.usedTotal}d
                      </span>
                    ),
                  },
                ]}
                data={teamBalancesRows}
                rowKey={(r) => r.id}
              />
            </div>
          )}
        </div>
      )}

      {activeTab === 'holidays' && (
        <DataTable
          columns={holidayColumns}
          data={filteredHolidays}
          rowKey={(h) => h.id}
          loading={loading}
          emptyTitle="No holidays scheduled"
          emptyDescription="Add National, Regional, or Company holidays for your organization."
          emptyActionLabel={canManagePolicies ? 'Add Holiday' : undefined}
          onEmptyAction={canManagePolicies ? openCreateHolidayModal : undefined}
        />
      )}

      {activeTab === 'categories' && (
        <DataTable
          columns={categoryColumns}
          data={leaveTypes}
          rowKey={(lt) => lt.id}
          loading={loading}
          emptyTitle="No leave categories configured"
          emptyDescription="Create leave types (Casual, Sick, Earned, Paid, LOP) with annual quotas."
          emptyActionLabel={canManagePolicies ? 'Add Leave Category' : undefined}
          onEmptyAction={canManagePolicies ? openCreateTypeModal : undefined}
        />
      )}

      {/* Apply for Leave Modal */}
      {applyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Apply for Leave
              </h3>
              <button
                type="button"
                onClick={() => setApplyModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSubmitApply}>
              {canManagePolicies && employees.length > 0 && (
                <div>
                  <label className="block text-xs font-medium mb-1">Applicant</label>
                  <select
                    {...applyForm.register('employeeId')}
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

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium">Leave Category</label>
                  {selectedApplyBalance && (
                    <span className="text-[11px] font-mono tabular-nums text-navy-700 dark:text-blue-400">
                      Available: {selectedApplyBalance.availableDays} / {selectedApplyBalance.annualQuota}d
                    </span>
                  )}
                </div>
                <select
                  {...applyForm.register('leaveTypeId')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                >
                  {activeLeaveTypes.length === 0 ? (
                    <option value="">No leave categories initialized</option>
                  ) : (
                    activeLeaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.name} ({lt.code}) · {lt.isPaid ? 'Paid' : 'Unpaid'}
                      </option>
                    ))
                  )}
                </select>
                {applyForm.formState.errors.leaveTypeId && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {applyForm.formState.errors.leaveTypeId.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Start Date</label>
                  <input
                    type="date"
                    {...startDateRegistration}
                    onChange={(e) => {
                      startDateRegistration.onChange(e);
                      const nextStart = e.target.value;
                      const currentEnd = applyForm.getValues('endDate');
                      if (nextStart && (!currentEnd || currentEnd < nextStart)) {
                        applyForm.setValue('endDate', nextStart, { shouldValidate: true });
                      }
                    }}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {watchedStart && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {formatReadableIsoDate(watchedStart)}
                    </p>
                  )}
                  {applyForm.formState.errors.startDate && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {applyForm.formState.errors.startDate.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">End Date</label>
                  <input
                    type="date"
                    min={watchedStart || undefined}
                    {...applyForm.register('endDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                  {watchedEnd && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {formatReadableIsoDate(watchedEnd)}
                    </p>
                  )}
                  {applyForm.formState.errors.endDate && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {applyForm.formState.errors.endDate.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">
                    Calculated Duration
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      !applyDuration.isValidRange || applyDuration.chargeableDays === 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {applyDuration.isValidRange
                      ? `${applyDuration.chargeableDays} working ${
                          applyDuration.chargeableDays === 1 ? 'day' : 'days'
                        }`
                      : 'Invalid date range'}
                  </span>
                </div>

                {applyDuration.isValidRange && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {formatReadableIsoDate(watchedStart || todayIso)} →{' '}
                    {formatReadableIsoDate(watchedEnd || todayIso)} ({applyDuration.calendarDays}{' '}
                    calendar {applyDuration.calendarDays === 1 ? 'day' : 'days'})
                  </p>
                )}

                {applyDuration.nonWorkingWeekdaysCount > 0 && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Excluded non-working days ({applyDuration.workingDaysSchedule.join(', ')}): -
                    {applyDuration.nonWorkingWeekdaysCount}{' '}
                    {applyDuration.nonWorkingWeekdaysCount === 1 ? 'day' : 'days'} (
                    {applyDuration.nonWorkingDayNames.join(', ')})
                  </p>
                )}

                {applyDuration.mandatoryHolidaysExcluded.length > 0 && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    Excluded mandatory{' '}
                    {applyDuration.mandatoryHolidaysExcluded.length === 1
                      ? 'holiday'
                      : 'holidays'}
                    : -{applyDuration.mandatoryHolidaysExcluded.length} (
                    {applyDuration.mandatoryHolidaysExcluded.map((h) => h.name).join(', ')})
                  </p>
                )}

                {applyDuration.optionalHolidaysInRange.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Includes optional holiday:{' '}
                    {applyDuration.optionalHolidaysInRange.map((h) => h.name).join(', ')}.
                  </p>
                )}

                {applyDuration.isValidRange && applyDuration.chargeableDays === 0 && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">
                    All selected dates fall on non-working days or mandatory holidays. Pick at least
                    1 working day (or update Standard Working Days in Settings).
                  </p>
                )}

                {selectedApplyBalance &&
                  applyDuration.chargeableDays > selectedApplyBalance.availableDays && (
                    <p className="text-[11px] text-red-600 dark:text-red-400">
                      Exceeds available {selectedApplyBalance.leaveTypeName} balance (
                      {selectedApplyBalance.availableDays}d remaining).
                    </p>
                  )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Reason for Leave</label>
                <textarea
                  rows={3}
                  {...applyForm.register('reason')}
                  placeholder="Provide brief context for your Manager and HR team..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
                {applyForm.formState.errors.reason && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {applyForm.formState.errors.reason.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3 w-3" />
                      Attachment / Ref Name
                      {selectedApplyLeaveType?.requiresAttachment ? ' (Recommended)' : ' (Optional)'}
                    </span>
                  </label>
                  <input
                    type="text"
                    {...applyForm.register('attachmentName')}
                    placeholder="e.g. Medical Certificate PDF"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Document Link (Optional)</label>
                  <input
                    type="text"
                    {...applyForm.register('attachmentUrl')}
                    placeholder="https://..."
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setApplyModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={
                    busy ||
                    activeLeaveTypes.length === 0 ||
                    !applyDuration.isValidRange ||
                    applyDuration.chargeableDays < 1
                  }
                >
                  {busy ? 'Submitting...' : 'Submit Application'}
                </Button>
              </div>
            </form>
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
              {reviewTarget.decision === 'approve'
                ? reviewTarget.stage === 'manager'
                  ? 'Manager Stage 1 Approval'
                  : 'HR Final Leave Approval'
                : 'Decline Leave Request'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {reviewTarget.request.employeeName} ({reviewTarget.request.employeeCode}) ·{' '}
              {reviewTarget.request.totalDays}d {reviewTarget.request.leaveTypeName} (
              {reviewTarget.request.startDate} to {reviewTarget.request.endDate})
            </p>
            {reviewTarget.decision === 'reject' && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  Rejection Reason (Required)
                </label>
                <textarea
                  rows={3}
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Explain why this leave period cannot be approved..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setReviewTarget(null)}>
                Cancel
              </Button>
              <Button
                variant={reviewTarget.decision === 'reject' ? 'danger' : 'primary'}
                size="sm"
                disabled={busy}
                onClick={() => void handleConfirmReview()}
              >
                {busy
                  ? 'Saving...'
                  : reviewTarget.decision === 'reject'
                  ? 'Confirm Decline'
                  : reviewTarget.stage === 'manager'
                  ? 'Forward to HR'
                  : 'Confirm Final Approval'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Holiday Add/Edit Modal */}
      {holidayModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingHoliday ? 'Edit Holiday' : 'Add Company Holiday'}
              </h3>
              <button
                type="button"
                onClick={() => setHolidayModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSaveHoliday}>
              <div>
                <label className="block text-xs font-medium mb-1">Holiday Name</label>
                <input
                  type="text"
                  {...holidayForm.register('name')}
                  placeholder="e.g. Founders Day"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
                {holidayForm.formState.errors.name && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {holidayForm.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Date</label>
                  <input
                    type="date"
                    {...holidayForm.register('date')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Category</label>
                  <select
                    {...holidayForm.register('type')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="National">National</option>
                    <option value="Regional">Regional</option>
                    <option value="Company">Company</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Location Scope</label>
                <input
                  type="text"
                  {...holidayForm.register('location')}
                  placeholder="All Locations, Head Office..."
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  {...holidayForm.register('isOptional')}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>Optional / Floating Holiday</span>
              </label>

              <div>
                <label className="block text-xs font-medium mb-1">Notes (Optional)</label>
                <textarea
                  rows={2}
                  {...holidayForm.register('description')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setHolidayModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : editingHoliday ? 'Update Holiday' : 'Add Holiday'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Leave Category Add/Edit Modal */}
      {typeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingType ? 'Edit Leave Category' : 'New Leave Category'}
              </h3>
              <button
                type="button"
                onClick={() => setTypeModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSaveLeaveType}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Category Name</label>
                  <input
                    type="text"
                    {...typeForm.register('name')}
                    placeholder="e.g. Casual Leave"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                  {typeForm.formState.errors.name && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {typeForm.formState.errors.name.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Code</label>
                  <input
                    type="text"
                    {...typeForm.register('code')}
                    placeholder="CL"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                  />
                  {typeForm.formState.errors.code && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {typeForm.formState.errors.code.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Annual Quota (Days)</label>
                  <input
                    type="number"
                    {...typeForm.register('annualQuota', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Status</label>
                  <select
                    {...typeForm.register('status')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...typeForm.register('isPaid')}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Paid Leave</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...typeForm.register('requiresAttachment')}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Recommend Document Proof</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Policy Description</label>
                <textarea
                  rows={2}
                  {...typeForm.register('description')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setTypeModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : editingType ? 'Update Category' : 'Create Category'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Cancel Leave */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Withdraw Leave Application?"
        description={
          cancelTarget
            ? `Cancel ${cancelTarget.leaveTypeName} (${cancelTarget.startDate} to ${cancelTarget.endDate}) for ${cancelTarget.employeeName}?`
            : ''
        }
        confirmLabel="Confirm Cancellation"
        variant="danger"
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
