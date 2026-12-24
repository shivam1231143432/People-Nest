import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Lock } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import {
  AttendanceComparisonPoint,
  DepartmentDistributionPoint,
  JoiningTrendPoint,
  LeaveStatisticPoint,
  MonthlyAttendancePoint,
  PayrollExpensePoint,
  UserRole,
} from '../../types/hrms';

interface DashboardChartsProps {
  activeRole: UserRole;
  monthlyAttendance: MonthlyAttendancePoint[];
  departmentDistribution: DepartmentDistributionPoint[];
  leaveStatistics: LeaveStatisticPoint[];
  joiningTrends: JoiningTrendPoint[];
  attendanceComparison: AttendanceComparisonPoint[];
  payrollExpenses: PayrollExpensePoint[];
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {title}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            {subtitle}
          </p>
        </div>
      </div>
      <div className="h-64 w-full min-w-0">{children}</div>
    </section>
  );
}

export function DashboardCharts({
  activeRole,
  monthlyAttendance,
  departmentDistribution,
  leaveStatistics,
  joiningTrends,
  attendanceComparison,
  payrollExpenses,
}: DashboardChartsProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const axisTick = isDark ? '#94A3B8' : '#64748B';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
    borderColor: isDark ? '#334155' : '#CBD5E1',
    borderRadius: '8px',
    fontSize: '12px',
    color: isDark ? '#F1F5F9' : '#0F172A',
  };

  const canViewPayroll =
    activeRole === UserRole.SUPER_ADMIN || activeRole === UserRole.HR_ADMIN;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* 1. Monthly Attendance Trends */}
      <ChartCard
        title="Monthly Attendance Trends"
        subtitle="Present, late arrival, and absence rates (%)"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
          <AreaChart data={monthlyAttendance} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
            <defs>
              <linearGradient id="pnPresentGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#1E3F7D" stopOpacity={0.28} />
                <stop offset="95%" stopColor="#1E3F7D" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis dataKey="month" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis domain={[0, 100]} tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Area
              type="monotone"
              dataKey="presentRate"
              name="Present %"
              stroke="#1E3F7D"
              strokeWidth={2}
              fill="url(#pnPresentGrad)"
            />
            <Area
              type="monotone"
              dataKey="lateRate"
              name="Late %"
              stroke="#D97706"
              strokeWidth={2}
              fillOpacity={0}
            />
            <Area
              type="monotone"
              dataKey="absentRate"
              name="Absent %"
              stroke="#DC2626"
              strokeWidth={1.75}
              fillOpacity={0}
            />
          </AreaChart>
        </ResponsiveContainer>
      </ChartCard>

      {/* 2. Department-wise Employee Distribution */}
      <ChartCard
        title="Department-Wise Employee Distribution"
        subtitle="Active, on-leave, and inactive headcount by unit"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
          <BarChart data={departmentDistribution} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis dataKey="shortName" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Bar dataKey="active" name="Active" fill="#17305F" radius={[4, 4, 0, 0]} />
            <Bar dataKey="onLeave" name="On Leave" fill="#3B82F6" radius={[4, 4, 0, 0]} />
            <Bar dataKey="inactive" name="Inactive" fill="#94A3B8" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      {/* 3. Leave Statistics */}
      <ChartCard
        title="Leave Statistics"
        subtitle="Breakdown by leave category and decision status"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
          <BarChart data={leaveStatistics} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis dataKey="category" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Bar dataKey="approved" name="Approved" stackId="leave" fill="#1E3F7D" />
            <Bar dataKey="pending" name="Pending" stackId="leave" fill="#D97706" />
            <Bar dataKey="rejected" name="Rejected" stackId="leave" fill="#DC2626" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      {/* 4. Employee Joining Trends */}
      <ChartCard
        title="Employee Joining Trends"
        subtitle="Monthly onboardings versus employee exits"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
          <BarChart data={joiningTrends} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis dataKey="month" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Bar dataKey="joined" name="Joined" fill="#2552A3" radius={[4, 4, 0, 0]} />
            <Bar dataKey="exited" name="Exited" fill="#64748B" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      {/* 5. Attendance Comparison */}
      <ChartCard
        title="Attendance Comparison"
        subtitle="On-time vs late arrival vs leave vs absence across units"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
          <BarChart data={attendanceComparison} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
            <XAxis dataKey="group" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Bar dataKey="onTime" name="On Time" fill="#16A34A" radius={[3, 3, 0, 0]} />
            <Bar dataKey="late" name="Late" fill="#D97706" radius={[3, 3, 0, 0]} />
            <Bar dataKey="onLeave" name="On Leave" fill="#2552A3" radius={[3, 3, 0, 0]} />
            <Bar dataKey="absent" name="Absent" fill="#DC2626" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      {/* 6. Payroll Expense Trends (Role-Gated) */}
      <ChartCard
        title="Payroll Expense Trends"
        subtitle={
          canViewPayroll
            ? 'Monthly gross compensation and net disbursement (₹ Lakhs)'
            : 'Restricted financial analytics — authorized HR and Admin roles only'
        }
      >
        {canViewPayroll ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={256} initialDimension={{ width: 520, height: 256 }}>
            <AreaChart data={payrollExpenses} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
              <defs>
                <linearGradient id="pnGrossGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#17305F" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#17305F" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="pnNetGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3369C7" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#3369C7" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis dataKey="month" tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: axisTick, fontSize: 11 }} axisLine={false} tickLine={false} unit="L" />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Area
                type="monotone"
                dataKey="grossPay"
                name="Gross Pay (₹L)"
                stroke="#17305F"
                strokeWidth={2}
                fill="url(#pnGrossGrad)"
              />
              <Area
                type="monotone"
                dataKey="netPay"
                name="Net Disbursed (₹L)"
                stroke="#3369C7"
                strokeWidth={2}
                fill="url(#pnNetGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 px-6 text-center">
            <Lock className="h-5 w-5 text-slate-400" />
            <p className="mt-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
              Payroll Totals Restricted
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
              Organization-wide payroll expense data is restricted to Super Admin and HR Admin roles.
            </p>
          </div>
        )}
      </ChartCard>
    </div>
  );
}
