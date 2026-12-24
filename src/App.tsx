/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from './components/auth/ErrorBoundary';
import { SignInView } from './components/auth/SignInView';
import { DashboardView } from './components/dashboard/DashboardView';
import { DocumentsView } from './components/documents/DocumentsView';
import { ExpensesView } from './components/expenses/ExpensesView';
import { PerformanceView } from './components/growth/PerformanceView';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { LeaveManagementView } from './components/leave/LeaveManagementView';
import { ModulePlaceholderView } from './components/modules/ModulePlaceholderView';
import { CelebrationPopupModal } from './components/notifications/CelebrationPopupModal';
import { NotificationsView } from './components/notifications/NotificationsView';
import { PayrollView } from './components/payroll/PayrollView';
import { ReportsView } from './components/reports/ReportsView';
import { SettingsView } from './components/settings/SettingsView';
import { AttendanceView } from './components/time/AttendanceView';
import { OfficeProximityMonitor } from './components/time/OfficeProximityMonitor';
import { ShiftsView } from './components/time/ShiftsView';
import { TimesheetsView } from './components/time/TimesheetsView';
import { DepartmentsView } from './components/workforce/DepartmentsView';
import { DesignationsView } from './components/workforce/DesignationsView';
import { EmployeesView } from './components/workforce/EmployeesView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider, useToast } from './context/ToastContext';
import { NAVIGATION_ITEMS, ROLE_PROFILES } from './data/navigation';
import {
  FirestoreEmployeeDocument,
  FirestoreExpenseClaim,
  FirestoreHrLetterRecord,
  FirestorePerformanceGoal,
  FirestorePerformanceReview,
  subscribeEmployeeDocuments,
  subscribeExpenseClaims,
  subscribeHrLetters,
  subscribePerformanceGoals,
  subscribePerformanceReviews,
} from './services/growthDocsFirestore';
import { DEFAULT_COMPANY_ID, purgeKnownDemoRecords } from './services/hrmsFirestore';
import {
  createNotificationItem,
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreLeaveType,
  FirestoreNotificationItem,
  subscribeHolidays,
  subscribeLeaveRequests,
  subscribeLeaveTypes,
  subscribeNotifications,
} from './services/leaveNotificationsFirestore';
import {
  FirestorePayrollRun,
  FirestorePayslipRecord,
  FirestoreSalaryAdvance,
  FirestoreSalaryStructure,
  subscribePayrollRuns,
  subscribePayslips,
  subscribeSalaryAdvances,
  subscribeSalaryStructures,
} from './services/payrollFirestore';
import {
  autoCloseStaleAttendanceSessions,
  FirestoreAttendanceCorrection,
  FirestoreAttendanceRecord,
  FirestoreShiftAssignment,
  FirestoreShiftTemplate,
  FirestoreTimesheetEntry,
  getTodayIsoDate,
  subscribeAttendanceCorrections,
  subscribeAttendanceRecords,
  subscribeShiftAssignments,
  subscribeShifts,
  subscribeTimesheets,
} from './services/timeAttendanceFirestore';
import {
  FirestoreFaceProfile,
  subscribeFaceProfiles,
} from './services/faceVerificationFirestore';
import {
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
  subscribeDepartments,
  subscribeDesignations,
  subscribeEmployees,
} from './services/workforceFirestore';
import {
  formatCelebrationDateLabel,
  getTodayCelebrations,
  TodayCelebration,
} from './utils/celebrations';
import {
  fetchSupabaseSyncStatus,
  syncWorkspaceToSupabase,
  type SupabaseWorkspaceSyncInput,
} from './services/supabaseSync';
import { ModuleId, UserRole } from './types/hrms';

function getItemVersionStamp(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const rec = item as Record<string, unknown>;
  const id = String(rec.id ?? '');
  const updated = rec.updatedAt as { toMillis?: () => number; seconds?: number } | string | undefined;
  let stamp = '';
  if (updated && typeof updated === 'object') {
    if (typeof updated.toMillis === 'function') {
      stamp = String(updated.toMillis());
    } else if (typeof updated.seconds === 'number') {
      stamp = String(updated.seconds);
    }
  } else if (typeof updated === 'string') {
    stamp = updated;
  }
  const extra = [
    rec.status,
    rec.totalNetPay,
    rec.totalGross,
    rec.employeeCount,
    rec.netPay,
    rec.amount,
    rec.hoursWorked,
    rec.clockOutTime,
    rec.otStatus,
    rec.progressPct,
  ]
    .filter((v) => v !== undefined && v !== null)
    .join(':');
  return `${id}|${stamp}|${extra}`;
}

function buildSupabaseSyncSignature(input: SupabaseWorkspaceSyncInput): string {
  const companyStamp = input.company ? getItemVersionStamp(input.company) : 'none';
  const sections = [
    input.companyId,
    companyStamp,
    input.departments.map(getItemVersionStamp).join(','),
    input.designations.map(getItemVersionStamp).join(','),
    input.employees.map(getItemVersionStamp).join(','),
    input.attendanceRecords.map(getItemVersionStamp).join(','),
    input.attendanceCorrections.map(getItemVersionStamp).join(','),
    input.timesheets.map(getItemVersionStamp).join(','),
    input.leaveTypes.map(getItemVersionStamp).join(','),
    input.leaveRequests.map(getItemVersionStamp).join(','),
    input.holidays.map(getItemVersionStamp).join(','),
    input.salaryStructures.map(getItemVersionStamp).join(','),
    input.payrollRuns.map(getItemVersionStamp).join(','),
    input.payslips.map(getItemVersionStamp).join(','),
    input.salaryAdvances.map(getItemVersionStamp).join(','),
    input.expenseClaims.map(getItemVersionStamp).join(','),
    input.performanceGoals.map(getItemVersionStamp).join(','),
    input.performanceReviews.map(getItemVersionStamp).join(','),
    input.hrLetters.map(getItemVersionStamp).join(','),
    (input.employeeDocuments ?? []).map(getItemVersionStamp).join(','),
  ];
  return sections.join('||');
}

function PeopleNestWorkspace() {
  const { showToast } = useToast();
  const {
    firebaseUser,
    userProfile,
    company,
    authLoading,
    effectiveRole,
    setPreviewRole,
  } = useAuth();

  const [activeModule, setActiveModule] = useState<ModuleId>(ModuleId.DASHBOARD);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [departments, setDepartments] = useState<FirestoreDepartment[]>([]);
  const [designations, setDesignations] = useState<FirestoreDesignation[]>([]);
  const [employees, setEmployees] = useState<FirestoreEmployee[]>([]);
  const [workforceLoading, setWorkforceLoading] = useState(false);

  const [shifts, setShifts] = useState<FirestoreShiftTemplate[]>([]);
  const [shiftAssignments, setShiftAssignments] = useState<FirestoreShiftAssignment[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<FirestoreAttendanceRecord[]>([]);
  const [attendanceCorrections, setAttendanceCorrections] = useState<
    FirestoreAttendanceCorrection[]
  >([]);
  const [timesheets, setTimesheets] = useState<FirestoreTimesheetEntry[]>([]);
  const [faceProfiles, setFaceProfiles] = useState<FirestoreFaceProfile[]>([]);
  const [timeLoading, setTimeLoading] = useState(false);

  const [leaveTypes, setLeaveTypes] = useState<FirestoreLeaveType[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<FirestoreLeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<FirestoreHoliday[]>([]);
  const [notifications, setNotifications] = useState<FirestoreNotificationItem[]>([]);
  const [leaveLoading, setLeaveLoading] = useState(false);

  const [salaryStructures, setSalaryStructures] = useState<FirestoreSalaryStructure[]>([]);
  const [payrollRuns, setPayrollRuns] = useState<FirestorePayrollRun[]>([]);
  const [payslips, setPayslips] = useState<FirestorePayslipRecord[]>([]);
  const [salaryAdvances, setSalaryAdvances] = useState<FirestoreSalaryAdvance[]>([]);
  const [payrollLoading, setPayrollLoading] = useState(false);

  const [performanceGoals, setPerformanceGoals] = useState<FirestorePerformanceGoal[]>([]);
  const [performanceReviews, setPerformanceReviews] = useState<FirestorePerformanceReview[]>([]);
  const [expenseClaims, setExpenseClaims] = useState<FirestoreExpenseClaim[]>([]);
  const [employeeDocuments, setEmployeeDocuments] = useState<FirestoreEmployeeDocument[]>([]);
  const [hrLetters, setHrLetters] = useState<FirestoreHrLetterRecord[]>([]);
  const [growthDocsLoading, setGrowthDocsLoading] = useState(false);

  const [celebrationModalOpen, setCelebrationModalOpen] = useState(false);
  const [sentWishIds, setSentWishIds] = useState<Record<string, boolean>>({});
  const [sendingWishId, setSendingWishId] = useState<string | null>(null);

  const purgedDemoUidRef = useRef<string | null>(null);
  const processedAutoCloseIdsRef = useRef<Set<string>>(new Set());
  const supabaseStatusCacheRef = useRef<{
    uid: string;
    ready: boolean;
    checkedAt: number;
  } | null>(null);
  const lastSupabaseSignatureRef = useRef<string>('');
  const supabaseSyncInFlightRef = useRef(false);
  const supabaseSyncPendingRef = useRef(false);

  useEffect(() => {
    const currentNav = NAVIGATION_ITEMS.find((item) => item.id === activeModule);
    if (currentNav && !currentNav.allowedRoles.includes(effectiveRole)) {
      setActiveModule(ModuleId.DASHBOARD);
    }
  }, [effectiveRole, activeModule]);

  useEffect(() => {
    if (!userProfile || userProfile.role !== UserRole.SUPER_ADMIN) return;
    if (purgedDemoUidRef.current === userProfile.uid) return;
    purgedDemoUidRef.current = userProfile.uid;

    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    purgeKnownDemoRecords(companyId, userProfile).catch(() => {
      // Allows retry on next mount if transient error prevented completion
    });
  }, [userProfile]);

  useEffect(() => {
    if (!userProfile) {
      setDepartments([]);
      setDesignations([]);
      setEmployees([]);
      setShifts([]);
      setShiftAssignments([]);
      setAttendanceRecords([]);
      setAttendanceCorrections([]);
      setTimesheets([]);
      setFaceProfiles([]);
      setLeaveTypes([]);
      setLeaveRequests([]);
      setHolidays([]);
      setNotifications([]);
      setSalaryStructures([]);
      setPayrollRuns([]);
      setPayslips([]);
      setSalaryAdvances([]);
      setPerformanceGoals([]);
      setPerformanceReviews([]);
      setExpenseClaims([]);
      setEmployeeDocuments([]);
      setHrLetters([]);
      return;
    }

    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    setWorkforceLoading(true);
    setTimeLoading(true);
    setLeaveLoading(true);
    setPayrollLoading(true);
    setGrowthDocsLoading(true);
    const unsubs: (() => void)[] = [];

    unsubs.push(
      subscribeEmployees(
        companyId,
        userProfile,
        (items) => {
          setEmployees(items);
          setWorkforceLoading(false);
        },
        () => setWorkforceLoading(false)
      )
    );

    if (
      userProfile.role === UserRole.SUPER_ADMIN ||
      userProfile.role === UserRole.HR_ADMIN ||
      userProfile.role === UserRole.MANAGER
    ) {
      unsubs.push(
        subscribeDepartments(
          companyId,
          userProfile,
          setDepartments,
          () => {}
        )
      );
      unsubs.push(
        subscribeShifts(
          companyId,
          userProfile,
          setShifts,
          () => {}
        )
      );
    } else {
      setDepartments([]);
      setShifts([]);
    }

    if (userProfile.role === UserRole.SUPER_ADMIN || userProfile.role === UserRole.HR_ADMIN) {
      unsubs.push(
        subscribeDesignations(
          companyId,
          userProfile,
          setDesignations,
          () => {}
        )
      );
    } else {
      setDesignations([]);
    }

    unsubs.push(
      subscribeShiftAssignments(
        companyId,
        userProfile,
        setShiftAssignments,
        () => {}
      )
    );

    unsubs.push(
      subscribeAttendanceRecords(
        companyId,
        userProfile,
        (items) => {
          setAttendanceRecords(items);
          setTimeLoading(false);
        },
        () => setTimeLoading(false)
      )
    );

    unsubs.push(
      subscribeAttendanceCorrections(
        companyId,
        userProfile,
        setAttendanceCorrections,
        () => {}
      )
    );

    unsubs.push(
      subscribeTimesheets(
        companyId,
        userProfile,
        setTimesheets,
        () => {}
      )
    );

    unsubs.push(
      subscribeFaceProfiles(
        companyId,
        userProfile,
        setFaceProfiles,
        () => {}
      )
    );

    unsubs.push(
      subscribeLeaveTypes(
        companyId,
        setLeaveTypes,
        () => {}
      )
    );

    unsubs.push(
      subscribeHolidays(
        companyId,
        setHolidays,
        () => {}
      )
    );

    unsubs.push(
      subscribeLeaveRequests(
        companyId,
        userProfile,
        (items) => {
          setLeaveRequests(items);
          setLeaveLoading(false);
        },
        () => setLeaveLoading(false)
      )
    );

    unsubs.push(
      subscribeNotifications(
        companyId,
        userProfile,
        setNotifications,
        () => {}
      )
    );

    unsubs.push(
      subscribePayslips(
        companyId,
        userProfile,
        (items) => {
          setPayslips(items);
          setPayrollLoading(false);
        },
        () => setPayrollLoading(false)
      )
    );

    if (userProfile.role === UserRole.SUPER_ADMIN || userProfile.role === UserRole.HR_ADMIN) {
      unsubs.push(
        subscribeSalaryStructures(
          companyId,
          userProfile,
          setSalaryStructures,
          () => {}
        )
      );
      unsubs.push(
        subscribePayrollRuns(
          companyId,
          userProfile,
          setPayrollRuns,
          () => {}
        )
      );
      unsubs.push(
        subscribeSalaryAdvances(
          companyId,
          userProfile,
          setSalaryAdvances,
          () => {}
        )
      );
    } else {
      setSalaryStructures([]);
      setPayrollRuns([]);
      setSalaryAdvances([]);
    }

    unsubs.push(
      subscribePerformanceGoals(
        companyId,
        userProfile,
        (items) => {
          setPerformanceGoals(items);
          setGrowthDocsLoading(false);
        },
        () => setGrowthDocsLoading(false)
      )
    );

    unsubs.push(
      subscribePerformanceReviews(
        companyId,
        userProfile,
        setPerformanceReviews,
        () => {}
      )
    );

    unsubs.push(
      subscribeExpenseClaims(
        companyId,
        userProfile,
        setExpenseClaims,
        () => {}
      )
    );

    unsubs.push(
      subscribeEmployeeDocuments(
        companyId,
        userProfile,
        setEmployeeDocuments,
        () => {}
      )
    );

    unsubs.push(
      subscribeHrLetters(
        companyId,
        userProfile,
        setHrLetters,
        () => {}
      )
    );

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [userProfile]);

  useEffect(() => {
    processedAutoCloseIdsRef.current.clear();
  }, [userProfile?.uid]);

  useEffect(() => {
    if (
      !userProfile ||
      (userProfile.role !== UserRole.SUPER_ADMIN && userProfile.role !== UserRole.HR_ADMIN) ||
      timeLoading ||
      attendanceRecords.length === 0
    ) {
      return;
    }

    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    let cancelled = false;

    const runSafetyNet = async () => {
      const closedCount = await autoCloseStaleAttendanceSessions({
        companyId,
        records: attendanceRecords,
        actor: userProfile,
        processedIds: processedAutoCloseIdsRef.current,
      });
      if (!cancelled && closedCount > 0) {
        showToast({
          variant: 'info',
          title: `Midnight safety net auto-closed ${closedCount} stale ${
            closedCount === 1 ? 'session' : 'sessions'
          }`,
          description: 'Closed at scheduled shift end with 0 OT and flagged for HR review.',
        });
      }
    };

    void runSafetyNet();
    const timer = window.setInterval(() => {
      void runSafetyNet();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [userProfile, timeLoading, attendanceRecords, showToast]);

  useEffect(() => {
    lastSupabaseSignatureRef.current = '';
    supabaseStatusCacheRef.current = null;
  }, [userProfile?.uid]);

  useEffect(() => {
    if (
      !userProfile ||
      (userProfile.role !== UserRole.SUPER_ADMIN && userProfile.role !== UserRole.HR_ADMIN)
    ) {
      return;
    }
    if (
      workforceLoading ||
      timeLoading ||
      leaveLoading ||
      payrollLoading ||
      growthDocsLoading
    ) {
      return;
    }

    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    const payload: SupabaseWorkspaceSyncInput = {
      companyId,
      company,
      departments,
      designations,
      employees,
      attendanceRecords,
      attendanceCorrections,
      timesheets,
      leaveTypes,
      leaveRequests,
      holidays,
      salaryStructures,
      payrollRuns,
      payslips,
      salaryAdvances,
      expenseClaims,
      performanceGoals,
      performanceReviews,
      hrLetters,
      employeeDocuments,
    };

    const nextSignature = buildSupabaseSyncSignature(payload);
    if (nextSignature === lastSupabaseSignatureRef.current) {
      return;
    }

    let cancelled = false;

    const executeAutoSync = async () => {
      if (cancelled) return;
      if (supabaseSyncInFlightRef.current) {
        supabaseSyncPendingRef.current = true;
        return;
      }

      supabaseSyncInFlightRef.current = true;
      try {
        const cached = supabaseStatusCacheRef.current;
        const needsProbe =
          !cached ||
          cached.uid !== userProfile.uid ||
          (!cached.ready && Date.now() - cached.checkedAt > 30_000);

        if (needsProbe) {
          const status = await fetchSupabaseSyncStatus();
          if (cancelled) return;
          supabaseStatusCacheRef.current = {
            uid: userProfile.uid,
            ready: Boolean(status.configured && status.tablesReady),
            checkedAt: Date.now(),
          };
        }

        if (!supabaseStatusCacheRef.current?.ready) {
          return;
        }

        await syncWorkspaceToSupabase(payload);
        if (!cancelled) {
          lastSupabaseSignatureRef.current = nextSignature;
        }
      } catch {
        // Silent background sync: explicit diagnostics are available in Settings > Supabase Sync
      } finally {
        supabaseSyncInFlightRef.current = false;
        if (!cancelled && supabaseSyncPendingRef.current) {
          supabaseSyncPendingRef.current = false;
          window.setTimeout(() => {
            if (!cancelled) void executeAutoSync();
          }, 1200);
        }
      }
    };

    const timer = window.setTimeout(() => {
      void executeAutoSync();
    }, 1800);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    userProfile,
    company,
    workforceLoading,
    timeLoading,
    leaveLoading,
    payrollLoading,
    growthDocsLoading,
    departments,
    designations,
    employees,
    attendanceRecords,
    attendanceCorrections,
    timesheets,
    leaveTypes,
    leaveRequests,
    holidays,
    salaryStructures,
    payrollRuns,
    payslips,
    salaryAdvances,
    expenseClaims,
    performanceGoals,
    performanceReviews,
    hrLetters,
    employeeDocuments,
  ]);

  const todayIso = getTodayIsoDate();
  const todayCelebrations = useMemo(
    () => getTodayCelebrations(employees, todayIso),
    [employees, todayIso]
  );

  useEffect(() => {
    if (!userProfile || workforceLoading || todayCelebrations.length === 0) return;

    const storageKey = `peoplenest_celebrations_seen_${userProfile.uid}_${todayIso}`;
    let seenIds: string[] = [];
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          seenIds = parsed.filter((v): v is string => typeof v === 'string');
        }
      }
    } catch {
      seenIds = [];
    }

    const seenSet = new Set(seenIds);
    const unseen = todayCelebrations.filter((c) => !seenSet.has(c.id));
    if (unseen.length === 0) return;

    try {
      const merged = Array.from(new Set([...seenIds, ...todayCelebrations.map((c) => c.id)]));
      window.localStorage.setItem(storageKey, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors
    }

    setCelebrationModalOpen(true);

    if (unseen.length === 1) {
      const item = unseen[0];
      showToast({
        variant: 'info',
        title: `${item.title} — ${item.employee.fullName}`,
        description: item.subtitle,
      });
    } else {
      showToast({
        variant: 'info',
        title: `${unseen.length} Employee Celebrations Today`,
        description: unseen
          .slice(0, 3)
          .map((c) => `${c.employee.fullName} (${c.type === 'birthday' ? 'Birthday' : `${c.years}y Anniversary`})`)
          .join(', '),
      });
    }
  }, [userProfile, workforceLoading, todayCelebrations, todayIso, showToast]);

  const isAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const isAdminEffective =
    effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN;
  const canPerformAdminActions = Boolean(isAdminReal && isAdminEffective);

  const handleSendCelebrationWish = async (item: TodayCelebration) => {
    if (!userProfile || !canPerformAdminActions) return;
    const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
    setSendingWishId(item.id);
    try {
      await createNotificationItem(
        companyId,
        {
          category: 'milestone',
          title: `${item.title}: ${item.employee.fullName}`,
          message: item.wishMessage,
          targetModule: ModuleId.NOTIFICATIONS,
          recipientUid: item.employee.linkedUid || userProfile.uid,
        },
        userProfile
      );
      setSentWishIds((prev) => ({ ...prev, [item.id]: true }));
      showToast({
        variant: 'success',
        title: `Wishes sent to ${item.employee.fullName}`,
        description: item.employee.linkedUid
          ? 'Delivered to their PeopleNest notification inbox.'
          : 'Recorded in your milestone notification inbox.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to send wishes',
        description: err instanceof Error ? err.message : 'Notification dispatch failed.',
      });
    } finally {
      setSendingWishId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-center space-y-2">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-navy-900 dark:border-slate-800 dark:border-t-blue-400" />
          <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Loading PeopleNest workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !userProfile) {
    return <SignInView />;
  }

  const pendingTimeItems =
    attendanceCorrections.filter((c) => c.status === 'pending').length +
    timesheets.filter((t) => t.status === 'submitted' || t.status === 'correction_requested').length;
  const pendingLeaveItems = leaveRequests.filter(
    (r) => r.status === 'pending_manager' || r.status === 'pending_hr'
  ).length;
  const pendingExpenseItems = expenseClaims.filter(
    (c) => c.status === 'pending_manager' || c.status === 'pending_hr'
  ).length;
  const unreadInboxCount = notifications.filter((n) => !n.isRead).length;
  const unreadNotifications =
    unreadInboxCount +
    pendingTimeItems +
    pendingLeaveItems +
    pendingExpenseItems +
    todayCelebrations.length;

  const handleChangePreviewRole = (nextRole: UserRole) => {
    setPreviewRole(nextRole === userProfile.role ? null : nextRole);
    const profile = ROLE_PROFILES[nextRole];
    showToast({
      variant: 'info',
      title: `Previewing ${profile.label} workspace`,
      description: 'Backend security rules continue enforcing your verified account role.',
    });
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeModule={activeModule}
        activeRole={effectiveRole}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileNavOpen}
        unreadNotifications={unreadNotifications}
        onSelectModule={setActiveModule}
        onChangeRole={handleChangePreviewRole}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0">
        <Header
          activeModule={activeModule}
          activeRole={effectiveRole}
          unreadNotifications={unreadNotifications}
          todayCelebrationsCount={todayCelebrations.length}
          onChangePreviewRole={handleChangePreviewRole}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onNavigateNotifications={() => setActiveModule(ModuleId.NOTIFICATIONS)}
          onOpenCelebrations={() => setCelebrationModalOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeModule === ModuleId.DASHBOARD ? (
            <DashboardView
              activeRole={effectiveRole}
              onNavigateModule={setActiveModule}
              liveEmployees={employees}
              liveDepartments={departments}
              liveAttendanceRecords={attendanceRecords}
              liveShiftAssignments={shiftAssignments}
              liveLeaveRequests={leaveRequests}
              liveLeaveTypes={leaveTypes}
              livePayrollRuns={payrollRuns}
              liveExpenseClaims={expenseClaims}
              liveFaceProfiles={faceProfiles}
            />
          ) : activeModule === ModuleId.EMPLOYEES ? (
            <EmployeesView
              employees={employees}
              departments={departments}
              designations={designations}
              faceProfiles={faceProfiles}
              loading={workforceLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.DEPARTMENTS ? (
            <DepartmentsView
              departments={departments}
              designations={designations}
              employees={employees}
              loading={workforceLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.DESIGNATIONS ? (
            <DesignationsView
              designations={designations}
              departments={departments}
              employees={employees}
              loading={workforceLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.ATTENDANCE ? (
            <AttendanceView
              records={attendanceRecords}
              corrections={attendanceCorrections}
              assignments={shiftAssignments}
              employees={employees}
              departments={departments}
              faceProfiles={faceProfiles}
              salaryStructures={salaryStructures}
              loading={timeLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.SHIFTS ? (
            <ShiftsView
              shifts={shifts}
              assignments={shiftAssignments}
              employees={employees}
              departments={departments}
              loading={timeLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.LEAVE ? (
            <LeaveManagementView
              leaveTypes={leaveTypes}
              leaveRequests={leaveRequests}
              holidays={holidays}
              employees={employees}
              departments={departments}
              loading={leaveLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.TIMESHEETS ? (
            <TimesheetsView
              entries={timesheets}
              employees={employees}
              departments={departments}
              loading={timeLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.PAYROLL && isAdminEffective ? (
            <PayrollView
              salaryStructures={salaryStructures}
              payrollRuns={payrollRuns}
              payslips={payslips}
              salaryAdvances={salaryAdvances}
              expenseClaims={expenseClaims}
              employees={employees}
              attendanceRecords={attendanceRecords}
              leaveRequests={leaveRequests}
              holidays={holidays}
              loading={payrollLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.MY_PAYSLIPS ? (
            <PayrollView
              salaryStructures={[]}
              payrollRuns={[]}
              payslips={payslips}
              salaryAdvances={[]}
              expenseClaims={expenseClaims}
              employees={employees}
              attendanceRecords={[]}
              leaveRequests={leaveRequests}
              holidays={holidays}
              loading={payrollLoading}
              effectiveRole={effectiveRole}
              personalPayslipsOnly
            />
          ) : activeModule === ModuleId.PERFORMANCE ? (
            <PerformanceView
              goals={performanceGoals}
              reviews={performanceReviews}
              employees={employees}
              departments={departments}
              loading={growthDocsLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.EXPENSES ? (
            <ExpensesView
              claims={expenseClaims}
              employees={employees}
              departments={departments}
              loading={growthDocsLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.DOCUMENTS ? (
            <DocumentsView
              documents={employeeDocuments}
              hrLetters={hrLetters}
              employees={employees}
              departments={departments}
              salaryStructures={salaryStructures}
              loading={growthDocsLoading}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.REPORTS && isAdminEffective ? (
            <ReportsView
              employees={employees}
              departments={departments}
              designations={designations}
              attendanceRecords={attendanceRecords}
              shiftAssignments={shiftAssignments}
              timesheets={timesheets}
              leaveRequests={leaveRequests}
              leaveTypes={leaveTypes}
              holidays={holidays}
              payslips={payslips}
              expenseClaims={expenseClaims}
              employeeDocuments={employeeDocuments}
              effectiveRole={effectiveRole}
            />
          ) : activeModule === ModuleId.NOTIFICATIONS ? (
            <NotificationsView
              notifications={notifications}
              leaveRequests={leaveRequests}
              holidays={holidays}
              attendanceCorrections={attendanceCorrections}
              timesheets={timesheets}
              employees={employees}
              employeeDocuments={employeeDocuments}
              loading={leaveLoading}
              effectiveRole={effectiveRole}
              onNavigateModule={setActiveModule}
              onOpenCelebrations={() => setCelebrationModalOpen(true)}
            />
          ) : activeModule === ModuleId.SETTINGS ? (
            <SettingsView
              departments={departments}
              designations={designations}
              employees={employees}
              attendanceRecords={attendanceRecords}
              attendanceCorrections={attendanceCorrections}
              timesheets={timesheets}
              leaveTypes={leaveTypes}
              leaveRequests={leaveRequests}
              holidays={holidays}
              salaryStructures={salaryStructures}
              payrollRuns={payrollRuns}
              payslips={payslips}
              salaryAdvances={salaryAdvances}
              expenseClaims={expenseClaims}
              performanceGoals={performanceGoals}
              performanceReviews={performanceReviews}
              hrLetters={hrLetters}
              employeeDocuments={employeeDocuments}
            />
          ) : (
            <ModulePlaceholderView
              moduleId={activeModule}
              activeRole={effectiveRole}
              onReturnDashboard={() => setActiveModule(ModuleId.DASHBOARD)}
            />
          )}
        </main>
      </div>

      <CelebrationPopupModal
        open={celebrationModalOpen}
        celebrations={todayCelebrations}
        todayLabel={formatCelebrationDateLabel(todayIso)}
        sentWishIds={sentWishIds}
        sendingWishId={sendingWishId}
        canSendWish={canPerformAdminActions}
        onSendWish={(item) => void handleSendCelebrationWish(item)}
        onOpenNotifications={() => setActiveModule(ModuleId.NOTIFICATIONS)}
        onClose={() => setCelebrationModalOpen(false)}
      />

      {canPerformAdminActions && (
        <OfficeProximityMonitor
          employees={employees}
          departments={departments}
          attendanceRecords={attendanceRecords}
          shiftAssignments={shiftAssignments}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <PeopleNestWorkspace />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
