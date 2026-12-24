import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

export interface ReportExportPayload {
  title: string;
  subtitle: string;
  sheetName: string;
  filenamePrefix: string;
  headers: string[];
  rows: (string | number)[][];
  totalsSummary?: { label: string; value: string }[];
}

export function exportReportToExcel(payload: ReportExportPayload): void {
  const objectRows = payload.rows.map((row) => {
    const obj: Record<string, string | number> = {};
    payload.headers.forEach((h, idx) => {
      obj[h] = row[idx] ?? '';
    });
    return obj;
  });

  const worksheet = XLSX.utils.json_to_sheet(
    objectRows.length > 0 ? objectRows : [{ Notice: 'No rows match the active filters' }]
  );
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, payload.sheetName.slice(0, 31));
  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${payload.filenamePrefix}_${today}.xlsx`);
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

export function exportReportToCsv(payload: ReportExportPayload): void {
  const lines = [
    payload.headers.map(escapeCsvCell).join(','),
    ...payload.rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const today = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `${payload.filenamePrefix}_${today}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportReportToPdf(payload: ReportExportPayload, companyName: string): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 32;

  // Header band
  doc.setFillColor(23, 48, 95);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(companyName || 'PeopleNest HRMS', margin, 26);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${payload.title} — ${payload.subtitle}`, margin, 44);
  doc.text(`Generated ${new Date().toISOString().slice(0, 10)}`, pageWidth - margin, 44, {
    align: 'right',
  });

  let y = 84;
  if (payload.totalsSummary && payload.totalsSummary.length > 0) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const summaryText = payload.totalsSummary
      .map((item) => `${item.label}: ${item.value}`)
      .join('   |   ');
    doc.text(summaryText.slice(0, 140), margin, y);
    y += 18;
  }

  const colCount = Math.max(1, Math.min(8, payload.headers.length));
  const usableWidth = pageWidth - margin * 2;
  const colWidth = usableWidth / colCount;
  const displayHeaders = payload.headers.slice(0, colCount);

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, usableWidth, 20, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    displayHeaders.forEach((h, idx) => {
      doc.text(String(h).slice(0, 22), margin + idx * colWidth + 4, topY + 13);
    });
    return topY + 22;
  };

  y = drawTableHeader(y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  const maxRows = payload.rows.slice(0, 150);
  maxRows.forEach((row, rowIdx) => {
    if (y > pageHeight - 40) {
      doc.addPage();
      y = drawTableHeader(32);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y - 10, usableWidth, 16, 'F');
    }
    doc.setTextColor(15, 23, 42);
    displayHeaders.forEach((_, idx) => {
      const val = String(row[idx] ?? '').slice(0, 24);
      doc.text(val, margin + idx * colWidth + 4, y);
    });
    y += 16;
  });

  if (payload.rows.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.text('No records match the selected date, department, or employee filters.', margin, y + 8);
  }

  const today = new Date().toISOString().slice(0, 10);
  doc.save(`${payload.filenamePrefix}_${today}.pdf`);
}
