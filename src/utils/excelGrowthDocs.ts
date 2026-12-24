import * as XLSX from 'xlsx';
import {
  FirestoreExpenseClaim,
  FirestorePerformanceGoal,
  FirestorePerformanceReview,
} from '../services/growthDocsFirestore';

export function exportExpenseClaimsToExcel(
  claims: FirestoreExpenseClaim[],
  filenamePrefix = 'peoplenest_expense_ledger'
): void {
  const rows = claims.map((c) => ({
    'Expense Date': c.expenseDate,
    'Employee Code': c.employeeCode,
    Employee: c.employeeName,
    Department: c.departmentName,
    Category: c.category,
    Title: c.title,
    Merchant: c.merchant,
    Currency: c.currency,
    Amount: c.amount,
    Status: c.status,
    'Manager Reviewer': c.managerReviewerName || '',
    'HR Finance Reviewer': c.hrReviewerName || '',
    'Payout Ref': c.reimbursedRef || '',
    Receipt: c.receiptName || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Expense Ledger');
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filenamePrefix}_${today}.xlsx`);
}

export function exportPerformanceSummaryToExcel(
  goals: FirestorePerformanceGoal[],
  reviews: FirestorePerformanceReview[],
  filenamePrefix = 'peoplenest_performance_report'
): void {
  const goalRows = goals.map((g) => ({
    Cycle: g.cycleLabel,
    'Employee Code': g.employeeCode,
    Employee: g.employeeName,
    Department: g.departmentName,
    Category: g.category,
    Goal: g.title,
    'Metric Target': g.metricTarget,
    'Weight %': g.weightPct,
    'Progress %': g.progressPct,
    'Due Date': g.dueDate,
    Status: g.status,
  }));

  const reviewRows = reviews.map((r) => ({
    Cycle: r.cycleLabel,
    'Employee Code': r.employeeCode,
    Employee: r.employeeName,
    Department: r.departmentName,
    'Self Rating': r.selfRating,
    'Manager Rating': r.managerRating,
    Reviewer: r.reviewerName || '',
    Status: r.status,
    'Development Plan': r.developmentPlan || '',
  }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(goalRows), 'OKRs & KPIs');
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.json_to_sheet(reviewRows),
    'Appraisal Reviews'
  );
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filenamePrefix}_${today}.xlsx`);
}
