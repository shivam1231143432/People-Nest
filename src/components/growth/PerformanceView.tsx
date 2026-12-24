import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Star,
  Target,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import {
  PerformanceGoalFormValues,
  PerformanceReviewFormValues,
  performanceGoalFormSchema,
  performanceReviewFormSchema,
} from '../../lib/validation';
import {
  FirestorePerformanceGoal,
  FirestorePerformanceReview,
  GoalStatus,
  ReviewStatus,
  createPerformanceGoal,
  createPerformanceReviewCycle,
  submitManagerPerformanceReview,
  submitSelfPerformanceReview,
  updatePerformanceGoal,
} from '../../services/growthDocsFirestore';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import { getTodayIsoDate, resolveSelfEmployeeIdentity } from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportPerformanceSummaryToExcel } from '../../utils/excelGrowthDocs';
import { Button } from '../ui/Button';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface PerformanceViewProps {
  goals: FirestorePerformanceGoal[];
  reviews: FirestorePerformanceReview[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  loading: boolean;
  effectiveRole: UserRole;
}

type PerfTab = 'goals' | 'reviews';

const GOAL_STATUS_LABEL: Record<GoalStatus, string> = {
  not_started: 'Not Started',
  on_track: 'On Track',
  at_risk: 'At Risk',
  completed: 'Completed',
};

const GOAL_STATUS_CLASS: Record<GoalStatus, string> = {
  not_started: 'font-medium text-slate-600 dark:text-slate-400',
  on_track: 'font-medium text-blue-700 dark:text-blue-400',
  at_risk: 'font-medium text-amber-700 dark:text-amber-400',
  completed: 'font-medium text-emerald-700 dark:text-emerald-400',
};

const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  self_pending: 'Self Evaluation Pending',
  manager_review: 'Awaiting Manager Review',
  completed: 'Finalized',
};

const REVIEW_STATUS_CLASS: Record<ReviewStatus, string> = {
  self_pending: 'font-medium text-amber-700 dark:text-amber-400',
  manager_review: 'font-medium text-blue-700 dark:text-blue-400',
  completed: 'font-medium text-emerald-700 dark:text-emerald-400',
};

export function PerformanceView({
  goals,
  reviews,
  employees,
  departments,
  loading,
  effectiveRole,
}: PerformanceViewProps) {
  const { userProfile } = useAuth();
  const { theme } = useTheme();
  const { showToast } = useToast();

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isRealHR =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canAssignAndReview =
    isRealHR &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);

  const selfIdentity = useMemo(
    () =>
      userProfile ? resolveSelfEmployeeIdentity(userProfile, employees, departments) : null,
    [userProfile, employees, departments]
  );

  const [activeTab, setActiveTab] = useState<PerfTab>('goals');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [busy, setBusy] = useState(false);

  // Goal modal
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<FirestorePerformanceGoal | null>(null);

  // Review cycle creation modal
  const [cycleModalOpen, setCycleModalOpen] = useState(false);

  // Self or Manager Appraisal Evaluation Modal
  const [evaluatingReview, setEvaluatingReview] = useState<FirestorePerformanceReview | null>(null);
  const [evalSummaryText, setEvalSummaryText] = useState('');
  const [evalRatingValue, setEvalRatingValue] = useState<number>(4);
  const [evalDevPlan, setEvalDevPlan] = useState('');

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.employmentStatus === 'active'),
    [employees]
  );

  const scopedGoals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return goals.filter((g) => {
      if (effectiveRole === UserRole.EMPLOYEE && userProfile) {
        if (g.employeeUid !== userProfile.uid && g.employeeId !== selfIdentity?.id) {
          return false;
        }
      }
      if (statusFilter !== 'all' && g.status !== statusFilter) return false;
      if (q) {
        return (
          g.title.toLowerCase().includes(q) ||
          g.employeeName.toLowerCase().includes(q) ||
          g.cycleLabel.toLowerCase().includes(q) ||
          g.departmentName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [goals, effectiveRole, userProfile, selfIdentity, statusFilter, search]);

  const scopedReviews = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reviews.filter((r) => {
      if (effectiveRole === UserRole.EMPLOYEE && userProfile) {
        if (r.employeeUid !== userProfile.uid && r.employeeId !== selfIdentity?.id) {
          return false;
        }
      }
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        return (
          r.employeeName.toLowerCase().includes(q) ||
          r.cycleLabel.toLowerCase().includes(q) ||
          r.departmentName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reviews, effectiveRole, userProfile, selfIdentity, statusFilter, search]);

  const metrics = useMemo(() => {
    const avgProgress =
      scopedGoals.length > 0
        ? Math.round(
            scopedGoals.reduce((sum, g) => sum + g.progressPct, 0) / scopedGoals.length
          )
        : 0;
    const completedGoals = scopedGoals.filter((g) => g.status === 'completed').length;
    const completedReviews = scopedReviews.filter((r) => r.status === 'completed');
    const avgRating =
      completedReviews.length > 0
        ? (
            completedReviews.reduce((sum, r) => sum + r.managerRating, 0) /
            completedReviews.length
          ).toFixed(1)
        : '—';
    return {
      totalGoals: scopedGoals.length,
      avgProgress,
      completedGoals,
      completedReviewsCount: completedReviews.length,
      pendingReviewsCount: scopedReviews.filter((r) => r.status !== 'completed').length,
      avgRating,
    };
  }, [scopedGoals, scopedReviews]);

  const deptProgressChartData = useMemo(() => {
    const map = new Map<string, { department: string; sum: number; count: number }>();
    for (const g of scopedGoals) {
      const curr = map.get(g.departmentName) ?? { department: g.departmentName, sum: 0, count: 0 };
      curr.sum += g.progressPct;
      curr.count += 1;
      map.set(g.departmentName, curr);
    }
    return Array.from(map.values())
      .map((item) => ({
        department: item.department.length > 14 ? `${item.department.slice(0, 12)}…` : item.department,
        avgProgress: Math.round(item.sum / item.count),
        goals: item.count,
      }))
      .slice(0, 6);
  }, [scopedGoals]);

  const goalForm = useForm<PerformanceGoalFormValues>({
    resolver: zodResolver(performanceGoalFormSchema),
    defaultValues: {
      employeeId: '',
      cycleLabel: '2026 H2',
      title: '',
      category: 'OKR',
      metricTarget: '',
      weightPct: 25,
      progressPct: 0,
      dueDate: getTodayIsoDate(),
      status: 'not_started',
      notes: '',
    },
  });

  const cycleForm = useForm<PerformanceReviewFormValues>({
    resolver: zodResolver(performanceReviewFormSchema),
    defaultValues: {
      employeeId: '',
      cycleLabel: '2026 Annual Appraisal',
      selfSummary: '',
      selfRating: 0,
      managerFeedback: '',
      managerRating: 0,
      developmentPlan: '',
    },
  });

  const resolveEmployeeTarget = (employeeId: string) => {
    const emp = activeEmployees.find((e) => e.id === employeeId);
    if (emp) {
      return {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        employeeUid: emp.linkedUid || userProfile?.uid || '',
        managerUid: emp.managerUid ?? '',
        departmentId: emp.departmentId,
        departmentName: emp.departmentName,
      };
    }
    return selfIdentity;
  };

  const openCreateGoal = () => {
    setEditingGoal(null);
    goalForm.reset({
      employeeId: activeEmployees[0]?.id || selfIdentity?.id || '',
      cycleLabel: '2026 H2',
      title: '',
      category: 'OKR',
      metricTarget: '',
      weightPct: 25,
      progressPct: 0,
      dueDate: getTodayIsoDate(),
      status: 'on_track',
      notes: '',
    });
    setGoalModalOpen(true);
  };

  const openEditGoal = (goal: FirestorePerformanceGoal) => {
    setEditingGoal(goal);
    goalForm.reset({
      employeeId: goal.employeeId,
      cycleLabel: goal.cycleLabel,
      title: goal.title,
      category: goal.category,
      metricTarget: goal.metricTarget,
      weightPct: goal.weightPct,
      progressPct: goal.progressPct,
      dueDate: goal.dueDate,
      status: goal.status,
      notes: goal.notes || '',
    });
    setGoalModalOpen(true);
  };

  const handleSaveGoal = goalForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    const target = resolveEmployeeTarget(values.employeeId);
    if (!target) return;

    setBusy(true);
    try {
      if (editingGoal) {
        await updatePerformanceGoal({
          companyId,
          goal: editingGoal,
          values,
          isManagerOrHR: canAssignAndReview,
          actor: userProfile,
        });
        showToast({
          variant: 'success',
          title: 'Goal updated',
          description: `${values.title} (${values.progressPct}% complete).`,
        });
      } else {
        await createPerformanceGoal({
          companyId,
          values,
          target,
          actor: userProfile,
        });
        showToast({
          variant: 'success',
          title: 'OKR / KPI assigned',
          description: `${values.title} assigned to ${target.fullName}.`,
        });
      }
      setGoalModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to save goal',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  });

  const handleCreateCycle = cycleForm.handleSubmit(async (values) => {
    if (!userProfile) return;
    const target = resolveEmployeeTarget(values.employeeId);
    if (!target) return;

    setBusy(true);
    try {
      await createPerformanceReviewCycle({
        companyId,
        values,
        target,
        actor: userProfile,
      });
      showToast({
        variant: 'success',
        title: 'Appraisal cycle initiated',
        description: `${values.cycleLabel} opened for ${target.fullName}.`,
      });
      setCycleModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to create appraisal',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  });

  const openEvaluationModal = (review: FirestorePerformanceReview) => {
    setEvaluatingReview(review);
    const isSelfStage = review.status === 'self_pending' || (!canAssignAndReview && review.status !== 'completed');
    setEvalSummaryText(isSelfStage ? review.selfSummary || '' : review.managerFeedback || '');
    setEvalRatingValue(
      isSelfStage ? review.selfRating || 4 : review.managerRating || review.selfRating || 4
    );
    setEvalDevPlan(review.developmentPlan || '');
  };

  const handleSubmitEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !evaluatingReview) return;
    if (evalSummaryText.trim().length < 5) {
      showToast({
        variant: 'error',
        title: 'Summary required',
        description: 'Enter at least 5 characters of evaluation commentary.',
      });
      return;
    }

    setBusy(true);
    try {
      const isSelfStage =
        evaluatingReview.status === 'self_pending' ||
        (!canAssignAndReview && evaluatingReview.employeeUid === userProfile.uid);

      if (isSelfStage) {
        await submitSelfPerformanceReview({
          companyId,
          review: evaluatingReview,
          selfSummary: evalSummaryText.trim(),
          selfRating: evalRatingValue,
          developmentPlan: evalDevPlan.trim(),
          actor: userProfile,
        });
        showToast({
          variant: 'success',
          title: 'Self-appraisal submitted',
          description: `Forwarded ${evaluatingReview.cycleLabel} review to reporting manager.`,
        });
      } else {
        await submitManagerPerformanceReview({
          companyId,
          review: evaluatingReview,
          managerFeedback: evalSummaryText.trim(),
          managerRating: evalRatingValue,
          developmentPlan: evalDevPlan.trim(),
          actor: userProfile,
        });
        showToast({
          variant: 'success',
          title: 'Performance review finalized',
          description: `${evaluatingReview.employeeName} rated ${evalRatingValue.toFixed(1)} / 5.`,
        });
      }
      setEvaluatingReview(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Appraisal submission failed',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setBusy(false);
    }
  };

  const goalColumns: TableColumn<FirestorePerformanceGoal>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (g) => g.employeeName,
      render: (g) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{g.employeeName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {g.employeeCode} · {g.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'goal',
      header: 'OKR / KPI Objective',
      sortable: true,
      sortValue: (g) => g.title,
      render: (g) => (
        <div className="max-w-xs">
          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{g.title}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {g.category} · {g.cycleLabel} · Target: {g.metricTarget}
          </p>
        </div>
      ),
    },
    {
      key: 'weight',
      header: 'Weight',
      sortable: true,
      sortValue: (g) => g.weightPct,
      render: (g) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {g.weightPct}%
        </span>
      ),
    },
    {
      key: 'progress',
      header: 'Progress',
      sortable: true,
      sortValue: (g) => g.progressPct,
      render: (g) => (
        <div className="w-28 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
            <span>{g.progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-navy-800 dark:bg-blue-500 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, g.progressPct))}%` }}
            />
          </div>
        </div>
      ),
    },
    {
      key: 'dueDate',
      header: 'Due Date',
      sortable: true,
      sortValue: (g) => g.dueDate,
      render: (g) => (
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
          {g.dueDate}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (g) => <span className={GOAL_STATUS_CLASS[g.status]}>{GOAL_STATUS_LABEL[g.status]}</span>,
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (g) => {
        const canEditThis = canAssignAndReview;
        return canEditThis ? (
          <button
            type="button"
            onClick={() => openEditGoal(g)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Pencil className="h-3 w-3" />
            <span>{canAssignAndReview ? 'Edit' : 'Update Progress'}</span>
          </button>
        ) : (
          <span className="text-xs text-slate-400">Read-only</span>
        );
      },
    },
  ];

  const reviewColumns: TableColumn<FirestorePerformanceReview>[] = [
    {
      key: 'employee',
      header: 'Employee',
      sortable: true,
      sortValue: (r) => r.employeeName,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.employeeName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {r.employeeCode} · {r.departmentName}
          </p>
        </div>
      ),
    },
    {
      key: 'cycle',
      header: 'Review Cycle',
      sortable: true,
      sortValue: (r) => r.cycleLabel,
      render: (r) => (
        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
          {r.cycleLabel}
        </span>
      ),
    },
    {
      key: 'selfRating',
      header: 'Self Rating',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {r.selfRating > 0 ? `${r.selfRating.toFixed(1)} / 5` : 'Pending'}
        </span>
      ),
    },
    {
      key: 'managerRating',
      header: 'Final Rating',
      render: (r) => (
        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-navy-800 dark:text-blue-300">
          {r.managerRating > 0 ? (
            <>
              <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
              <span>{r.managerRating.toFixed(1)} / 5</span>
            </>
          ) : (
            '—'
          )}
        </span>
      ),
    },
    {
      key: 'reviewer',
      header: 'Reviewer & Plan',
      render: (r) => (
        <div className="max-w-xs">
          <p className="text-xs text-slate-800 dark:text-slate-200 truncate">
            {r.reviewerName || 'Awaiting sign-off'}
          </p>
          {r.developmentPlan && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              IDP: {r.developmentPlan}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Stage',
      render: (r) => (
        <span className={REVIEW_STATUS_CLASS[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (r) => {
        if (r.status === 'self_pending' && canAssignAndReview) {
          return (
            <Button variant="primary" size="sm" onClick={() => openEvaluationModal(r)}>
              Submit Self Review
            </Button>
          );
        }
        if (r.status !== 'completed' && canAssignAndReview) {
          return (
            <Button variant="primary" size="sm" onClick={() => openEvaluationModal(r)}>
              Evaluate & Finalize
            </Button>
          );
        }
        return (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {r.status === 'completed' ? 'Archived' : 'In Progress'}
          </span>
        );
      },
    },
  ];

  const isDark = theme === 'dark';

  return (
    <div className="space-y-6">
      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active OKRs & KPIs"
          value={metrics.totalGoals}
          secondaryLabel={`${metrics.completedGoals} completed objectives`}
          icon={<Target className="h-4 w-4" />}
        />
        <StatCard
          label="Avg Goal Attainment"
          value={`${metrics.avgProgress}%`}
          secondaryLabel="Weighted across visible scope"
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
        <StatCard
          label="Appraisal Cycles"
          value={scopedReviews.length}
          secondaryLabel={`${metrics.pendingReviewsCount} pending review`}
          icon={<ClipboardCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Avg Appraisal Rating"
          value={metrics.avgRating === '—' ? '—' : `${metrics.avgRating} / 5`}
          secondaryLabel={`${metrics.completedReviewsCount} finalized appraisals`}
          icon={<Award className="h-4 w-4" />}
        />
      </div>

      {/* Department Goal Progress Analytics */}
      {deptProgressChartData.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="mb-4 flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Goal Attainment by Department
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Average OKR & KPI completion percentage across tracked objectives
              </p>
            </div>
          </div>
          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={208} initialDimension={{ width: 520, height: 208 }}>
              <BarChart data={deptProgressChartData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke={isDark ? '#1E293B' : '#E2E8F0'}
                  vertical={false}
                />
                <XAxis
                  dataKey="department"
                  tick={{ fill: isDark ? '#94A3B8' : '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fill: isDark ? '#94A3B8' : '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                    borderColor: isDark ? '#334155' : '#CBD5E1',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar
                  dataKey="avgProgress"
                  name="Avg Completion %"
                  fill={isDark ? '#3B82F6' : '#1E3F7D'}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Workspace Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5 w-fit">
            {(
              [
                { id: 'goals', label: 'OKRs & KPIs' },
                { id: 'reviews', label: 'Appraisal Reviews' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setStatusFilter('all');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee, cycle or goal..."
                className="h-9 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Statuses</option>
              {activeTab === 'goals' ? (
                <>
                  <option value="not_started">Not Started</option>
                  <option value="on_track">On Track</option>
                  <option value="at_risk">At Risk</option>
                  <option value="completed">Completed</option>
                </>
              ) : (
                <>
                  <option value="self_pending">Self Pending</option>
                  <option value="manager_review">Manager Review</option>
                  <option value="completed">Finalized</option>
                </>
              )}
            </select>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
              onClick={() => {
                exportPerformanceSummaryToExcel(scopedGoals, scopedReviews);
                showToast({
                  variant: 'success',
                  title: 'Performance workbook exported',
                  description: 'Downloaded OKR & appraisal Excel workbook.',
                });
              }}
            >
              Export Excel
            </Button>

            {canAssignAndReview && activeTab === 'goals' && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={openCreateGoal}
              >
                Assign Goal
              </Button>
            )}

            {canAssignAndReview && activeTab === 'reviews' && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  cycleForm.reset({
                    employeeId: activeEmployees[0]?.id || selfIdentity?.id || '',
                    cycleLabel: '2026 Annual Appraisal',
                    selfSummary: '',
                    selfRating: 0,
                    managerFeedback: '',
                    managerRating: 0,
                    developmentPlan: '',
                  });
                  setCycleModalOpen(true);
                }}
              >
                Launch Review Cycle
              </Button>
            )}
          </div>
        </div>

        {activeTab === 'goals' ? (
          <DataTable
            columns={goalColumns}
            data={scopedGoals}
            rowKey={(g) => g.id}
            loading={loading}
            emptyTitle="No OKRs or KPIs recorded"
            emptyDescription={
              canAssignAndReview
                ? 'Assign measurable quarterly OKRs or KPIs to track employee execution.'
                : 'Goals assigned to you by your manager or HR will appear here.'
            }
            emptyActionLabel={canAssignAndReview ? 'Assign First Goal' : undefined}
            onEmptyAction={canAssignAndReview ? openCreateGoal : undefined}
          />
        ) : (
          <DataTable
            columns={reviewColumns}
            data={scopedReviews}
            rowKey={(r) => r.id}
            loading={loading}
            emptyTitle="No appraisal reviews in this cycle"
            emptyDescription="Launch an appraisal cycle to collect employee self-evaluations and manager ratings."
          />
        )}
      </section>

      {/* Assign / Edit Goal Modal */}
      {goalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingGoal
                  ? canAssignAndReview
                    ? 'Edit OKR / KPI Objective'
                    : 'Update Goal Progress'
                  : 'Assign New Performance Goal'}
              </h3>
              <button
                type="button"
                onClick={() => setGoalModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleSaveGoal}>
              {!editingGoal && canAssignAndReview && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assign To Employee
                  </label>
                  <select
                    {...goalForm.register('employeeId')}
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
                    Cycle Label
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(editingGoal && !canAssignAndReview)}
                    {...goalForm.register('cycleLabel')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    disabled={Boolean(editingGoal && !canAssignAndReview)}
                    {...goalForm.register('category')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  >
                    <option value="OKR">OKR</option>
                    <option value="KPI">KPI</option>
                    <option value="Development">Development</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Objective Title
                </label>
                <input
                  type="text"
                  disabled={Boolean(editingGoal && !canAssignAndReview)}
                  {...goalForm.register('title')}
                  placeholder="e.g. Reduce P95 API latency under 180ms"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
                {goalForm.formState.errors.title && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {goalForm.formState.errors.title.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Measurable Key Result / Target
                </label>
                <input
                  type="text"
                  disabled={Boolean(editingGoal && !canAssignAndReview)}
                  {...goalForm.register('metricTarget')}
                  placeholder="e.g. 99.95% uptime & <180ms median across 3 services"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Weight %
                  </label>
                  <input
                    type="number"
                    disabled={Boolean(editingGoal && !canAssignAndReview)}
                    {...goalForm.register('weightPct', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Progress %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    {...goalForm.register('progressPct', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    {...goalForm.register('status')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="not_started">Not Started</option>
                    <option value="on_track">On Track</option>
                    <option value="at_risk">At Risk</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    disabled={Boolean(editingGoal && !canAssignAndReview)}
                    {...goalForm.register('dueDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Check-in Notes
                </label>
                <textarea
                  rows={2}
                  {...goalForm.register('notes')}
                  placeholder="Recent milestones or blockers..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setGoalModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : editingGoal ? 'Save Update' : 'Create Goal'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Launch Review Cycle Modal */}
      {cycleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Initiate Appraisal Review
              </h3>
              <button
                type="button"
                onClick={() => setCycleModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={handleCreateCycle}>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Employee
                </label>
                <select
                  {...cycleForm.register('employeeId')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  {activeEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Appraisal Cycle
                </label>
                <input
                  type="text"
                  {...cycleForm.register('cycleLabel')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Initial Development Focus (Optional)
                </label>
                <textarea
                  rows={2}
                  {...cycleForm.register('developmentPlan')}
                  placeholder="Recommended growth tracks or training focus..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setCycleModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy ? 'Creating...' : 'Open Appraisal'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Self / Manager Evaluation Modal */}
      {evaluatingReview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  {evaluatingReview.status === 'self_pending'
                    ? 'Self-Appraisal Submission'
                    : 'Manager Appraisal & Sign-off'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {evaluatingReview.employeeName} · {evaluatingReview.cycleLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEvaluatingReview(null)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form className="mt-4 space-y-4" onSubmit={(e) => void handleSubmitEvaluation(e)}>
              {evaluatingReview.selfSummary && evaluatingReview.status !== 'self_pending' && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Employee Self Summary (Rating {evaluatingReview.selfRating}/5)
                  </p>
                  <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                    {evaluatingReview.selfSummary}
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {evaluatingReview.status === 'self_pending'
                    ? 'Self-Evaluation Highlights'
                    : 'Manager Appraisal Feedback'}
                </label>
                <textarea
                  rows={3}
                  value={evalSummaryText}
                  onChange={(e) => setEvalSummaryText(e.target.value)}
                  placeholder="Key wins, impact delivered, and competency assessment..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Rating (1.0 – 5.0)
                  </label>
                  <select
                    value={evalRatingValue}
                    onChange={(e) => setEvalRatingValue(Number(e.target.value))}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  >
                    <option value={5}>5.0 — Exceptional</option>
                    <option value={4.5}>4.5 — Exceeds Expectations</option>
                    <option value={4}>4.0 — Strong Performer</option>
                    <option value={3.5}>3.5 — Meets Expectations +</option>
                    <option value={3}>3.0 — Meets Expectations</option>
                    <option value={2}>2.0 — Needs Improvement</option>
                    <option value={1}>1.0 — Below Threshold</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Individual Development Plan (IDP)
                </label>
                <textarea
                  rows={2}
                  value={evalDevPlan}
                  onChange={(e) => setEvalDevPlan(e.target.value)}
                  placeholder="Skill growth areas, mentoring, and next-cycle certifications..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setEvaluatingReview(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {busy
                    ? 'Submitting...'
                    : evaluatingReview.status === 'self_pending'
                    ? 'Submit Self-Review'
                    : 'Finalize Rating'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
