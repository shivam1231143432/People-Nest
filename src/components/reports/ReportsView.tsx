import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Lock,
  Printer,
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
import { FirestoreEmployeeDocument, FirestoreExpenseClaim } from '../../services/growthDocsFirestore';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreLeaveType,
} from '../../services/leaveNotificationsFirestore';
import {
  FirestorePayslipRecord,
  formatCurrencyAmount,
  resolvePayslipReimbursementSummary,
} from '../../services/payrollFirestore';
import {
  FirestoreAttendanceRecord,
  FirestoreShiftAssignment,
  FirestoreTimesheetEntry,
  formatMinutesAsDuration,
  getTodayIsoDate,
} from '../../services/timeAttendanceFirestore';
import {
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
} from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import {
  exportReportToCsv,
  exportReportToExcel,
  exportReportToPdf,
} from '../../utils/excelReports';
import { Button } from '../ui/Button';
import { StatCard } from '../ui/StatCard';

interface ReportsViewProps {
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  designations: FirestoreDesignation[];
  attendanceRecords: FirestoreAttendanceRecord[];
  shiftAssignments: FirestoreShiftAssignment[];
  timesheets: FirestoreTimesheetEntry[];
  leaveRequests: FirestoreLeaveRequest[];
  leaveTypes: FirestoreLeaveType[];
  holidays: FirestoreHoliday[];
  payslips: FirestorePayslipRecord[];
  expenseClaims: FirestoreExpenseClaim[];
  employeeDocuments: FirestoreEmployeeDocument[];
  effectiveRole: UserRole;
}

type ReportId =
  | 'employee_roster'
  | 'dept_utilization'
  | 'designation_hierarchy'
  | 'daily_attendance'
  | 'late_exceptions'
  | 'shift_coverage'
  | 'timesheet_hours'
  | 'leave_audit'
  | 'leave_liability'
  | 'holiday_schedule'
  | 'payroll_register'
  | 'expense_compliance';

interface ReportDefinition {
  id: ReportId;
  category: 'Workforce' | 'Time & Attendance' | 'Leave' | 'Payroll & Compliance';
  title: string;
  description: string;
  restrictedToHR?: boolean;
}

const REPORT_CATALOG: ReportDefinition[] = [
  {
    id: 'employee_roster',
    category: 'Workforce',
    title: '1. Employee Directory Roster',
    description: 'Active/inactive headcount, employment types, work locations, and joining dates.',
  },
  {
    id: 'dept_utilization',
    category: 'Workforce',
    title: '2. Department Headcount & Utilization',
    description: 'Headcount split, department leads, and approved leave/attendance breakdown.',
  },
  {
    id: 'designation_hierarchy',
    category: 'Workforce',
    title: '3. Designations & Reporting Hierarchy',
    description: 'Job grades, functional designations, and supervisor reporting lines.',
    restrictedToHR: true,
  },
  {
    id: 'daily_attendance',
    category: 'Time & Attendance',
    title: '4. Daily Attendance & Working Hours',
    description: 'Clock-in/out logs, break durations, regular hours, and overtime minutes.',
  },
  {
    id: 'late_exceptions',
    category: 'Time & Attendance',
    title: '5. Late Arrivals & Early Departures',
    description: 'Attendance exceptions exceeding grace periods and early sign-offs.',
  },
  {
    id: 'shift_coverage',
    category: 'Time & Attendance',
    title: '6. Shift Roster & Coverage',
    description: 'Employee and departmental shift templates including rotational assignments.',
  },
  {
    id: 'timesheet_hours',
    category: 'Time & Attendance',
    title: '7. Timesheet & Billable Utilization',
    description: 'Project hours logged, billable vs non-billable split, and approval status.',
  },
  {
    id: 'leave_audit',
    category: 'Leave',
    title: '8. Leave Applications & Workflow Audit',
    description: 'Multi-stage leave requests, durations, paid/unpaid split, and approvals.',
  },
  {
    id: 'leave_liability',
    category: 'Leave',
    title: '9. Leave Balance Liability Summary',
    description: 'Annual leave policy quotas vs approved utilization across active employees.',
  },
  {
    id: 'holiday_schedule',
    category: 'Leave',
    title: '10. Company Holiday Schedule',
    description: 'Configured national, regional, and optional company observances.',
  },
  {
    id: 'payroll_register',
    category: 'Payroll & Compliance',
    title: '11. Monthly Payroll Register',
    description: 'Basic salary, overtime, bonuses, and net salary payouts.',
    restrictedToHR: true,
  },
  {
    id: 'expense_compliance',
    category: 'Payroll & Compliance',
    title: '12. Expense & Document Expiry Compliance',
    description: 'Reimbursement claim ledger combined with upcoming document renewal alerts.',
  },
];

interface BuiltReport {
  headers: string[];
  rows: (string | number)[][];
  totalsSummary: { label: string; value: string }[];
  chartData: { label: string; value: number }[];
  chartMetricLabel: string;
}

export function ReportsView({
  employees,
  departments,
  designations,
  attendanceRecords,
  shiftAssignments,
  timesheets,
  leaveRequests,
  leaveTypes,
  holidays,
  payslips,
  expenseClaims,
  employeeDocuments,
  effectiveRole,
}: ReportsViewProps) {
  const { company, userProfile, companySettings } = useAuth();
  const { theme } = useTheme();
  const { showToast } = useToast();

  const isRealHR =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canViewRestrictedHR =
    isRealHR &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const currency = company?.payrollCurrency ?? 'INR';

  const todayIso = getTodayIsoDate();
  const monthStart = `${todayIso.slice(0, 7)}-01`;

  const [selectedReportId, setSelectedReportId] = useState<ReportId>('employee_roster');
  const [dateFrom, setDateFrom] = useState<string>('2025-01-01');
  const [dateTo, setDateTo] = useState<string>('2027-12-31');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [empFilter, setEmpFilter] = useState<string>('all');

  const activeDef =
    REPORT_CATALOG.find((r) => r.id === selectedReportId) ?? REPORT_CATALOG[0];

  const departmentNames = useMemo(() => {
    const names = new Set<string>();
    departments.forEach((d) => names.add(d.name));
    employees.forEach((e) => names.add(e.departmentName));
    return Array.from(names).sort();
  }, [departments, employees]);

  const built = useMemo<BuiltReport>(() => {
    const inDate = (d?: string) => (!d ? true : d >= dateFrom && d <= dateTo);
    const matchesDept = (deptName?: string) =>
      deptFilter === 'all' || (deptName || '') === deptFilter;
    const matchesEmp = (empId?: string) => empFilter === 'all' || (empId || '') === empFilter;

    switch (selectedReportId) {
      case 'employee_roster': {
        const list = employees.filter(
          (e) => matchesDept(e.departmentName) && matchesEmp(e.id) && inDate(e.joiningDate)
        );
        const activeCount = list.filter((e) => e.employmentStatus === 'active').length;
        const chartMap = new Map<string, number>();
        list.forEach((e) =>
          chartMap.set(e.departmentName, (chartMap.get(e.departmentName) ?? 0) + 1)
        );
        return {
          headers: [
            'Employee ID',
            'Full Name',
            'Department',
            'Designation',
            'Type',
            'Location',
            'Joining Date',
            'Status',
          ],
          rows: list.map((e) => [
            e.employeeCode,
            e.fullName,
            e.departmentName,
            e.designationTitle,
            e.employmentType,
            e.workLocation,
            e.joiningDate,
            e.employmentStatus,
          ]),
          totalsSummary: [
            { label: 'Total Records', value: String(list.length) },
            { label: 'Active Employees', value: String(activeCount) },
            { label: 'Inactive', value: String(list.length - activeCount) },
          ],
          chartData: Array.from(chartMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Headcount',
        };
      }

      case 'dept_utilization': {
        const list = departments.filter((d) => matchesDept(d.name));
        return {
          headers: ['Code', 'Department', 'Department Lead', 'Active Staff', 'Total Staff', 'Status'],
          rows: list.map((d) => {
            const deptEmps = employees.filter((e) => e.departmentId === d.id);
            const activeStaff = deptEmps.filter((e) => e.employmentStatus === 'active').length;
            return [
              d.code,
              d.name,
              d.managerName || 'Unassigned',
              activeStaff,
              deptEmps.length,
              d.status,
            ];
          }),
          totalsSummary: [
            { label: 'Departments', value: String(list.length) },
            {
              label: 'Assigned Active Staff',
              value: String(
                employees.filter((e) => matchesDept(e.departmentName) && e.employmentStatus === 'active')
                  .length
              ),
            },
          ],
          chartData: list.map((d) => ({
            label: d.code || d.name.slice(0, 10),
            value: employees.filter((e) => e.departmentId === d.id).length,
          })),
          chartMetricLabel: 'Assigned Staff',
        };
      }

      case 'designation_hierarchy': {
        if (!canViewRestrictedHR) {
          return {
            headers: ['Notice'],
            rows: [],
            totalsSummary: [{ label: 'Access', value: 'Restricted to HR / Super Admin' }],
            chartData: [],
            chartMetricLabel: 'Roles',
          };
        }
        const list = designations.filter((d) => matchesDept(d.departmentName));
        const gradeMap = new Map<string, number>();
        list.forEach((d) => gradeMap.set(d.gradeLevel, (gradeMap.get(d.gradeLevel) ?? 0) + 1));
        return {
          headers: ['Code', 'Designation Title', 'Grade', 'Department', 'Reports To', 'Status'],
          rows: list.map((d) => [
            d.code,
            d.title,
            d.gradeLevel,
            d.departmentName,
            d.reportsToTitle || 'Executive Board',
            d.status,
          ]),
          totalsSummary: [{ label: 'Total Designations', value: String(list.length) }],
          chartData: Array.from(gradeMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Designations',
        };
      }

      case 'daily_attendance': {
        const list = attendanceRecords.filter(
          (r) => matchesDept(r.departmentName) && matchesEmp(r.employeeId) && inDate(r.workDate)
        );
        const totalWorkMins = list.reduce((s, r) => s + r.totalWorkingMinutes, 0);
        const totalOtMins = list.reduce((s, r) => s + r.overtimeMinutes, 0);
        const statusMap = new Map<string, number>();
        list.forEach((r) => statusMap.set(r.status, (statusMap.get(r.status) ?? 0) + 1));
        return {
          headers: [
            'Date',
            'Emp Code',
            'Employee',
            'Department',
            'Clock In',
            'Clock Out',
            'Worked Hours',
            'OT (min)',
            'Status',
          ],
          rows: list.map((r) => [
            r.workDate,
            r.employeeCode,
            r.employeeName,
            r.departmentName,
            r.clockInTime || '—',
            r.clockOutTime || 'Active',
            formatMinutesAsDuration(r.totalWorkingMinutes),
            r.overtimeMinutes,
            r.status,
          ]),
          totalsSummary: [
            { label: 'Logs Count', value: String(list.length) },
            { label: 'Total Worked', value: formatMinutesAsDuration(totalWorkMins) },
            { label: 'Total Overtime', value: formatMinutesAsDuration(totalOtMins) },
          ],
          chartData: Array.from(statusMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Records',
        };
      }

      case 'late_exceptions': {
        const list = attendanceRecords.filter(
          (r) =>
            matchesDept(r.departmentName) &&
            matchesEmp(r.employeeId) &&
            inDate(r.workDate) &&
            (r.lateMinutes > 0 || r.earlyDepartureMinutes > 0)
        );
        const deptMap = new Map<string, number>();
        list.forEach((r) =>
          deptMap.set(r.departmentName, (deptMap.get(r.departmentName) ?? 0) + 1)
        );
        return {
          headers: [
            'Date',
            'Emp Code',
            'Employee',
            'Department',
            'Shift',
            'Clock In',
            'Late (min)',
            'Early Exit (min)',
          ],
          rows: list.map((r) => [
            r.workDate,
            r.employeeCode,
            r.employeeName,
            r.departmentName,
            r.shiftName,
            r.clockInTime || '—',
            r.lateMinutes,
            r.earlyDepartureMinutes,
          ]),
          totalsSummary: [
            { label: 'Exception Logs', value: String(list.length) },
            {
              label: 'Total Late Minutes',
              value: `${list.reduce((s, r) => s + r.lateMinutes, 0)}m`,
            },
          ],
          chartData: Array.from(deptMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Exceptions',
        };
      }

      case 'shift_coverage': {
        const list = shiftAssignments.filter(
          (a) =>
            matchesDept(a.departmentName) &&
            (empFilter === 'all' || a.employeeId === empFilter || a.scope === 'department')
        );
        const shiftMap = new Map<string, number>();
        list.forEach((a) => shiftMap.set(a.shiftName, (shiftMap.get(a.shiftName) ?? 0) + 1));
        return {
          headers: [
            'Scope',
            'Target Employee / Dept',
            'Shift Template',
            'Timing',
            'Rotation',
            'Effective From',
            'Status',
          ],
          rows: list.map((a) => [
            a.scope,
            a.scope === 'employee' ? `${a.employeeName} (${a.employeeCode})` : a.departmentName,
            a.shiftName,
            `${a.shiftStartTime} – ${a.shiftEndTime}`,
            a.rotationPattern,
            a.effectiveFrom,
            a.status,
          ]),
          totalsSummary: [
            { label: 'Active Assignments', value: String(list.filter((a) => a.status === 'active').length) },
            { label: 'Total Assignments', value: String(list.length) },
          ],
          chartData: Array.from(shiftMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Assignments',
        };
      }

      case 'timesheet_hours': {
        const list = timesheets.filter(
          (t) => matchesDept(t.departmentName) && matchesEmp(t.employeeId) && inDate(t.workDate)
        );
        const totalHours = list.reduce((s, t) => s + t.hoursWorked, 0);
        const billableHours = list
          .filter((t) => t.billable)
          .reduce((s, t) => s + t.hoursWorked, 0);
        const projMap = new Map<string, number>();
        list.forEach((t) =>
          projMap.set(t.projectName, (projMap.get(t.projectName) ?? 0) + t.hoursWorked)
        );
        return {
          headers: [
            'Date',
            'Emp Code',
            'Employee',
            'Department',
            'Project',
            'Task',
            'Hours',
            'Billable',
            'Status',
          ],
          rows: list.map((t) => [
            t.workDate,
            t.employeeCode,
            t.employeeName,
            t.departmentName,
            t.projectName,
            t.taskTitle,
            t.hoursWorked,
            t.billable ? 'Yes' : 'No',
            t.status,
          ]),
          totalsSummary: [
            { label: 'Total Logged Hours', value: `${totalHours.toFixed(1)}h` },
            { label: 'Billable Hours', value: `${billableHours.toFixed(1)}h` },
            {
              label: 'Billable Ratio',
              value: totalHours > 0 ? `${Math.round((billableHours / totalHours) * 100)}%` : '0%',
            },
          ],
          chartData: Array.from(projMap.entries())
            .slice(0, 6)
            .map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Hours',
        };
      }

      case 'leave_audit': {
        const list = leaveRequests.filter(
          (r) => matchesDept(r.departmentName) && matchesEmp(r.employeeId) && inDate(r.startDate)
        );
        const totalDays = list.reduce((s, r) => s + r.totalDays, 0);
        const catMap = new Map<string, number>();
        list.forEach((r) =>
          catMap.set(r.leaveTypeName, (catMap.get(r.leaveTypeName) ?? 0) + r.totalDays)
        );
        return {
          headers: [
            'Emp Code',
            'Employee',
            'Department',
            'Category',
            'Start Date',
            'End Date',
            'Days',
            'Paid',
            'Workflow Stage',
          ],
          rows: list.map((r) => [
            r.employeeCode,
            r.employeeName,
            r.departmentName,
            r.leaveTypeName,
            r.startDate,
            r.endDate,
            r.totalDays,
            r.isPaid ? 'Paid' : 'Unpaid',
            r.status,
          ]),
          totalsSummary: [
            { label: 'Leave Requests', value: String(list.length) },
            { label: 'Total Leave Days', value: `${totalDays}d` },
            {
              label: 'Approved Days',
              value: `${list
                .filter((r) => r.status === 'approved')
                .reduce((s, r) => s + r.totalDays, 0)}d`,
            },
          ],
          chartData: Array.from(catMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Leave Days',
        };
      }

      case 'leave_liability': {
        const list = employees.filter(
          (e) =>
            e.employmentStatus === 'active' &&
            matchesDept(e.departmentName) &&
            matchesEmp(e.id)
        );
        const annualQuotaTotal = leaveTypes
          .filter((lt) => lt.status === 'active' && lt.isPaid)
          .reduce((s, lt) => s + lt.annualQuota, 0);
        const effectiveQuota =
          annualQuotaTotal > 0
            ? annualQuotaTotal
            : (companySettings?.annualCasualLeaveDays ?? 12) +
              (companySettings?.annualSickLeaveDays ?? 10) +
              (companySettings?.annualEarnedLeaveDays ?? 18);

        return {
          headers: [
            'Emp Code',
            'Employee',
            'Department',
            'Annual Paid Quota',
            'Approved Paid Days',
            'Unpaid Leave Days',
            'Remaining Balance',
          ],
          rows: list.map((e) => {
            const approvedPaid = leaveRequests
              .filter((r) => r.employeeId === e.id && r.status === 'approved' && r.isPaid)
              .reduce((s, r) => s + r.totalDays, 0);
            const approvedUnpaid = leaveRequests
              .filter((r) => r.employeeId === e.id && r.status === 'approved' && !r.isPaid)
              .reduce((s, r) => s + r.totalDays, 0);
            const remaining = Math.max(0, effectiveQuota - approvedPaid);
            return [
              e.employeeCode,
              e.fullName,
              e.departmentName,
              effectiveQuota,
              approvedPaid,
              approvedUnpaid,
              remaining,
            ];
          }),
          totalsSummary: [
            { label: 'Active Employees', value: String(list.length) },
            { label: 'Standard Paid Quota', value: `${effectiveQuota}d / yr` },
          ],
          chartData: list.slice(0, 6).map((e) => {
            const used = leaveRequests
              .filter((r) => r.employeeId === e.id && r.status === 'approved' && r.isPaid)
              .reduce((s, r) => s + r.totalDays, 0);
            return {
              label: e.employeeCode,
              value: Math.max(0, effectiveQuota - used),
            };
          }),
          chartMetricLabel: 'Remaining Days',
        };
      }

      case 'holiday_schedule': {
        const list = holidays.filter((h) => inDate(h.date));
        const typeMap = new Map<string, number>();
        list.forEach((h) => typeMap.set(h.type, (typeMap.get(h.type) ?? 0) + 1));
        return {
          headers: ['Date', 'Holiday Name', 'Type', 'Location Scope', 'Optional', 'Description'],
          rows: list.map((h) => [
            h.date,
            h.name,
            h.type,
            h.location,
            h.isOptional ? 'Optional' : 'Mandatory',
            h.description || '',
          ]),
          totalsSummary: [
            { label: 'Scheduled Holidays', value: String(list.length) },
            {
              label: 'Upcoming',
              value: String(list.filter((h) => h.date >= todayIso).length),
            },
          ],
          chartData: Array.from(typeMap.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Holidays',
        };
      }

      case 'payroll_register': {
        if (!canViewRestrictedHR) {
          return {
            headers: ['Notice'],
            rows: [],
            totalsSummary: [{ label: 'Access', value: 'Restricted to HR / Super Admin' }],
            chartData: [],
            chartMetricLabel: 'Net Pay',
          };
        }
        const monthFrom = dateFrom.slice(0, 7);
        const monthTo = dateTo.slice(0, 7);
        const list = payslips.filter(
          (p) =>
            matchesDept(p.departmentName) &&
            matchesEmp(p.employeeId) &&
            p.monthKey >= monthFrom &&
            p.monthKey <= monthTo
        );
        const summaryOf = (p: FirestorePayslipRecord) =>
          resolvePayslipReimbursementSummary(p, expenseClaims);
        const reimbursementTotal = (p: FirestorePayslipRecord) => summaryOf(p).reimbursementPay;
        const grossTotal = (p: FirestorePayslipRecord) => summaryOf(p).grossPay;
        const advanceTotal = (p: FirestorePayslipRecord) => summaryOf(p).advanceDeduction;
        const cleanNet = (p: FirestorePayslipRecord) => summaryOf(p).netPay;
        const totalReimbursement = list.reduce((s, p) => s + reimbursementTotal(p), 0);
        const totalGross = list.reduce((s, p) => s + grossTotal(p), 0);
        const totalAdvance = list.reduce((s, p) => s + advanceTotal(p), 0);
        const totalNet = list.reduce((s, p) => s + cleanNet(p), 0);
        const deptNet = new Map<string, number>();
        list.forEach((p) =>
          deptNet.set(p.departmentName, (deptNet.get(p.departmentName) ?? 0) + cleanNet(p))
        );
        return {
          headers: [
            'Period',
            'Emp Code',
            'Employee',
            'Department',
            'Basic',
            'OT + Bonus',
            'Reimbursement',
            'Gross Pay',
            'Advance Cut',
            'Net Pay',
          ],
          rows: list.map((p) => {
            const reimb = reimbursementTotal(p);
            const gross = grossTotal(p);
            const adv = advanceTotal(p);
            const net = cleanNet(p);
            return [
              p.monthKey,
              p.employeeCode,
              p.employeeName,
              p.departmentName,
              p.basicPay,
              p.overtimePay + p.bonusPay,
              reimb,
              gross,
              adv,
              net,
            ];
          }),
          totalsSummary: [
            { label: 'Payslips', value: String(list.length) },
            { label: 'Reimbursements', value: formatCurrencyAmount(totalReimbursement, currency) },
            { label: 'Total Gross', value: formatCurrencyAmount(totalGross, currency) },
            { label: 'Advance Deducted', value: formatCurrencyAmount(totalAdvance, currency) },
            { label: 'Total Net', value: formatCurrencyAmount(totalNet, currency) },
          ],
          chartData: Array.from(deptNet.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: `Net Pay (${currency})`,
        };
      }

      case 'expense_compliance': {
        const claims = expenseClaims.filter(
          (c) =>
            matchesDept(c.departmentName) &&
            matchesEmp(c.employeeId) &&
            inDate(c.expenseDate)
        );
        const docs = employeeDocuments.filter(
          (d) =>
            matchesDept(d.departmentName) &&
            matchesEmp(d.employeeId) &&
            d.status === 'active'
        );
        const totalClaimed = claims.reduce((s, c) => s + c.amount, 0);
        const expDocs = docs.filter((d) => Boolean(d.expiryDate)).length;
        const catTotals = new Map<string, number>();
        claims.forEach((c) =>
          catTotals.set(c.category, (catTotals.get(c.category) ?? 0) + c.amount)
        );
        const combinedRows: (string | number)[][] = [
          ...claims.map((c) => [
            'Expense Claim',
            c.expenseDate,
            c.employeeName,
            c.departmentName,
            `${c.category}: ${c.title}`,
            `${c.currency} ${c.amount}`,
            c.status,
          ]),
          ...docs.map((d) => [
            'Document Vault',
            d.expiryDate || d.issueDate,
            d.employeeName,
            d.departmentName,
            `${d.category}: ${d.title}`,
            `${d.fileSizeKb} KB`,
            d.expiryDate ? `Expires ${d.expiryDate}` : 'Permanent',
          ]),
        ];
        return {
          headers: [
            'Record Type',
            'Date / Expiry',
            'Employee',
            'Department',
            'Item',
            'Value / Size',
            'Status',
          ],
          rows: combinedRows,
          totalsSummary: [
            { label: 'Expense Claims', value: `${claims.length} (${formatCurrencyAmount(totalClaimed, currency)})` },
            { label: 'Active Vault Docs', value: String(docs.length) },
            { label: 'Docs With Expiry', value: String(expDocs) },
          ],
          chartData: Array.from(catTotals.entries()).map(([label, value]) => ({ label, value })),
          chartMetricLabel: 'Expense Amount',
        };
      }
    }
  }, [
    selectedReportId,
    employees,
    departments,
    designations,
    attendanceRecords,
    shiftAssignments,
    timesheets,
    leaveRequests,
    leaveTypes,
    holidays,
    payslips,
    expenseClaims,
    employeeDocuments,
    dateFrom,
    dateTo,
    deptFilter,
    empFilter,
    canViewRestrictedHR,
    currency,
    companySettings,
    todayIso,
  ]);

  const isRestrictedBlocked = Boolean(activeDef.restrictedToHR && !canViewRestrictedHR);
  const companyName = company?.name || 'PeopleNest';

  const makeExportPayload = () => ({
    title: activeDef.title,
    subtitle: `Dept: ${deptFilter === 'all' ? 'All' : deptFilter} · Range: ${dateFrom} to ${dateTo}`,
    sheetName: activeDef.id,
    filenamePrefix: `peoplenest_${activeDef.id}`,
    headers: built.headers,
    rows: built.rows,
    totalsSummary: built.totalsSummary,
  });

  const isDark = theme === 'dark';

  if (!canViewRestrictedHR) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <Lock className="mx-auto h-6 w-6 text-slate-400" />
        <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          Reports are restricted to admins
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Only Super Admin and HR Admin accounts can view or export organization reports.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Standardized Reports"
          value={REPORT_CATALOG.length}
          secondaryLabel="Across workforce, time, leave & finance"
          icon={<BarChart3 className="h-4 w-4" />}
        />
        <StatCard
          label="Matching Report Rows"
          value={built.rows.length}
          secondaryLabel={`Active report: ${activeDef.category}`}
          icon={<Filter className="h-4 w-4" />}
        />
        <StatCard
          label="Primary Summary"
          value={built.totalsSummary[0]?.value ?? '—'}
          secondaryLabel={built.totalsSummary[0]?.label ?? 'Summary metric'}
          icon={<FileSpreadsheet className="h-4 w-4" />}
        />
        <StatCard
          label="Secondary Summary"
          value={built.totalsSummary[1]?.value ?? monthStart}
          secondaryLabel={built.totalsSummary[1]?.label ?? 'Active period start'}
          icon={<FileText className="h-4 w-4" />}
        />
      </div>

      {/* Main Split: 12-Report Selector + Preview & Multi-Format Export */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Catalog */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 h-fit">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              HR & Compliance Catalog
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select from 12 operational reports
            </p>
          </div>

          <div className="space-y-1">
            {REPORT_CATALOG.map((rep) => {
              const active = rep.id === selectedReportId;
              const locked = Boolean(rep.restrictedToHR && !canViewRestrictedHR);
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedReportId(rep.id)}
                  className={`w-full text-left rounded-lg px-3 py-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-navy-900 text-white dark:bg-blue-600'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">{rep.title}</span>
                    {locked && (
                      <Lock
                        className={`h-3 w-3 shrink-0 ${
                          active ? 'text-white/80' : 'text-slate-400'
                        }`}
                      />
                    )}
                  </div>
                  <p
                    className={`mt-0.5 text-[11px] truncate ${
                      active ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {rep.category} · {rep.description}
                  </p>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Report Canvas */}
        <div className="xl:col-span-8 space-y-5 min-w-0">
          {/* Filter & Export Controls */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {activeDef.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeDef.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isRestrictedBlocked}
                  leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" />}
                  onClick={() => {
                    exportReportToExcel(makeExportPayload());
                    showToast({
                      variant: 'success',
                      title: 'Excel (.xlsx) downloaded',
                      description: `${activeDef.title} exported.`,
                    });
                  }}
                >
                  Excel
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isRestrictedBlocked}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => {
                    exportReportToCsv(makeExportPayload());
                    showToast({
                      variant: 'success',
                      title: 'CSV downloaded',
                      description: `${activeDef.title} exported.`,
                    });
                  }}
                >
                  CSV
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isRestrictedBlocked}
                  leftIcon={<Printer className="h-3.5 w-3.5" />}
                  onClick={() => {
                    exportReportToPdf(makeExportPayload(), companyName);
                    showToast({
                      variant: 'success',
                      title: 'PDF report generated',
                      description: `${activeDef.title} ready.`,
                    });
                  }}
                >
                  PDF
                </Button>
              </div>
            </div>

            {/* Filter Inputs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Department
                </label>
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="all">All Departments</option>
                  {departmentNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Employee
                </label>
                <select
                  value={empFilter}
                  onChange={(e) => setEmpFilter(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="all">All Employees</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} ({e.employeeCode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Summary Totals Strip */}
            <div className="flex flex-wrap items-center gap-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3">
              {built.totalsSummary.map((tot) => (
                <div key={tot.label}>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {tot.label}
                  </p>
                  <p className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {tot.value}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {isRestrictedBlocked ? (
            <section className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <Lock className="mx-auto h-6 w-6 text-slate-400" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                HR & Super Admin Authorization Required
              </h4>
              <p className="mx-auto max-w-md text-xs text-slate-500 dark:text-slate-400">
                Payroll registers and designation salary hierarchies are protected by backend security rules for HR Admin and Super Admin roles only.
              </p>
            </section>
          ) : (
            <>
              {/* Analytics Chart Preview */}
              {built.chartData.length > 0 && (
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Visual Distribution ({built.chartMetricLabel})
                  </h4>
                  <div className="h-52 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={208} initialDimension={{ width: 520, height: 208 }}>
                      <BarChart
                        data={built.chartData}
                        margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={isDark ? '#1E293B' : '#E2E8F0'}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          tick={{ fill: isDark ? '#94A3B8' : '#64748B', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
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
                          dataKey="value"
                          name={built.chartMetricLabel}
                          fill={isDark ? '#3B82F6' : '#1E3F7D'}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              )}

              {/* Data Table Preview */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                        {built.headers.map((h) => (
                          <th
                            key={h}
                            className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 whitespace-nowrap"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {built.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={Math.max(1, built.headers.length)}
                            className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                          >
                            No data rows match your current date, department, or employee filters.
                          </td>
                        </tr>
                      ) : (
                        built.rows.map((row, idx) => (
                          <tr
                            key={idx}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            {row.map((cell, cellIdx) => (
                              <td
                                key={cellIdx}
                                className={`px-4 py-3 whitespace-nowrap text-slate-800 dark:text-slate-200 ${
                                  typeof cell === 'number' || /^\d{4}-\d{2}/.test(String(cell))
                                    ? 'font-mono tabular-nums'
                                    : ''
                                }`}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
