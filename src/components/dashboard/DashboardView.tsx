import React, { useMemo, useState } from 'react';
import {
  Building2,
  Cake,
  CalendarCheck2,
  Check,
  Clock,
  Coffee,
  RefreshCw,
  UserCheck,
  Users,
  Award,
  ScanFace,
  X,
} from 'lucide-react';
import { ROLE_PROFILES } from '../../data/navigation';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  FirestoreExpenseClaim,
  reviewExpenseAsHR,
  reviewExpenseAsManager,
} from '../../services/growthDocsFirestore';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  FirestoreLeaveRequest,
  FirestoreLeaveType,
  reviewLeaveAsHR,
  reviewLeaveAsManager,
} from '../../services/leaveNotificationsFirestore';
import { FirestorePayrollRun, formatCurrencyAmount } from '../../services/payrollFirestore';
import {
  clockInEmployee,
  clockOutEmployee,
  endAttendanceBreak,
  FirestoreAttendanceRecord,
  FirestoreShiftAssignment,
  getCurrentHHMM,
  getTodayIsoDate,
  resolveEmployeeShiftSchedule,
  resolveSelfEmployeeIdentity,
  startAttendanceBreak,
} from '../../services/timeAttendanceFirestore';
import {
  FirestoreDepartment,
  FirestoreEmployee,
} from '../../services/workforceFirestore';
import {
  FirestoreFaceProfile,
  VerifiedAttendanceBiometricProof,
} from '../../services/faceVerificationFirestore';
import {
  FaceVerificationActionType,
  FaceVerificationModal,
} from '../time/FaceVerificationModal';
import {
  AttendanceComparisonPoint,
  DateRangePreset,
  DepartmentDistributionPoint,
  DepartmentFilter,
  JoiningTrendPoint,
  LeaveStatisticPoint,
  MilestoneItem,
  ModuleId,
  MonthlyAttendancePoint,
  PayrollExpensePoint,
  PendingActionItem,
  UserRole,
} from '../../types/hrms';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';
import { DashboardCharts } from './DashboardCharts';
import { getDaysUntilMonthDay } from '../../utils/celebrations';

interface DashboardViewProps {
  activeRole: UserRole;
  onNavigateModule: (id: ModuleId) => void;
  liveEmployees?: FirestoreEmployee[];
  liveDepartments?: FirestoreDepartment[];
  liveAttendanceRecords?: FirestoreAttendanceRecord[];
  liveShiftAssignments?: FirestoreShiftAssignment[];
  liveLeaveRequests?: FirestoreLeaveRequest[];
  liveLeaveTypes?: FirestoreLeaveType[];
  livePayrollRuns?: FirestorePayrollRun[];
  liveExpenseClaims?: FirestoreExpenseClaim[];
  liveFaceProfiles?: FirestoreFaceProfile[];
}

const DATE_RANGES: { id: DateRangePreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'quarter', label: 'Quarter' },
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthDayLabel(mmdd: string): string {
  const [mStr, dStr] = mmdd.split('-');
  const monthIdx = Number(mStr) - 1;
  const monthLabel = SHORT_MONTHS[monthIdx] ?? mStr;
  return `${monthLabel} ${dStr}`;
}

function formatMonthKeyLabel(monthKey: string): string {
  const [year, mStr] = monthKey.split('-');
  const monthIdx = Number(mStr) - 1;
  const label = SHORT_MONTHS[monthIdx] ?? mStr;
  return year ? `${label} '${year.slice(2)}` : monthKey;
}

export function DashboardView({
  activeRole,
  onNavigateModule,
  liveEmployees = [],
  liveDepartments = [],
  liveAttendanceRecords = [],
  liveShiftAssignments = [],
  liveLeaveRequests = [],
  liveLeaveTypes = [],
  livePayrollRuns = [],
  liveExpenseClaims = [],
  liveFaceProfiles = [],
}: DashboardViewProps) {
  const { userProfile, company, companySettings } = useAuth();
  const { showToast } = useToast();
  const [dateRange, setDateRange] = useState<DateRangePreset>('month');
  const [department, setDepartment] = useState<DepartmentFilter>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [clockBusy, setClockBusy] = useState(false);
  const [faceVerifyAction, setFaceVerifyAction] = useState<FaceVerificationActionType | null>(null);
  const [dialogState, setDialogState] = useState<{
    open: boolean;
    item: PendingActionItem | null;
    decision: 'approve' | 'reject';
  }>({ open: false, item: null, decision: 'approve' });

  const roleProfile = ROLE_PROFILES[activeRole];
  const isEmployeeSelfService = activeRole === UserRole.EMPLOYEE;
  const isAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canManageActions =
    isAdminReal &&
    (activeRole === UserRole.SUPER_ADMIN || activeRole === UserRole.HR_ADMIN);

  const selfIdentity = useMemo(
    () =>
      userProfile
        ? resolveSelfEmployeeIdentity(userProfile, liveEmployees, liveDepartments)
        : null,
    [userProfile, liveEmployees, liveDepartments]
  );

  const selfFaceProfile = useMemo(
    () => (selfIdentity ? liveFaceProfiles.find((p) => p.id === selfIdentity.id) ?? null : null),
    [liveFaceProfiles, selfIdentity]
  );

  const todayIso = getTodayIsoDate();
  const todaySelfRecord = useMemo(() => {
    if (!selfIdentity) return undefined;
    return liveAttendanceRecords.find(
      (r) => r.employeeId === selfIdentity.id && r.workDate === todayIso
    );
  }, [liveAttendanceRecords, selfIdentity, todayIso]);

  const clockedIn = Boolean(todaySelfRecord && !todaySelfRecord.clockOutTime);

  const departmentOptions = useMemo(() => {
    if (liveDepartments.length > 0) {
      return Array.from(new Set(['all', ...liveDepartments.map((d) => d.name)]));
    }
    return ['all'];
  }, [liveDepartments]);

  const dashboard = useMemo(() => {
    const managedDeptIds = new Set(liveDepartments.map((d) => d.id));
    const managedDeptNames = new Set(liveDepartments.map((d) => d.name));

    const scopedEmps = liveEmployees.filter((e) => {
      if (activeRole === UserRole.MANAGER) {
        const inManagerScope =
          e.managerUid === userProfile?.uid || managedDeptIds.has(e.departmentId);
        return inManagerScope && (department === 'all' || e.departmentName === department);
      }
      if (activeRole === UserRole.EMPLOYEE) {
        return selfIdentity ? e.id === selfIdentity.id : e.linkedUid === userProfile?.uid;
      }
      return department === 'all' || e.departmentName === department;
    });

    const scopedDepts = liveDepartments.filter(
      (d) => department === 'all' || d.name === department
    );

    const activeCount = scopedEmps.filter((e) => e.employmentStatus === 'active').length;
    const inactiveCount = scopedEmps.filter((e) => e.employmentStatus === 'inactive').length;
    const totalCount = scopedEmps.length;

    const rangeStartDate = (() => {
      const now = new Date();
      if (dateRange === 'today') return todayIso;
      if (dateRange === 'week') {
        const d = new Date(now.getTime() - 6 * 86400000);
        return d.toISOString().slice(0, 10);
      }
      if (dateRange === 'quarter') {
        const d = new Date(now.getTime() - 89 * 86400000);
        return d.toISOString().slice(0, 10);
      }
      return `${todayIso.slice(0, 7)}-01`;
    })();

    const scopedAttendanceAll = liveAttendanceRecords.filter((r) => {
      if (activeRole === UserRole.MANAGER) {
        const inScope =
          r.managerUid === userProfile?.uid || managedDeptNames.has(r.departmentName);
        return inScope && (department === 'all' || r.departmentName === department);
      }
      if (activeRole === UserRole.EMPLOYEE) {
        return selfIdentity
          ? r.employeeId === selfIdentity.id
          : r.employeeUid === userProfile?.uid;
      }
      return department === 'all' || r.departmentName === department;
    });

    const scopedTodayAtt = scopedAttendanceAll.filter((r) => r.workDate === todayIso);
    const scopedRangeAtt = scopedAttendanceAll.filter(
      (r) => r.workDate >= rangeStartDate && r.workDate <= todayIso
    );

    const scopedLeaves = liveLeaveRequests.filter((r) => {
      if (activeRole === UserRole.MANAGER) {
        const inScope =
          r.managerUid === userProfile?.uid || managedDeptNames.has(r.departmentName);
        return inScope && (department === 'all' || r.departmentName === department);
      }
      if (activeRole === UserRole.EMPLOYEE) {
        return selfIdentity ? r.employeeId === selfIdentity.id : r.employeeUid === userProfile?.uid;
      }
      return department === 'all' || r.departmentName === department;
    });

    const onLeaveTodayLive = scopedLeaves.filter(
      (r) => r.status === 'approved' && r.startDate <= todayIso && r.endDate >= todayIso
    ).length;
    const pendingLeavesLive = scopedLeaves.filter(
      (r) => r.status === 'pending_manager' || r.status === 'pending_hr'
    ).length;

    const presentTodayLive = scopedTodayAtt.filter((r) =>
      ['clocked_in', 'on_break', 'present', 'late'].includes(r.status)
    ).length;
    const lateArrivalsLive = scopedTodayAtt.filter((r) => r.lateMinutes > 0).length;
    const absentTodayLive = Math.max(0, activeCount - presentTodayLive - onLeaveTodayLive);
    const liveAttendanceRate =
      activeCount > 0 ? Math.min(100, Math.round((presentTodayLive / activeCount) * 100)) : 0;

    // Monthly attendance series derived from real attendance records
    const monthlyAttBuckets = new Map<string, { present: number; late: number; absent: number; total: number }>();
    for (const r of scopedRangeAtt.length > 0 ? scopedRangeAtt : scopedAttendanceAll) {
      const mKey = r.workDate.slice(0, 7);
      if (!mKey) continue;
      const bucket = monthlyAttBuckets.get(mKey) ?? { present: 0, late: 0, absent: 0, total: 0 };
      bucket.total += 1;
      if (r.status === 'absent') {
        bucket.absent += 1;
      } else {
        bucket.present += 1;
        if (r.lateMinutes > 0 || r.status === 'late') {
          bucket.late += 1;
        }
      }
      monthlyAttBuckets.set(mKey, bucket);
    }
    const monthlyAttendance: MonthlyAttendancePoint[] = Array.from(monthlyAttBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([mKey, b]) => ({
        month: formatMonthKeyLabel(mKey),
        presentRate: b.total > 0 ? Number(((b.present / b.total) * 100).toFixed(1)) : 0,
        lateRate: b.total > 0 ? Number(((b.late / b.total) * 100).toFixed(1)) : 0,
        absentRate: b.total > 0 ? Number(((b.absent / b.total) * 100).toFixed(1)) : 0,
      }));

    // Joining trends derived from real employee joining dates
    const joiningBuckets = new Map<string, { joined: number; exited: number }>();
    for (const emp of scopedEmps) {
      const mKey = emp.joiningDate?.slice(0, 7);
      if (!mKey) continue;
      const bucket = joiningBuckets.get(mKey) ?? { joined: 0, exited: 0 };
      bucket.joined += 1;
      if (emp.employmentStatus === 'inactive') {
        bucket.exited += 1;
      }
      joiningBuckets.set(mKey, bucket);
    }
    const joiningTrends: JoiningTrendPoint[] = Array.from(joiningBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([mKey, b]) => ({
        month: formatMonthKeyLabel(mKey),
        joined: b.joined,
        exited: b.exited,
      }));

    const seenCompLabels = new Map<string, number>();
    const liveComparison: AttendanceComparisonPoint[] =
      scopedTodayAtt.length > 0 && scopedDepts.length > 0
        ? scopedDepts.slice(0, 6).map((deptItem) => {
            const deptLogs = scopedTodayAtt.filter((r) => r.departmentName === deptItem.name);
            const deptActive = scopedEmps.filter(
              (e) => e.departmentId === deptItem.id && e.employmentStatus === 'active'
            ).length;
            const onTime = deptLogs.filter(
              (r) => r.lateMinutes === 0 && ['clocked_in', 'on_break', 'present'].includes(r.status)
            ).length;
            const late = deptLogs.filter((r) => r.lateMinutes > 0).length;
            const onLeave = scopedLeaves.filter(
              (r) =>
                r.departmentName === deptItem.name &&
                r.status === 'approved' &&
                r.startDate <= todayIso &&
                r.endDate >= todayIso
            ).length;
            const absent = Math.max(0, deptActive - onTime - late - onLeave);
            const rawLabel = deptItem.code || deptItem.name.slice(0, 10);
            const seenCount = (seenCompLabels.get(rawLabel) ?? 0) + 1;
            seenCompLabels.set(rawLabel, seenCount);
            const group = seenCount > 1 ? `${rawLabel} (${seenCount})` : rawLabel;
            return {
              group,
              onTime,
              late,
              onLeave,
              absent,
            };
          })
        : [];

    const seenDistLabels = new Map<string, number>();
    const liveDistribution: DepartmentDistributionPoint[] =
      scopedDepts.length > 0
        ? scopedDepts.map((deptItem) => {
            const deptEmps = scopedEmps.filter((e) => e.departmentId === deptItem.id);
            const onLeave = scopedLeaves.filter(
              (r) =>
                r.departmentName === deptItem.name &&
                r.status === 'approved' &&
                r.startDate <= todayIso &&
                r.endDate >= todayIso
            ).length;
            const rawLabel = deptItem.code || deptItem.name.slice(0, 10);
            const seenCount = (seenDistLabels.get(rawLabel) ?? 0) + 1;
            seenDistLabels.set(rawLabel, seenCount);
            const shortName = seenCount > 1 ? `${rawLabel} (${seenCount})` : rawLabel;
            return {
              department: deptItem.name,
              shortName,
              active: deptEmps.filter((e) => e.employmentStatus === 'active').length,
              inactive: deptEmps.filter((e) => e.employmentStatus === 'inactive').length,
              onLeave,
            };
          })
        : [];

    const liveLeaveStatistics: LeaveStatisticPoint[] = (() => {
      if (scopedLeaves.length === 0) return [];
      const categoryMap = new Map<string, LeaveStatisticPoint>();
      for (const lt of liveLeaveTypes) {
        if (lt.status === 'active') {
          categoryMap.set(lt.name, {
            category: lt.name,
            approved: 0,
            pending: 0,
            rejected: 0,
          });
        }
      }
      for (const req of scopedLeaves) {
        const entry = categoryMap.get(req.leaveTypeName) ?? {
          category: req.leaveTypeName,
          approved: 0,
          pending: 0,
          rejected: 0,
        };
        if (req.status === 'approved') entry.approved += 1;
        else if (req.status === 'pending_manager' || req.status === 'pending_hr') entry.pending += 1;
        else if (req.status === 'rejected') entry.rejected += 1;
        categoryMap.set(req.leaveTypeName, entry);
      }
      return Array.from(categoryMap.values());
    })();

    const liveMilestones: (MilestoneItem & { sortDays: number })[] = [];

    for (const emp of scopedEmps) {
      if (emp.employmentStatus !== 'active') continue;
      if (emp.birthMonthDay && emp.birthMonthDay.length === 5) {
        const res = getDaysUntilMonthDay(emp.birthMonthDay, todayIso);
        if (res !== null) {
          liveMilestones.push({
            id: `bday-${emp.id}`,
            employeeId: emp.employeeCode,
            name: emp.fullName,
            department: emp.departmentName,
            designation: emp.designationTitle,
            dateLabel: res.days === 0 ? 'Today' : formatMonthDayLabel(emp.birthMonthDay),
            detailLabel: 'Birthday',
            type: 'birthday',
            avatarUrl: emp.photoUrl,
            sortDays: res.days,
          });
        }
      }
      if (emp.joiningDate && emp.joiningDate.length === 10) {
        const joinYear = Number(emp.joiningDate.slice(0, 4));
        const res = getDaysUntilMonthDay(emp.joiningDate.slice(5, 10), todayIso);
        if (res !== null) {
          const years = res.occurrenceYear - joinYear;
          if (!Number.isNaN(years) && years >= 1) {
            liveMilestones.push({
              id: `anniv-${emp.id}`,
              employeeId: emp.employeeCode,
              name: emp.fullName,
              department: emp.departmentName,
              designation: emp.designationTitle,
              dateLabel: res.days === 0 ? 'Today' : formatMonthDayLabel(emp.joiningDate.slice(5, 10)),
              detailLabel: `${years} ${years === 1 ? 'Year' : 'Years'} Tenure`,
              type: 'anniversary',
              avatarUrl: emp.photoUrl,
              sortDays: res.days,
            });
          }
        }
      }
    }
    liveMilestones.sort((a, b) => a.sortDays - b.sortDays || a.name.localeCompare(b.name));

    const canViewPayrollTrends =
      activeRole === UserRole.SUPER_ADMIN || activeRole === UserRole.HR_ADMIN;

    const livePayrollExpenses: PayrollExpensePoint[] =
      canViewPayrollTrends && livePayrollRuns.length > 0
        ? [...livePayrollRuns]
            .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
            .slice(-6)
            .map((r) => ({
              month: r.monthKey,
              grossPay: Number((r.totalGross / 100000).toFixed(2)),
              deductions: Number((r.totalDeductions / 100000).toFixed(2)),
              netPay: Number((r.totalNetPay / 100000).toFixed(2)),
            }))
        : [];

    return {
      metrics: {
        totalEmployees: totalCount,
        activeEmployees: activeCount,
        inactiveEmployees: inactiveCount,
        totalDepartments: scopedDepts.length,
        presentToday: presentTodayLive,
        absentToday: absentTodayLive,
        onLeave: onLeaveTodayLive,
        pendingLeaveRequests: pendingLeavesLive,
        lateArrivals: lateArrivalsLive,
        attendanceRate: liveAttendanceRate,
      },
      monthlyAttendance,
      departmentDistribution: liveDistribution,
      leaveStatistics: liveLeaveStatistics,
      joiningTrends,
      attendanceComparison: liveComparison,
      payrollExpenses: livePayrollExpenses,
      milestones: liveMilestones.slice(0, 8),
    };
  }, [
    liveEmployees,
    liveDepartments,
    liveAttendanceRecords,
    liveLeaveRequests,
    liveLeaveTypes,
    livePayrollRuns,
    department,
    dateRange,
    activeRole,
    todayIso,
    selfIdentity,
    userProfile?.uid,
  ]);

  const livePendingQueue = useMemo<PendingActionItem[]>(() => {
    const leaveItems: PendingActionItem[] = liveLeaveRequests
      .filter((r) => r.status === 'pending_manager' || r.status === 'pending_hr')
      .map((r) => ({
        id: r.id,
        employeeId: r.employeeCode,
        employeeName: r.employeeName,
        department: r.departmentName,
        requestType: r.leaveTypeName,
        period: `${r.startDate} → ${r.endDate} (${r.totalDays}d)`,
        submittedAt: r.startDate,
        status: r.status === 'pending_manager' ? 'Pending Manager' : 'Pending HR',
      }));
    const expenseItems: PendingActionItem[] = liveExpenseClaims
      .filter((c) => c.status === 'pending_manager' || c.status === 'pending_hr')
      .map((c) => ({
        id: c.id,
        employeeId: c.employeeCode,
        employeeName: c.employeeName,
        department: c.departmentName,
        requestType: `Expense · ${c.category}`,
        period: `${formatCurrencyAmount(c.amount, c.currency)} (${c.expenseDate})`,
        submittedAt: c.expenseDate,
        status: c.status === 'pending_manager' ? 'Pending Manager' : 'Pending HR',
      }));
    return [...leaveItems, ...expenseItems];
  }, [liveLeaveRequests, liveExpenseClaims]);

  const visiblePending = useMemo(() => {
    const managedDeptNames = new Set(liveDepartments.map((d) => d.name));
    if (activeRole === UserRole.EMPLOYEE) {
      const ownItemIds = new Set<string>([
        ...liveLeaveRequests
          .filter(
            (r) =>
              (userProfile && r.employeeUid === userProfile.uid) ||
              (selfIdentity && r.employeeId === selfIdentity.id)
          )
          .map((r) => r.id),
        ...liveExpenseClaims
          .filter(
            (c) =>
              (userProfile && c.employeeUid === userProfile.uid) ||
              (selfIdentity && c.employeeId === selfIdentity.id)
          )
          .map((c) => c.id),
      ]);
      return livePendingQueue.filter((item) => ownItemIds.has(item.id)).slice(0, 5);
    }
    if (activeRole === UserRole.MANAGER) {
      return livePendingQueue.filter(
        (item) => managedDeptNames.has(item.department) || department === item.department
      );
    }
    if (department === 'all') return livePendingQueue;
    return livePendingQueue.filter((item) => item.department === department);
  }, [
    livePendingQueue,
    liveDepartments,
    liveLeaveRequests,
    liveExpenseClaims,
    activeRole,
    department,
    userProfile,
    selfIdentity,
  ]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    window.setTimeout(() => {
      setIsRefreshing(false);
      showToast({
        variant: 'info',
        title: 'Dashboard metrics refreshed',
        description: `Synchronized live workspace data for ${
          department === 'all' ? 'all departments' : department
        }.`,
      });
    }, 350);
  };

  const handleConfirmDecision = async () => {
    if (!dialogState.item || !userProfile || !canManageActions) return;
    const { item, decision } = dialogState;
    const matchedLiveLeave = liveLeaveRequests.find((r) => r.id === item.id);
    const matchedLiveExpense = liveExpenseClaims.find((c) => c.id === item.id);
    setDialogState({ open: false, item: null, decision: 'approve' });

    if (matchedLiveExpense) {
      const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
      const isHRAdminReal =
        userProfile.role === UserRole.SUPER_ADMIN || userProfile.role === UserRole.HR_ADMIN;
      try {
        if (matchedLiveExpense.status === 'pending_manager' && !isHRAdminReal) {
          await reviewExpenseAsManager({
            companyId,
            claim: matchedLiveExpense,
            decision: decision === 'approve' ? 'pending_hr' : 'rejected',
            rejectionReason:
              decision === 'reject' ? 'Declined during manager dashboard review.' : '',
            actor: userProfile,
          });
        } else {
          await reviewExpenseAsHR({
            companyId,
            claim: matchedLiveExpense,
            decision: decision === 'approve' ? 'approved' : 'rejected',
            rejectionReason:
              decision === 'reject' ? 'Declined during HR dashboard review.' : '',
            actor: userProfile,
          });
        }
        showToast({
          variant: decision === 'approve' ? 'success' : 'warning',
          title:
            decision === 'approve'
              ? `Approved ${item.requestType}`
              : `Rejected ${item.requestType}`,
          description: `${item.employeeName} (${item.employeeId}) · ${item.period}`,
        });
      } catch (err) {
        showToast({
          variant: 'error',
          title: 'Expense review blocked',
          description: err instanceof Error ? err.message : 'Insufficient permissions.',
        });
      }
      return;
    }

    if (matchedLiveLeave) {
      const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
      const isHRAdminReal =
        userProfile.role === UserRole.SUPER_ADMIN || userProfile.role === UserRole.HR_ADMIN;
      try {
        if (matchedLiveLeave.status === 'pending_manager' && !isHRAdminReal) {
          await reviewLeaveAsManager({
            companyId,
            request: matchedLiveLeave,
            decision: decision === 'approve' ? 'pending_hr' : 'rejected',
            rejectionReason:
              decision === 'reject' ? 'Declined during manager dashboard review.' : '',
            actor: userProfile,
          });
        } else {
          await reviewLeaveAsHR({
            companyId,
            request: matchedLiveLeave,
            decision: decision === 'approve' ? 'approved' : 'rejected',
            rejectionReason:
              decision === 'reject' ? 'Declined during HR dashboard review.' : '',
            actor: userProfile,
          });
        }
        showToast({
          variant: decision === 'approve' ? 'success' : 'warning',
          title:
            decision === 'approve'
              ? `Approved ${item.requestType}`
              : `Rejected ${item.requestType}`,
          description: `${item.employeeName} (${item.employeeId}) · ${item.period}`,
        });
      } catch (err) {
        showToast({
          variant: 'error',
          title: 'Leave review blocked',
          description: err instanceof Error ? err.message : 'Insufficient permissions.',
        });
      }
    }
  };

  const handleClockToggle = () => {
    if (!userProfile || !selfIdentity || !canManageActions) return;
    if (todaySelfRecord?.clockOutTime) {
      onNavigateModule(ModuleId.ATTENDANCE);
      return;
    }
    if (todaySelfRecord && !todaySelfRecord.clockOutTime) {
      setFaceVerifyAction('clock_out');
    } else {
      setFaceVerifyAction('clock_in');
    }
  };

  const handleBreakToggle = () => {
    if (!userProfile || !todaySelfRecord || todaySelfRecord.clockOutTime || !canManageActions) return;
    if (
      todaySelfRecord.status !== 'on_break' &&
      Array.isArray(todaySelfRecord.breakLogs) &&
      todaySelfRecord.breakLogs.length >= 12
    ) {
      showToast({
        variant: 'warning',
        title: 'Daily break limit reached',
        description: 'Maximum of 12 breaks per daily attendance shift reached.',
      });
      return;
    }
    setFaceVerifyAction(todaySelfRecord.status === 'on_break' ? 'break_out' : 'break_in');
  };

  const handleFaceVerifiedClockAction = async (proof: VerifiedAttendanceBiometricProof) => {
    if (!userProfile || !selfIdentity || !faceVerifyAction || !canManageActions) return;
    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    const currentAction = faceVerifyAction;
    setClockBusy(true);
    try {
      if (currentAction === 'clock_out' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        await clockOutEmployee(companyId, todaySelfRecord, companySettings, userProfile, proof);
        showToast({
          variant: 'success',
          title: 'Clocked out · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match · Working hours calculated.`,
        });
      } else if (currentAction === 'break_in' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        await startAttendanceBreak(companyId, todaySelfRecord, userProfile, proof);
        showToast({
          variant: 'info',
          title: 'Break started · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match · Break timer running.`,
        });
      } else if (currentAction === 'break_out' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        await endAttendanceBreak(companyId, todaySelfRecord, userProfile, proof);
        showToast({
          variant: 'info',
          title: 'Break ended · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match · Work timer resumed.`,
        });
      } else if (currentAction === 'clock_in') {
        const schedule = resolveEmployeeShiftSchedule(
          selfIdentity,
          liveShiftAssignments,
          company
        );
        await clockInEmployee({
          companyId,
          target: selfIdentity,
          schedule,
          lateGraceMinutes: companySettings?.lateGraceMinutes ?? 15,
          actor: userProfile,
          faceVerification: proof,
        });
        showToast({
          variant: 'success',
          title: 'Clocked in · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match · Shift: ${schedule.shiftName}`,
        });
      }
      setFaceVerifyAction(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Attendance action blocked',
        description: err instanceof Error ? err.message : 'Unable to update attendance.',
      });
    } finally {
      setClockBusy(false);
    }
  };

  const pendingColumns: TableColumn<PendingActionItem>[] = [
    {
      key: 'employeeId',
      header: 'Employee ID',
      sortable: true,
      sortValue: (r) => r.employeeId,
      render: (r) => (
        <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums">
          {r.employeeId}
        </span>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      sortValue: (r) => r.employeeName,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{r.department}</p>
        </div>
      ),
    },
    {
      key: 'requestType',
      header: 'Request Type',
      sortable: true,
      sortValue: (r) => r.requestType,
      render: (r) => (
        <span className="text-slate-800 dark:text-slate-200">{r.requestType}</span>
      ),
    },
    {
      key: 'period',
      header: 'Period / Amount',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {r.period}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Queue Stage',
      render: (r) => (
        <span
          className={`font-medium ${
            r.status === 'Flagged'
              ? 'text-red-600 dark:text-red-400'
              : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          {r.status}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (r) =>
        !canManageActions ? (
          <span className="text-xs text-slate-500 dark:text-slate-400">Submitted {r.submittedAt}</span>
        ) : (
          <div className="inline-flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() =>
                setDialogState({ open: true, item: r, decision: 'approve' })
              }
              aria-label={`Approve ${r.employeeName}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Approve</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setDialogState({ open: true, item: r, decision: 'reject' })
              }
              aria-label={`Reject ${r.employeeName}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Reject</span>
            </button>
          </div>
        ),
    },
  ];

  const birthdays = dashboard.milestones.filter((m) => m.type === 'birthday');
  const anniversaries = dashboard.milestones.filter((m) => m.type === 'anniversary');
  const firstName = userProfile?.displayName?.split(' ')[0] || 'User';

  return (
    <div className="space-y-6">
      {/* Workspace Filter & Context Bar */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {isEmployeeSelfService
              ? `Welcome back, ${firstName}`
              : 'Workforce Operations Overview'}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {roleProfile.scopeSummary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
          {isEmployeeSelfService && canManageActions ? (
            <>
              {clockedIn && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    clockBusy ||
                    (todaySelfRecord?.status !== 'on_break' &&
                      (todaySelfRecord?.breakLogs?.length ?? 0) >= 12)
                  }
                  leftIcon={<Coffee className="h-3.5 w-3.5" />}
                  onClick={handleBreakToggle}
                >
                  {todaySelfRecord?.status === 'on_break'
                    ? `Face Verify & End Break${
                        (todaySelfRecord?.breakLogs?.length ?? 0) > 1
                          ? ` #${todaySelfRecord?.breakLogs?.length}`
                          : ''
                      }`
                    : (todaySelfRecord?.breakLogs?.length ?? 0) > 0
                    ? `Face Verify & Start Break #${(todaySelfRecord?.breakLogs?.length ?? 0) + 1}`
                    : 'Face Verify & Start Break'}
                </Button>
              )}
              <Button
                variant={clockedIn ? 'secondary' : 'primary'}
                size="sm"
                disabled={clockBusy}
                leftIcon={
                  todaySelfRecord?.clockOutTime ? (
                    <Clock className="h-3.5 w-3.5" />
                  ) : (
                    <ScanFace className="h-3.5 w-3.5" />
                  )
                }
                onClick={handleClockToggle}
              >
                {clockBusy
                  ? 'Updating...'
                  : todaySelfRecord?.clockOutTime
                  ? 'View Today Log'
                  : clockedIn
                  ? 'Face Verify & Clock Out'
                  : 'Face Verify & Clock In'}
              </Button>
            </>
          ) : null}

          {activeRole !== UserRole.MANAGER && activeRole !== UserRole.EMPLOYEE && (
            <select
              aria-label="Filter dashboard by department"
              value={department}
              onChange={(e) => setDepartment(e.target.value as DepartmentFilter)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-2 focus:outline-navy-600 cursor-pointer"
            >
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept === 'all' ? 'All Departments' : dept}
                </option>
              ))}
            </select>
          )}

          <div
            role="group"
            aria-label="Date range filter"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5"
          >
            {DATE_RANGES.map((range) => {
              const active = dateRange === range.id;
              return (
                <button
                  key={range.id}
                  type="button"
                  onClick={() => setDateRange(range.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {range.label}
                </button>
              );
            })}
          </div>

          <Button
            variant="secondary"
            size="sm"
            leftIcon={
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
            }
            onClick={handleRefresh}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Total Employees"
          value={dashboard.metrics.totalEmployees}
          secondaryLabel={`${dashboard.metrics.activeEmployees} Active · ${dashboard.metrics.inactiveEmployees} Inactive`}
          icon={<Users className="h-4 w-4" />}
          onClick={() => onNavigateModule(ModuleId.EMPLOYEES)}
        />
        <StatCard
          label="Active / Inactive"
          value={`${dashboard.metrics.activeEmployees} / ${dashboard.metrics.inactiveEmployees}`}
          trend={
            dashboard.metrics.totalEmployees > 0
              ? `${Math.round(
                  (dashboard.metrics.activeEmployees / dashboard.metrics.totalEmployees) * 100
                )}% active`
              : '0% active'
          }
          trendTone={dashboard.metrics.activeEmployees > 0 ? 'positive' : 'neutral'}
          secondaryLabel="Across live employee roster"
          icon={<UserCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Present / Absent Today"
          value={`${dashboard.metrics.presentToday} / ${dashboard.metrics.absentToday}`}
          trend={`${dashboard.metrics.attendanceRate}% present`}
          trendTone={dashboard.metrics.attendanceRate > 0 ? 'positive' : 'neutral'}
          secondaryLabel="Verified via shift check-ins"
          icon={<CalendarCheck2 className="h-4 w-4" />}
          onClick={() => onNavigateModule(ModuleId.ATTENDANCE)}
        />
        <StatCard
          label="On Leave / Late Arrivals"
          value={`${dashboard.metrics.onLeave} / ${dashboard.metrics.lateArrivals}`}
          trend={
            dashboard.metrics.lateArrivals > 10 ? 'Needs review' : 'Within threshold'
          }
          trendTone={dashboard.metrics.lateArrivals > 10 ? 'negative' : 'neutral'}
          secondaryLabel="Approved leave & grace-window exceptions"
          icon={<Clock className="h-4 w-4" />}
          onClick={() => onNavigateModule(ModuleId.ATTENDANCE)}
        />
        <StatCard
          label="Pending Leaves · Depts"
          value={`${dashboard.metrics.pendingLeaveRequests} · ${dashboard.metrics.totalDepartments}`}
          secondaryLabel={`${dashboard.metrics.pendingLeaveRequests} awaiting approval · ${dashboard.metrics.totalDepartments} units`}
          icon={<Building2 className="h-4 w-4" />}
          onClick={() => onNavigateModule(ModuleId.LEAVE)}
        />
      </div>

      {/* Interactive Recharts Grid */}
      <DashboardCharts
        activeRole={activeRole}
        monthlyAttendance={dashboard.monthlyAttendance}
        departmentDistribution={dashboard.departmentDistribution}
        leaveStatistics={dashboard.leaveStatistics}
        joiningTrends={dashboard.joiningTrends}
        attendanceComparison={dashboard.attendanceComparison}
        payrollExpenses={dashboard.payrollExpenses}
      />

      {/* Bottom Row: Pending Queue + Upcoming Birthdays & Work Anniversaries */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="xl:col-span-2 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pending Requests & Exceptions
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Leave applications, attendance corrections, and expense approvals
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onNavigateModule(ModuleId.LEAVE)}
            >
              Open Leave Queue
            </Button>
          </div>

          <DataTable
            columns={pendingColumns}
            data={visiblePending}
            rowKey={(r) => r.id}
            loading={isRefreshing}
            emptyTitle="No pending requests"
            emptyDescription="Leave applications and expense claims awaiting approval will appear here."
          />
        </div>

        {/* Upcoming Birthdays & Work Anniversaries */}
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Cake className="h-4 w-4 text-navy-700 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Upcoming Birthdays
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {birthdays.length}
              </span>
            </div>

            {birthdays.length === 0 ? (
              <p className="py-5 text-xs text-slate-500 dark:text-slate-400">
                No upcoming birthdays in this filter scope.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {birthdays.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={item.avatarUrl} name={item.name} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.department}
                        </p>
                      </div>
                    </div>
                    {canManageActions ? (
                      <button
                        type="button"
                        onClick={() =>
                          showToast({
                            variant: 'info',
                            title: `Reminder scheduled for ${item.name}`,
                            description: `Birthday celebration alert queued for ${item.dateLabel}.`,
                          })
                        }
                        className="text-xs font-mono tabular-nums font-medium text-navy-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {item.dateLabel}
                      </button>
                    ) : (
                      <span className="text-xs font-mono tabular-nums font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                        {item.dateLabel}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-navy-700 dark:text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Upcoming Work Anniversaries
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {anniversaries.length}
              </span>
            </div>

            {anniversaries.length === 0 ? (
              <p className="py-5 text-xs text-slate-500 dark:text-slate-400">
                No upcoming work anniversaries in this filter scope.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {anniversaries.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={item.avatarUrl} name={item.name} size="sm" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.detailLabel} · {item.department}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                      {item.dateLabel}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Confirmation Dialog for Queue Actions */}
      <ConfirmDialog
        open={dialogState.open}
        title={
          dialogState.decision === 'approve'
            ? `Approve ${dialogState.item?.requestType ?? 'Request'}?`
            : `Reject ${dialogState.item?.requestType ?? 'Request'}?`
        }
        description={
          dialogState.item
            ? `${dialogState.item.employeeName} (${dialogState.item.employeeId}) — ${dialogState.item.period}.`
            : ''
        }
        confirmLabel={dialogState.decision === 'approve' ? 'Approve Request' : 'Reject Request'}
        variant={dialogState.decision === 'reject' ? 'danger' : 'primary'}
        onConfirm={() => void handleConfirmDecision()}
        onCancel={() => setDialogState({ open: false, item: null, decision: 'approve' })}
      />

      {userProfile && canManageActions && (
        <FaceVerificationModal
          open={Boolean(faceVerifyAction)}
          actionType={faceVerifyAction ?? 'clock_in'}
          companyId={userProfile.companyId || DEFAULT_COMPANY_ID}
          target={selfIdentity}
          actor={userProfile}
          preloadedProfile={selfFaceProfile}
          activeSession={todaySelfRecord}
          onClose={() => setFaceVerifyAction(null)}
          onVerified={handleFaceVerifiedClockAction}
          onOutOfZoneSubmitted={() => {
            showToast({
              variant: 'success',
              title: 'Out-of-Zone Clock-Out requested',
              description: 'Submitted with live selfie & GPS proof for Admin approval.',
            });
            onNavigateModule(ModuleId.ATTENDANCE);
          }}
        />
      )}
    </div>
  );
}
