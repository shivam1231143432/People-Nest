import {
  AttendanceComparisonPoint,
  DashboardMetrics,
  DateRangePreset,
  DepartmentDistributionPoint,
  DepartmentFilter,
  JoiningTrendPoint,
  LeaveStatisticPoint,
  MilestoneItem,
  MonthlyAttendancePoint,
  PayrollExpensePoint,
  PendingActionItem,
  UserRole,
} from '../types/hrms';

export const UPCOMING_MILESTONES: MilestoneItem[] = [];

export const INITIAL_PENDING_ACTIONS: PendingActionItem[] = [];

export function getFilteredDashboardData(
  _department: DepartmentFilter,
  _dateRange: DateRangePreset,
  _role: UserRole
): {
  metrics: DashboardMetrics;
  monthlyAttendance: MonthlyAttendancePoint[];
  departmentDistribution: DepartmentDistributionPoint[];
  leaveStatistics: LeaveStatisticPoint[];
  joiningTrends: JoiningTrendPoint[];
  attendanceComparison: AttendanceComparisonPoint[];
  payrollExpenses: PayrollExpensePoint[];
  milestones: MilestoneItem[];
} {
  return {
    metrics: {
      totalEmployees: 0,
      activeEmployees: 0,
      inactiveEmployees: 0,
      presentToday: 0,
      absentToday: 0,
      onLeave: 0,
      lateArrivals: 0,
      pendingLeaveRequests: 0,
      totalDepartments: 0,
      attendanceRate: 0,
    },
    monthlyAttendance: [],
    departmentDistribution: [],
    leaveStatistics: [],
    joiningTrends: [],
    attendanceComparison: [],
    payrollExpenses: [],
    milestones: [],
  };
}
