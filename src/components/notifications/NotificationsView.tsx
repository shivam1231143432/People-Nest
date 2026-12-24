import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  Award,
  Bell,
  BellRing,
  Cake,
  CalendarDays,
  Check,
  CheckCheck,
  Clock,
  FileWarning,
  Megaphone,
  Plus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { NotificationFormValues, notificationFormSchema } from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreNotificationItem,
  NotificationCategory,
  createNotificationItem,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/leaveNotificationsFirestore';
import {
  FirestoreAttendanceCorrection,
  FirestoreTimesheetEntry,
  getTodayIsoDate,
} from '../../services/timeAttendanceFirestore';
import { FirestoreEmployeeDocument } from '../../services/growthDocsFirestore';
import { FirestoreEmployee } from '../../services/workforceFirestore';
import { getDaysUntilMonthDay, getTodayCelebrations } from '../../utils/celebrations';
import { ModuleId, UserRole } from '../../types/hrms';
import { Button } from '../ui/Button';
import { StatCard } from '../ui/StatCard';

interface NotificationsViewProps {
  notifications: FirestoreNotificationItem[];
  leaveRequests: FirestoreLeaveRequest[];
  holidays: FirestoreHoliday[];
  attendanceCorrections: FirestoreAttendanceCorrection[];
  timesheets: FirestoreTimesheetEntry[];
  employees: FirestoreEmployee[];
  employeeDocuments?: FirestoreEmployeeDocument[];
  loading: boolean;
  effectiveRole: UserRole;
  onNavigateModule: (moduleId: ModuleId) => void;
  onOpenCelebrations?: () => void;
}

interface ActionableRadarItem {
  id: string;
  category: NotificationCategory;
  title: string;
  detail: string;
  dateLabel: string;
  targetModule: ModuleId;
  actionLabel: string;
}

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  leave: 'Leave',
  attendance: 'Attendance',
  milestone: 'Milestone',
  document: 'Document',
  system: 'System',
};

const CATEGORY_TEXT_CLASS: Record<NotificationCategory, string> = {
  leave: 'text-blue-700 dark:text-blue-400',
  attendance: 'text-amber-700 dark:text-amber-400',
  milestone: 'text-emerald-700 dark:text-emerald-400',
  document: 'text-purple-700 dark:text-purple-400',
  system: 'text-slate-700 dark:text-slate-300',
};

export function NotificationsView({
  notifications,
  leaveRequests,
  holidays,
  attendanceCorrections,
  timesheets,
  employees,
  employeeDocuments = [],
  loading,
  effectiveRole,
  onNavigateModule,
  onOpenCelebrations,
}: NotificationsViewProps) {
  const { userProfile, companySettings } = useAuth();
  const { showToast } = useToast();

  const [categoryFilter, setCategoryFilter] = useState<'all' | NotificationCategory>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canBroadcast =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);

  const todayIso = getTodayIsoDate();
  const birthdayWindowDays = Math.max(7, companySettings?.notifyBirthdayDaysBefore ?? 7);
  const docExpiryWindowDays = Math.max(7, companySettings?.notifyDocumentExpiryDaysBefore ?? 30);

  const radarItems = useMemo<ActionableRadarItem[]>(() => {
    const items: ActionableRadarItem[] = [];

    if (effectiveRole !== UserRole.EMPLOYEE) {
      const pendingLeaves = leaveRequests.filter(
        (r) => r.status === 'pending_manager' || r.status === 'pending_hr'
      );
      for (const lv of pendingLeaves.slice(0, 5)) {
        items.push({
          id: `radar-lv-${lv.id}`,
          category: 'leave',
          title: `Leave Approval Needed: ${lv.employeeName}`,
          detail: `${lv.totalDays}d ${lv.leaveTypeName} (${lv.startDate} to ${lv.endDate}) · ${
            lv.status === 'pending_manager' ? 'Stage 1: Manager' : 'Stage 2: HR Final'
          }`,
          dateLabel: lv.startDate,
          targetModule: ModuleId.LEAVE,
          actionLabel: 'Review Leave',
        });
      }

      const pendingCorr = attendanceCorrections.filter((c) => c.status === 'pending');
      for (const corr of pendingCorr.slice(0, 4)) {
        items.push({
          id: `radar-corr-${corr.id}`,
          category: 'attendance',
          title: `Attendance Correction: ${corr.employeeName}`,
          detail: `Requested ${corr.requestedClockIn}–${corr.requestedClockOut} for ${corr.workDate}`,
          dateLabel: corr.workDate,
          targetModule: ModuleId.ATTENDANCE,
          actionLabel: 'Open Attendance',
        });
      }

      const pendingTs = timesheets.filter(
        (t) => t.status === 'submitted' || t.status === 'correction_requested'
      );
      if (pendingTs.length > 0) {
        items.push({
          id: 'radar-ts-queue',
          category: 'attendance',
          title: `${pendingTs.length} Timesheet ${
            pendingTs.length === 1 ? 'Entry' : 'Entries'
          } Awaiting Review`,
          detail: `Submitted or correction-flagged project hours ready for sign-off.`,
          dateLabel: todayIso,
          targetModule: ModuleId.TIMESHEETS,
          actionLabel: 'Open Timesheets',
        });
      }
    }

    // Upcoming milestones from active employees
    for (const emp of employees) {
      if (emp.employmentStatus !== 'active') continue;
      if (emp.birthMonthDay) {
        const res = getDaysUntilMonthDay(emp.birthMonthDay, todayIso);
        if (res !== null && res.days <= birthdayWindowDays) {
          items.push({
            id: `radar-bday-${emp.id}`,
            category: 'milestone',
            title:
              res.days === 0
                ? `Birthday Today: ${emp.fullName}`
                : `Upcoming Birthday: ${emp.fullName}`,
            detail: `${emp.departmentName} · ${
              res.days === 0 ? 'Today' : `In ${res.days} ${res.days === 1 ? 'day' : 'days'}`
            }`,
            dateLabel: emp.birthMonthDay,
            targetModule: ModuleId.EMPLOYEES,
            actionLabel: 'View Profile',
          });
        }
      }
      if (emp.joiningDate && emp.joiningDate.length === 10) {
        const res = getDaysUntilMonthDay(emp.joiningDate.slice(5, 10), todayIso);
        if (res !== null && res.days <= 30) {
          const years = res.occurrenceYear - Number(emp.joiningDate.slice(0, 4));
          if (years >= 1) {
            items.push({
              id: `radar-anniv-${emp.id}`,
              category: 'milestone',
              title:
                res.days === 0
                  ? `Work Anniversary Today (${years}y): ${emp.fullName}`
                  : `Work Anniversary (${years}y): ${emp.fullName}`,
              detail: `${emp.departmentName} · ${
                res.days === 0 ? 'Today' : `In ${res.days} ${res.days === 1 ? 'day' : 'days'}`
              }`,
              dateLabel: emp.joiningDate.slice(5, 10),
              targetModule: ModuleId.EMPLOYEES,
              actionLabel: 'View Profile',
            });
          }
        }
      }
    }

    // Upcoming holidays within 30 days
    for (const hol of holidays) {
      if (hol.date < todayIso) continue;
      const diff = Math.round(
        (new Date(`${hol.date}T00:00:00Z`).getTime() -
          new Date(`${todayIso}T00:00:00Z`).getTime()) /
          86400000
      );
      if (diff <= 30) {
        items.push({
          id: `radar-hol-${hol.id}`,
          category: 'system',
          title: `Upcoming Holiday: ${hol.name}`,
          detail: `${hol.type} · ${hol.location} (${
            diff === 0 ? 'Today' : `in ${diff} days`
          })`,
          dateLabel: hol.date,
          targetModule: ModuleId.LEAVE,
          actionLabel: 'View Calendar',
        });
      }
    }

    // Document expiry monitoring within configured reminder window
    for (const docItem of employeeDocuments) {
      if (docItem.status !== 'active' || !docItem.expiryDate) continue;
      const diff = Math.round(
        (new Date(`${docItem.expiryDate}T00:00:00Z`).getTime() -
          new Date(`${todayIso}T00:00:00Z`).getTime()) /
          86400000
      );
      if (diff <= docExpiryWindowDays) {
        items.push({
          id: `radar-doc-${docItem.id}`,
          category: 'document',
          title:
            diff < 0
              ? `Expired Document: ${docItem.title}`
              : `Expiring Document: ${docItem.title}`,
          detail: `${docItem.employeeName} · ${docItem.category} (${
            diff < 0
              ? `expired ${Math.abs(diff)}d ago`
              : diff === 0
              ? 'expires today'
              : `expires in ${diff}d`
          })`,
          dateLabel: docItem.expiryDate,
          targetModule: ModuleId.DOCUMENTS,
          actionLabel: 'Open Vault',
        });
      }
    }

    return items;
  }, [
    effectiveRole,
    leaveRequests,
    attendanceCorrections,
    timesheets,
    employees,
    employeeDocuments,
    holidays,
    todayIso,
    birthdayWindowDays,
    docExpiryWindowDays,
  ]);

  const todayCelebrations = useMemo(
    () => getTodayCelebrations(employees, todayIso),
    [employees, todayIso]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filteredInbox = useMemo(() => {
    return notifications.filter((n) => {
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
      if (unreadOnly && n.isRead) return false;
      return true;
    });
  }, [notifications, categoryFilter, unreadOnly]);

  const recipientOptions = useMemo(() => {
    const list: { uid: string; label: string }[] = [];
    if (userProfile) {
      list.push({ uid: userProfile.uid, label: `Myself (${userProfile.displayName})` });
    }
    const seen = new Set<string>(userProfile ? [userProfile.uid] : []);
    for (const emp of employees) {
      if (emp.linkedUid && !seen.has(emp.linkedUid)) {
        seen.add(emp.linkedUid);
        list.push({
          uid: emp.linkedUid,
          label: `${emp.fullName} (${emp.employeeCode}) · ${emp.departmentName}`,
        });
      }
    }
    return list;
  }, [userProfile, employees]);

  const composeForm = useForm<NotificationFormValues>({
    resolver: zodResolver(notificationFormSchema),
    defaultValues: {
      category: 'system',
      title: '',
      message: '',
      targetModule: ModuleId.LEAVE,
      recipientUid: userProfile?.uid || '',
    },
  });

  const handleMarkRead = async (id: string) => {
    if (!canBroadcast) return;
    setBusy(true);
    try {
      await markNotificationRead(companyId, id);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to update notification',
        description: err instanceof Error ? err.message : 'Unable to mark as read.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (!canBroadcast || unreadCount === 0) return;
    setBusy(true);
    try {
      await markAllNotificationsRead(companyId, notifications);
      showToast({
        variant: 'success',
        title: 'All notifications marked read',
        description: `Cleared ${unreadCount} unread inbox alerts.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unable to clear notifications.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendAlert = composeForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    setBusy(true);
    try {
      await createNotificationItem(companyId, values, userProfile);
      showToast({
        variant: 'success',
        title: 'Notification dispatched',
        description: `${values.title} sent to recipient inbox.`,
      });
      setComposeOpen(false);
      composeForm.reset({
        category: 'system',
        title: '',
        message: '',
        targetModule: ModuleId.LEAVE,
        recipientUid: userProfile.uid,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Dispatch failed',
        description: err instanceof Error ? err.message : 'Unable to send notification.',
      });
    } finally {
      setBusy(false);
    }
  });

  const renderCategoryIcon = (category: NotificationCategory) => {
    switch (category) {
      case 'leave':
        return <CalendarDays className="h-4 w-4 text-blue-700 dark:text-blue-400" />;
      case 'attendance':
        return <Clock className="h-4 w-4 text-amber-700 dark:text-amber-400" />;
      case 'milestone':
        return <Cake className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />;
      case 'document':
        return <FileWarning className="h-4 w-4 text-purple-700 dark:text-purple-400" />;
      default:
        return <Megaphone className="h-4 w-4 text-navy-700 dark:text-blue-400" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Unread Alerts"
          value={unreadCount}
          secondaryLabel={`${notifications.length} total recorded notifications`}
          icon={<BellRing className="h-4 w-4" />}
        />
        <StatCard
          label="Actionable Queue Items"
          value={radarItems.filter((r) => r.category === 'leave' || r.category === 'attendance').length}
          secondaryLabel="Leave, attendance & timesheet approvals"
          icon={<Bell className="h-4 w-4" />}
        />
        <StatCard
          label="Upcoming Milestones"
          value={radarItems.filter((r) => r.category === 'milestone').length}
          secondaryLabel={`Birthdays (${birthdayWindowDays}d) & 30d anniversaries`}
          icon={<Award className="h-4 w-4" />}
        />
        <StatCard
          label="Holidays (Next 30 Days)"
          value={radarItems.filter((r) => r.category === 'system').length}
          secondaryLabel="Upcoming scheduled observances"
          icon={<CalendarDays className="h-4 w-4" />}
        />
      </div>

      {todayCelebrations.length > 0 && (
        <section className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300">
              <Cake className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {todayCelebrations.length} Team{' '}
                {todayCelebrations.length === 1 ? 'Celebration' : 'Celebrations'} Today
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {todayCelebrations
                  .map(
                    (c) =>
                      `${c.employee.fullName} (${
                        c.type === 'birthday' ? 'Birthday' : `${c.years}y Work Anniversary`
                      })`
                  )
                  .join(' · ')}
              </p>
            </div>
          </div>
          {onOpenCelebrations && (
            <Button variant="primary" size="sm" onClick={onOpenCelebrations}>
              {canBroadcast ? 'View & Send Wishes' : 'View Celebrations'}
            </Button>
          )}
        </section>
      )}

      {/* Live Action & Compliance Radar */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Action & Milestone Radar
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Real-time alerts derived from pending approvals, employee milestones, and upcoming holidays
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {radarItems.length} active triggers
          </span>
        </div>

        {radarItems.length === 0 ? (
          <p className="py-4 text-xs text-slate-500 dark:text-slate-400">
            No immediate pending actions or milestone triggers in your current scope.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {radarItems.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    {renderCategoryIcon(item.category)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-wide ${CATEGORY_TEXT_CLASS[item.category]}`}
                      >
                        {CATEGORY_LABELS[item.category]}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {item.dateLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {item.detail}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateModule(item.targetModule)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-[11px] font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <span>{item.actionLabel}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Persistent Notification Inbox */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Persistent Notification Inbox
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Audit-logged leave status transitions, HR policy alerts, and direct announcements
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter notifications by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | NotificationCategory)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Categories</option>
              <option value="leave">Leave Updates</option>
              <option value="attendance">Attendance</option>
              <option value="milestone">Milestones</option>
              <option value="document">Documents</option>
              <option value="system">System & Holidays</option>
            </select>

            <button
              type="button"
              onClick={() => setUnreadOnly((prev) => !prev)}
              className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                unreadOnly
                  ? 'border-navy-800 bg-navy-900 text-white dark:border-blue-500 dark:bg-blue-600'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
              }`}
            >
              Unread Only
            </button>

            {canBroadcast && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || unreadCount === 0}
                leftIcon={<CheckCheck className="h-3.5 w-3.5" />}
                onClick={() => void handleMarkAllRead()}
              >
                Mark All Read
              </Button>
            )}

            {canBroadcast && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setComposeOpen(true)}
              >
                Send Alert
              </Button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="space-y-2 py-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
        ) : filteredInbox.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Bell className="mx-auto h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {unreadOnly ? 'No unread notifications' : 'Your notification inbox is empty'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Leave decisions, approvals, and HR announcements will appear here automatically.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredInbox.map((item) => (
              <li
                key={item.id}
                className={`flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
                  !item.isRead ? 'bg-navy-50/30 dark:bg-blue-950/15 -mx-2 px-2 rounded-lg' : ''
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    {renderCategoryIcon(item.category)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-wide ${CATEGORY_TEXT_CLASS[item.category]}`}
                      >
                        {CATEGORY_LABELS[item.category]}
                      </span>
                      {!item.isRead && (
                        <span className="text-[11px] font-semibold text-navy-700 dark:text-blue-400">
                          • Unread
                        </span>
                      )}
                      {item.createdAt && (
                        <span className="font-mono text-[11px] tabular-nums text-slate-400">
                          {item.createdAt.toDate().toLocaleString()}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      {item.message}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const rawTarget = (item.targetModule as ModuleId) || ModuleId.DASHBOARD;
                      const isAdmin =
                        effectiveRole === UserRole.SUPER_ADMIN ||
                        effectiveRole === UserRole.HR_ADMIN;
                      const target =
                        rawTarget === ModuleId.PAYROLL && !isAdmin
                          ? ModuleId.MY_PAYSLIPS
                          : rawTarget;
                      onNavigateModule(target);
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                  {canBroadcast && !item.isRead && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleMarkRead(item.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                      <span>Mark Read</span>
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Send Alert Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Dispatch HR Notification
              </h3>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSendAlert}>
              <div>
                <label className="block text-xs font-medium mb-1">Recipient</label>
                <select
                  {...composeForm.register('recipientUid')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                >
                  {recipientOptions.map((opt) => (
                    <option key={opt.uid} value={opt.uid}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Category</label>
                  <select
                    {...composeForm.register('category')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="system">System / Holiday</option>
                    <option value="leave">Leave Policy</option>
                    <option value="attendance">Attendance</option>
                    <option value="milestone">Milestone</option>
                    <option value="document">Document Expiry</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Link Module</label>
                  <select
                    {...composeForm.register('targetModule')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value={ModuleId.LEAVE}>Leave Management</option>
                    <option value={ModuleId.ATTENDANCE}>Attendance</option>
                    <option value={ModuleId.TIMESHEETS}>Timesheets</option>
                    <option value={ModuleId.EMPLOYEES}>Employees</option>
                    <option value={ModuleId.SETTINGS}>Settings</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Alert Title</label>
                <input
                  type="text"
                  {...composeForm.register('title')}
                  placeholder="e.g. Holiday Schedule Reminder"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                />
                {composeForm.formState.errors.title && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {composeForm.formState.errors.title.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Message</label>
                <textarea
                  rows={3}
                  {...composeForm.register('message')}
                  placeholder="Enter clear operational update or reminder details..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
                {composeForm.formState.errors.message && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {composeForm.formState.errors.message.message}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setComposeOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Sending...' : 'Send Notification'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
