export enum UserRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  HR_ADMIN = 'HR_ADMIN',
  MANAGER = 'MANAGER',
  EMPLOYEE = 'EMPLOYEE',
}

export enum ModuleId {
  DASHBOARD = 'dashboard',
  EMPLOYEES = 'employees',
  DEPARTMENTS = 'departments',
  DESIGNATIONS = 'designations',
  ATTENDANCE = 'attendance',
  SHIFTS = 'shifts',
  LEAVE = 'leave',
  TIMESHEETS = 'timesheets',
  PAYROLL = 'payroll',
  MY_PAYSLIPS = 'my_payslips',
  PERFORMANCE = 'performance',
  EXPENSES = 'expenses',
  DOCUMENTS = 'documents',
  REPORTS = 'reports',
  NOTIFICATIONS = 'notifications',
  SETTINGS = 'settings',
}

export type ThemeMode = 'light' | 'dark';

export type DateRangePreset = 'today' | 'week' | 'month' | 'quarter';

export type DepartmentFilter = string;

export interface RoleProfile {
  role: UserRole;
  label: string;
  userName: string;
  userTitle: string;
  department: string;
  avatarUrl: string;
  scopeSummary: string;
}

export interface NavigationItem {
  id: ModuleId;
  label: string;
  section: 'core' | 'time' | 'compensation' | 'insights' | 'system';
  allowedRoles: UserRole[];
  phaseTarget: string;
  summary: string;
  capabilities: string[];
}

export interface DashboardMetrics {
  totalEmployees: number;
  activeEmployees: number;
  inactiveEmployees: number;
  presentToday: number;
  absentToday: number;
  onLeave: number;
  lateArrivals: number;
  pendingLeaveRequests: number;
  totalDepartments: number;
  attendanceRate: number;
}

export interface MonthlyAttendancePoint {
  month: string;
  presentRate: number;
  lateRate: number;
  absentRate: number;
}

export interface DepartmentDistributionPoint {
  department: string;
  shortName: string;
  active: number;
  inactive: number;
  onLeave: number;
}

export interface LeaveStatisticPoint {
  category: string;
  approved: number;
  pending: number;
  rejected: number;
}

export interface JoiningTrendPoint {
  month: string;
  joined: number;
  exited: number;
}

export interface AttendanceComparisonPoint {
  group: string;
  onTime: number;
  late: number;
  onLeave: number;
  absent: number;
}

export interface PayrollExpensePoint {
  month: string;
  grossPay: number;
  deductions: number;
  netPay: number;
}

export interface MilestoneItem {
  id: string;
  employeeId: string;
  name: string;
  department: string;
  designation: string;
  dateLabel: string;
  detailLabel: string;
  type: 'birthday' | 'anniversary';
  avatarUrl?: string;
}

export interface PendingActionItem {
  id: string;
  employeeId: string;
  employeeName: string;
  department: string;
  requestType: string;
  period: string;
  submittedAt: string;
  status: 'Pending Manager' | 'Pending HR' | 'Flagged';
}
