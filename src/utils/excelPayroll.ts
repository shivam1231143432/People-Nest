import * as XLSX from 'xlsx';
import type { FirestoreExpenseClaim } from '../services/growthDocsFirestore';
import {
  FirestorePayslipRecord,
  resolvePayslipReimbursementSummary,
} from '../services/payrollFirestore';

export function exportPayslipsRegisterToExcel(
  payslips: FirestorePayslipRecord[],
  filenamePrefix = 'peoplenest_payroll_register',
  getPaidLeaveDays?: (payslip: FirestorePayslipRecord) => number,
  expenseClaims: FirestoreExpenseClaim[] = []
): void {
  const rows = payslips.map((p) => {
    const {
      reimbursementPay: reimbursement,
      grossPay: gross,
      advanceDeduction: advance,
      netPay: net,
    } = resolvePayslipReimbursementSummary(p, expenseClaims);
    return {
      'Pay Period': p.payPeriodLabel,
      'Employee Code': p.employeeCode,
      'Employee Name': p.employeeName,
      Department: p.departmentName,
      Designation: p.designationTitle,
      Currency: p.currency,
      'Working Days': p.workingDays,
      'Paid Days': p.paidDays,
      'Paid Leave Days': getPaidLeaveDays ? getPaidLeaveDays(p) : 0,
      'Unpaid Leave Days': p.unpaidLeaveDays,
      'Overtime Hours': p.overtimeHours,
      'Basic Pay': p.basicPay,
      'Overtime Pay': p.overtimePay,
      'Bonus / Incentive': p.bonusPay,
      'Expense Reimbursement': reimbursement,
      'Gross Earnings': gross,
      'Advance Salary Deducted': advance,
      'Net Pay': net,
      Bank: p.bankName || '',
      Account: p.maskedAccountNumber || '',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Payroll Register');
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filenamePrefix}_${today}.xlsx`);
}
