import * as XLSX from 'xlsx';
import { EmployeeFormValues, employeeFormSchema } from '../lib/validation';
import {
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
} from '../services/workforceFirestore';

export interface ParsedExcelResult {
  validRows: {
    values: EmployeeFormValues;
    department: FirestoreDepartment;
    designation: FirestoreDesignation;
  }[];
  errors: string[];
}

export function exportEmployeesToExcel(employees: FirestoreEmployee[], fileName = 'PeopleNest_Employees.xlsx') {
  const rows = employees.map((e) => ({
    'Employee ID': e.employeeCode,
    'Full Name': e.fullName,
    Gender: e.gender,
    Department: e.departmentName,
    Designation: e.designationTitle,
    'Reporting Manager': e.managerName || '—',
    'Employment Type': e.employmentType,
    Status: e.employmentStatus === 'active' ? 'Active' : 'Inactive',
    'Joining Date': e.joiningDate,
    'Work Location': e.workLocation,
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Employees');
  XLSX.writeFile(workbook, fileName);
}

export function downloadEmployeeImportTemplate() {
  const headers = [
    'employeeCode',
    'fullName',
    'email',
    'phone',
    'gender',
    'dateOfBirth',
    'joiningDate',
    'departmentCode',
    'designationCode',
    'employmentType',
    'employmentStatus',
    'workLocation',
    'basicSalary',
  ];
  const worksheet = XLSX.utils.aoa_to_sheet([headers]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'ImportTemplate');
  XLSX.writeFile(workbook, 'PeopleNest_Employee_Import_Template.xlsx');
}

const MAX_EXCEL_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_EXCEL_IMPORT_ROWS = 1000;
const ALLOWED_EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.csv'];

function sanitizeExcelRow(raw: Record<string, unknown>): Record<string, unknown> {
  const safeRow: Record<string, unknown> = Object.create(null);
  if (!raw || typeof raw !== 'object') return safeRow;
  for (const key of Object.keys(raw)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    safeRow[key] = raw[key];
  }
  return safeRow;
}

export async function parseEmployeeExcelFile(
  file: File,
  departments: FirestoreDepartment[],
  designations: FirestoreDesignation[]
): Promise<ParsedExcelResult> {
  const lowerName = file.name.toLowerCase();
  if (!ALLOWED_EXCEL_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
    return { validRows: [], errors: ['Please upload a valid .xlsx, .xls, or .csv spreadsheet file.'] };
  }
  if (file.size > MAX_EXCEL_IMPORT_BYTES) {
    return { validRows: [], errors: ['Spreadsheet exceeds the 5 MB upload limit.'] };
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    return { validRows: [], errors: ['The uploaded workbook contains no sheets.'] };
  }

  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet]);
  if (rawRows.length === 0) {
    return { validRows: [], errors: ['The uploaded sheet contains no employee rows.'] };
  }
  if (rawRows.length > MAX_EXCEL_IMPORT_ROWS) {
    return {
      validRows: [],
      errors: [`Too many rows (${rawRows.length}). Maximum ${MAX_EXCEL_IMPORT_ROWS} employee rows per import.`],
    };
  }

  const validRows: ParsedExcelResult['validRows'] = [];
  const errors: string[] = [];

  rawRows.forEach((rawOriginal, idx) => {
    const raw = sanitizeExcelRow(rawOriginal);
    const rowNum = idx + 2;
    const deptKey = String(raw.departmentCode ?? raw.department ?? '').trim().toLowerCase();
    const desgKey = String(raw.designationCode ?? raw.designation ?? '').trim().toLowerCase();

    const matchedDept = departments.find(
      (d) => d.code.toLowerCase() === deptKey || d.name.toLowerCase() === deptKey
    );
    if (!matchedDept) {
      errors.push(`Row ${rowNum}: Unknown department "${deptKey || 'empty'}".`);
      return;
    }

    const matchedDesg = designations.find(
      (d) => d.code.toLowerCase() === desgKey || d.title.toLowerCase() === desgKey
    );
    if (!matchedDesg) {
      errors.push(`Row ${rowNum}: Unknown designation "${desgKey || 'empty'}".`);
      return;
    }

    const candidate = {
      employeeCode: String(raw.employeeCode ?? raw['Employee ID'] ?? '').trim().toUpperCase(),
      fullName: String(raw.fullName ?? raw['Full Name'] ?? '').trim(),
      photoUrl: '',
      gender: (String(raw.gender ?? 'Prefer not to say').trim() as EmployeeFormValues['gender']),
      joiningDate: String(raw.joiningDate ?? '2026-01-01').trim().slice(0, 10),
      departmentId: matchedDept.id,
      designationId: matchedDesg.id,
      managerId: '',
      employmentType: (String(raw.employmentType ?? 'Full-Time').trim() as EmployeeFormValues['employmentType']),
      employmentStatus: (String(raw.employmentStatus ?? 'active').trim().toLowerCase() === 'inactive'
        ? 'inactive'
        : 'active') as 'active' | 'inactive',
      workLocation: String(raw.workLocation ?? 'Head Office').trim(),
      email: String(raw.email ?? '').trim(),
      phone: String(raw.phone ?? '').trim(),
      dateOfBirth: String(raw.dateOfBirth ?? '').trim().slice(0, 10),
      address: String(raw.address ?? '').trim(),
      emergencyContact: String(raw.emergencyContact ?? '').trim(),
      basicSalary: Number(raw.basicSalary ?? 0) || 0,
      bankName: String(raw.bankName ?? '').trim(),
      accountNumber: String(raw.accountNumber ?? '').trim(),
      ifscCode: String(raw.ifscCode ?? '').trim(),
      panNumber: String(raw.panNumber ?? '').trim(),
    };

    const parsed = employeeFormSchema.safeParse(candidate);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      errors.push(`Row ${rowNum} (${candidate.employeeCode || 'Unnamed'}): ${firstIssue.path.join('.')} — ${firstIssue.message}`);
      return;
    }

    validRows.push({
      values: parsed.data,
      department: matchedDept,
      designation: matchedDesg,
    });
  });

  return { validRows, errors };
}

export function exportDepartmentSummaryExcel(
  departments: FirestoreDepartment[],
  employees: FirestoreEmployee[],
  designations: FirestoreDesignation[]
) {
  const rows = departments.map((dept) => {
    const deptEmps = employees.filter((e) => e.departmentId === dept.id);
    const activeCount = deptEmps.filter((e) => e.employmentStatus === 'active').length;
    const inactiveCount = deptEmps.length - activeCount;
    const desgCount = designations.filter((d) => d.departmentId === dept.id).length;
    return {
      'Department Code': dept.code,
      'Department Name': dept.name,
      'Department Manager': dept.managerName || 'Unassigned',
      'Total Employees': deptEmps.length,
      'Active Employees': activeCount,
      'Inactive Employees': inactiveCount,
      'Job Titles Count': desgCount,
      Status: dept.status === 'active' ? 'Active' : 'Inactive',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'DepartmentReport');
  XLSX.writeFile(workbook, 'PeopleNest_Department_Report.xlsx');
}
