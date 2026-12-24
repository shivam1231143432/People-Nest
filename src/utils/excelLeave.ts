import * as XLSX from 'xlsx';
import {
  FirestoreHoliday,
  FirestoreLeaveRequest,
} from '../services/leaveNotificationsFirestore';

export function exportLeaveRequestsToExcel(requests: FirestoreLeaveRequest[]): void {
  const rows = requests.map((r) => ({
    'Employee ID': r.employeeCode,
    'Employee Name': r.employeeName,
    Department: r.departmentName,
    'Leave Type': `${r.leaveTypeName} (${r.leaveTypeCode})`,
    'Pay Policy': r.isPaid ? 'Paid' : 'Unpaid',
    'Start Date': r.startDate,
    'End Date': r.endDate,
    'Total Days': r.totalDays,
    Status: r.status,
    Reason: r.reason,
    'Manager Reviewer': r.managerReviewerName || '—',
    'HR Reviewer': r.hrReviewerName || '—',
    'Rejection Reason': r.rejectionReason || '—',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Leave Requests');
  XLSX.writeFile(wb, `PeopleNest_Leave_Requests_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportHolidaysToExcel(holidays: FirestoreHoliday[]): void {
  const rows = holidays.map((h) => ({
    Date: h.date,
    'Holiday Name': h.name,
    Category: h.type,
    Location: h.location,
    Observance: h.isOptional ? 'Optional' : 'Mandatory',
    Notes: h.description || '—',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Holiday Calendar');
  XLSX.writeFile(wb, `PeopleNest_Holiday_Calendar_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
