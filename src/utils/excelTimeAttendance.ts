import * as XLSX from 'xlsx';
import {
  FirestoreAttendanceRecord,
  FirestoreTimesheetEntry,
  formatBreakTimelineSummary,
  formatMinutesAsDuration,
  getEffectiveBreakLogs,
} from '../services/timeAttendanceFirestore';

export function exportAttendanceToExcel(records: FirestoreAttendanceRecord[]): void {
  const rows = records.map((r) => {
    const breakLogs = getEffectiveBreakLogs(r);
    return {
      'Employee ID': r.employeeCode,
      'Employee Name': r.employeeName,
      Department: r.departmentName,
      Date: r.workDate,
      Shift: `${r.shiftName} (${r.scheduledStartTime}-${r.scheduledEndTime})`,
      'Clock In': r.clockInTime || '—',
      'Clock Out': r.clockOutTime || '—',
      'Breaks Count': breakLogs.length,
      'Break Duration': `${r.breakDurationMinutes}m`,
      'Break Details': formatBreakTimelineSummary(r),
      'Total Working Hours': formatMinutesAsDuration(r.totalWorkingMinutes),
      Overtime: formatMinutesAsDuration(r.overtimeMinutes),
      'Late (min)': r.lateMinutes,
      'Early Out (min)': r.earlyDepartureMinutes,
      Status: r.status,
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Attendance');
  XLSX.writeFile(wb, `PeopleNest_Attendance_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportTimesheetsToExcel(entries: FirestoreTimesheetEntry[]): void {
  const rows = entries.map((t) => ({
    'Employee ID': t.employeeCode,
    'Employee Name': t.employeeName,
    Department: t.departmentName,
    Date: t.workDate,
    Week: t.weekKey,
    Project: t.projectName,
    Task: t.taskTitle,
    'Hours Worked': t.hoursWorked,
    Billable: t.billable ? 'Yes' : 'No',
    Status: t.status,
    'Reviewed By': t.reviewedByName || '—',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Timesheets');
  XLSX.writeFile(wb, `PeopleNest_Timesheets_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
