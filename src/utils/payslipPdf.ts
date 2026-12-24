import { jsPDF } from 'jspdf';
import { getCachedBrandWordmarkDataUrl } from '../data/branding';
import type { FirestoreExpenseClaim } from '../services/growthDocsFirestore';
import {
  EmployeeMonthLeaveSummary,
  FirestorePayslipRecord,
  FirestoreSalaryAdvance,
  resolvePayslipReimbursementSummary,
} from '../services/payrollFirestore';

function toPdfSafeText(value: string): string {
  return (value || '')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\u00B7/g, ' | ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatPdfCurrency(amount: number, currency: string = 'INR'): string {
  const safeCurrency = ['INR', 'USD', 'EUR', 'GBP'].includes(currency) ? currency : 'INR';
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const formattedNumber = new Intl.NumberFormat(
    safeCurrency === 'INR' ? 'en-IN' : 'en-US',
    {
      style: 'decimal',
      maximumFractionDigits: 0,
    }
  ).format(rounded);

  const prefixMap: Record<string, string> = {
    INR: 'INR ',
    USD: '$',
    EUR: 'EUR ',
    GBP: 'GBP ',
  };
  return `${prefixMap[safeCurrency] ?? 'INR '}${formattedNumber}`;
}

export function downloadPayslipPdf(
  payslip: FirestorePayslipRecord,
  companyName = 'PeopleNest',
  leaveSummary?: EmployeeMonthLeaveSummary,
  advances: FirestoreSalaryAdvance[] = [],
  expenseClaims: FirestoreExpenseClaim[] = []
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  doc.setCharSpace(0);

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const fmt = (amount: number) => formatPdfCurrency(amount, payslip.currency);

  const safeCompanyName = toPdfSafeText(companyName || 'PeopleNest');
  const safePeriod = toPdfSafeText(payslip.payPeriodLabel || payslip.monthKey);
  const safeEmpName = toPdfSafeText(payslip.employeeName);
  const safeEmpCode = toPdfSafeText(payslip.employeeCode);
  const safeDept = toPdfSafeText(payslip.departmentName || 'General');
  const safeDesg = toPdfSafeText(payslip.designationTitle || 'Employee');
  const safeBank = toPdfSafeText(payslip.bankName || 'Corporate Bank');
  const safeAccount = toPdfSafeText(payslip.maskedAccountNumber || 'XXXX');
  const safePayslipId = toPdfSafeText(payslip.id);

  // Navy Header Banner
  doc.setFillColor(16, 42, 86);
  doc.rect(0, 0, pageWidth, 88, 'F');

  const logoDataUrl = getCachedBrandWordmarkDataUrl();
  let textStartX = margin;
  if (logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 24, 86, 36, 4, 4, 'F');
      doc.addImage(logoDataUrl, 'JPEG', margin + 6, 29, 74, 24.6, undefined, 'FAST');
      textStartX = margin + 98;
    } catch {
      textStartX = margin;
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(safeCompanyName, textStartX, 38, {
    maxWidth: contentWidth - (textStartX - margin) - 170,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('MONTHLY COMPENSATION STATEMENT | CONFIDENTIAL PAYSLIP', textStartX, 58, {
    maxWidth: contentWidth - (textStartX - margin) - 170,
  });

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Pay Period: ${safePeriod}`, pageWidth - margin, 40, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Status: FINALIZED', pageWidth - margin, 58, { align: 'right' });

  const paidLeaveDays = leaveSummary?.paidLeaveDays ?? 0;
  const unpaidLeaveDays = Math.max(
    payslip.unpaidLeaveDays || 0,
    leaveSummary?.unpaidLeaveDays ?? 0
  );
  const totalLeaves = Math.round((paidLeaveDays + unpaidLeaveDays) * 2) / 2;
  const leaveBreakdownText =
    leaveSummary && leaveSummary.breakdown.length > 0
      ? toPdfSafeText(
          leaveSummary.excessPaidLeaveDays > 0
            ? leaveSummary.summaryLabel
            : leaveSummary.breakdown
                .map((b) => `${b.leaveTypeCode || b.leaveTypeName} ${b.days}d`)
                .join(', ')
        )
      : 'None recorded';

  // Employee Identity Card
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.75);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, 108, contentWidth, 114, 6, 6, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(`${safeEmpName} (${safeEmpCode})`, margin + 16, 130, { maxWidth: 270 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Department: ${safeDept}`, margin + 16, 150, { maxWidth: 270 });
  doc.text(`Designation: ${safeDesg}`, margin + 16, 167, { maxWidth: 270 });
  doc.text(`Bank Account: ${safeBank} (${safeAccount})`, margin + 16, 184, { maxWidth: 270 });
  doc.text(`Leave Breakdown: ${leaveBreakdownText}`, margin + 16, 201, { maxWidth: 260 });

  doc.text(`Working Days (Month): ${payslip.workingDays}`, pageWidth - margin - 16, 150, {
    align: 'right',
  });
  doc.text(`Worked / Paid Days: ${payslip.paidDays}`, pageWidth - margin - 16, 167, {
    align: 'right',
  });
  doc.text(`Overtime Logged: ${payslip.overtimeHours} hrs`, pageWidth - margin - 16, 184, {
    align: 'right',
  });
  doc.text(
    `Leaves: ${totalLeaves}d (Paid: ${paidLeaveDays}d | Unpaid: ${unpaidLeaveDays}d)`,
    pageWidth - margin - 16,
    201,
    { align: 'right' }
  );

  // Full-width Earnings & Advance Adjustments Table
  const tableTop = 240;
  const {
    reimbursementPay,
    matchingClaims,
    grossPay: grossEarnings,
    advanceDeduction,
    netPay: netPayable,
  } = resolvePayslipReimbursementSummary(payslip, expenseClaims);

  doc.setFillColor(226, 232, 240);
  doc.rect(margin, tableTop, contentWidth, 24, 'F');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('EARNINGS & ADJUSTMENTS', margin + 12, tableTop + 16);
  doc.text('AMOUNT', pageWidth - margin - 12, tableTop + 16, { align: 'right' });

  const earnings: [string, string][] = [
    [`Basic Salary (${payslip.paidDays}/${payslip.workingDays} days)`, fmt(payslip.basicPay)],
    ['Overtime Compensation', fmt(payslip.overtimePay)],
    ['Bonus & Incentives', fmt(payslip.bonusPay)],
    ['Expense Reimbursement', fmt(reimbursementPay)],
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  let y = tableTop + 44;

  for (const [label, value] of earnings) {
    doc.text(label, margin + 12, y);
    doc.text(value, pageWidth - margin - 12, y, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(margin, y + 8, pageWidth - margin, y + 8);
    y += 26;
  }

  if (reimbursementPay > 0 && matchingClaims.length > 0) {
    const claimSummary = toPdfSafeText(
      matchingClaims
        .map((c) => `${c.expenseDate}: ${fmt(c.amount)} (${c.category} - ${c.title})`)
        .join(' | ')
    );
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Reimbursement Ref: ${claimSummary}`, margin + 12, y - 4, {
      maxWidth: contentWidth - 24,
    });
    y += 14;
  }

  // Gross Earnings Row
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, contentWidth, 26, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Total Gross Earnings', margin + 12, y + 17);
  doc.text(fmt(grossEarnings), pageWidth - margin - 12, y + 17, { align: 'right' });
  y += 42;

  // Advance Salary Adjustment Row
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(advanceDeduction > 0 ? 180 : 71, advanceDeduction > 0 ? 83 : 85, advanceDeduction > 0 ? 9 : 105);
  doc.text('Less: Advance Salary Taken (Recovered)', margin + 12, y);
  doc.text(
    advanceDeduction > 0 ? `-${fmt(advanceDeduction)}` : fmt(0),
    pageWidth - margin - 12,
    y,
    { align: 'right' }
  );

  const matchingAdvances = advances.filter(
    (adv) =>
      adv.employeeId === payslip.employeeId &&
      adv.repaymentMonthKey === payslip.monthKey &&
      (adv.status === 'deducted' || adv.status === 'approved')
  );
  if (advanceDeduction > 0 && matchingAdvances.length > 0) {
    y += 14;
    const advSummary = toPdfSafeText(
      matchingAdvances
        .map((adv) => `${adv.advanceDate}: ${fmt(adv.amount)} (${adv.reason})`)
        .join(' | ')
    );
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Advance Ref: ${advSummary}`, margin + 12, y, { maxWidth: contentWidth - 24 });
  }

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.5);
  doc.line(margin, y + 8, pageWidth - margin, y + 8);

  // Net Payable Disbursement Callout
  const netY = y + 26;
  doc.setFillColor(16, 42, 86);
  doc.roundedRect(margin, netY, contentWidth, 74, 6, 6, 'F');

  doc.setTextColor(191, 219, 254);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('NET PAYABLE DISBURSEMENT', margin + 16, netY + 24);

  doc.setTextColor(226, 232, 240);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Pay Period: ${safePeriod}`, margin + 16, netY + 42, {
    maxWidth: 290,
  });

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text(`Payslip ID: ${safePayslipId}`, margin + 16, netY + 58, {
    maxWidth: 310,
  });

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.text(fmt(netPayable), pageWidth - margin - 16, netY + 44, { align: 'right' });

  // Footer Note
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `This is a computer-generated compensation statement from ${safeCompanyName} HRMS and does not require a physical signature.`,
    margin,
    netY + 104,
    { maxWidth: contentWidth }
  );

  doc.save(`Payslip_${safeEmpCode || 'EMP'}_${toPdfSafeText(payslip.monthKey)}.pdf`);
}

