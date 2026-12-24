import { z } from 'zod';

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const CODE_PATTERN = /^[A-Z0-9-]+$/;
const TIME_24H_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const companyFormSchema = z.object({
  name: z.string().trim().min(2, 'Company name must be at least 2 characters').max(120),
  address: z.string().trim().min(2, 'Address must be at least 2 characters').max(240),
  officeStartTime: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  officeEndTime: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  overtimeMultiplier: z
    .number()
    .min(1, 'Minimum multiplier is 1.0x')
    .max(4, 'Maximum multiplier is 4.0x'),
  payrollCurrency: z.enum(['INR', 'USD', 'EUR', 'GBP']),
  workingDays: z
    .array(z.string().min(2).max(16))
    .min(1, 'Select at least one working day')
    .max(7),
});

export type CompanyFormValues = z.infer<typeof companyFormSchema>;

export const companySettingsFormSchema = z.object({
  lateGraceMinutes: z.number().int().min(0).max(120),
  annualCasualLeaveDays: z.number().int().min(0).max(60),
  annualSickLeaveDays: z.number().int().min(0).max(60),
  annualEarnedLeaveDays: z.number().int().min(0).max(90),
  notifyBirthdayDaysBefore: z.number().int().min(0).max(30),
  notifyDocumentExpiryDaysBefore: z.number().int().min(1).max(90),
  enforceOfficeGeofence: z.boolean(),
  officeGeofenceRadiusMeters: z
    .number()
    .int()
    .min(50, 'Minimum radius is 50 meters')
    .max(5000, 'Maximum radius is 5000 meters'),
  officeLatitude: z
    .number()
    .min(-90, 'Latitude must be between -90 and 90')
    .max(90, 'Latitude must be between -90 and 90')
    .nullable()
    .optional(),
  officeLongitude: z
    .number()
    .min(-180, 'Longitude must be between -180 and 180')
    .max(180, 'Longitude must be between -180 and 180')
    .nullable()
    .optional(),
});

export type CompanySettingsFormValues = z.infer<typeof companySettingsFormSchema>;

export const privateContactFormSchema = z.object({
  phone: z.string().trim().max(32, 'Phone number max 32 characters'),
  address: z.string().trim().max(240, 'Address max 240 characters'),
  emergencyContact: z.string().trim().max(120, 'Emergency contact max 120 characters'),
});

export type PrivateContactFormValues = z.infer<typeof privateContactFormSchema>;

export const adminUserUpdateSchema = z.object({
  role: z.enum(['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER', 'EMPLOYEE']),
  department: z.string().trim().min(1).max(80),
  jobTitle: z.string().trim().min(1).max(80),
  status: z.enum(['active', 'inactive']),
});

export type AdminUserUpdateValues = z.infer<typeof adminUserUpdateSchema>;

export const departmentFormSchema = z.object({
  name: z.string().trim().min(2, 'Department name must be at least 2 characters').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Code must be 2–16 characters')
    .max(16)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens only'),
  description: z.string().trim().max(240),
  managerEmployeeId: z.string().trim().max(128),
  status: z.enum(['active', 'inactive']),
});

export type DepartmentFormValues = z.infer<typeof departmentFormSchema>;

export const designationFormSchema = z.object({
  title: z.string().trim().min(2, 'Job title must be at least 2 characters').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Code must be 2–20 characters')
    .max(20)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens only'),
  gradeLevel: z.string().trim().min(1, 'Grade level is required').max(24),
  departmentId: z.string().trim().min(1, 'Select a department').max(128),
  reportsToDesignationId: z.string().trim().max(128),
  description: z.string().trim().max(240),
  status: z.enum(['active', 'inactive']),
});

export type DesignationFormValues = z.infer<typeof designationFormSchema>;

export const employeeFormSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Employee ID must be at least 2 characters')
    .max(32)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens (e.g. PN-1001)'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  photoUrl: z.string().trim().max(512),
  gender: z.enum(['Female', 'Male', 'Non-Binary', 'Prefer not to say']),
  joiningDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  departmentId: z.string().trim().min(1, 'Department is required').max(128),
  designationId: z.string().trim().min(1, 'Designation is required').max(128),
  managerId: z.string().trim().max(128),
  employmentType: z.enum(['Full-Time', 'Part-Time', 'Contract', 'Intern']),
  employmentStatus: z.enum(['active', 'inactive']),
  workLocation: z.string().trim().min(2, 'Work location is required').max(80),
  // PII fields
  email: z.string().trim().email('Valid email address is required').max(160),
  phone: z.string().trim().max(32),
  dateOfBirth: z
    .string()
    .trim()
    .refine((val) => val === '' || DATE_ISO_PATTERN.test(val), 'Use YYYY-MM-DD format'),
  address: z.string().trim().max(240),
  emergencyContact: z.string().trim().max(120),
  // Restricted Payroll & Bank fields
  basicSalary: z.number().min(0).max(100000000),
  bankName: z.string().trim().max(100),
  accountNumber: z.string().trim().max(36),
  ifscCode: z.string().trim().max(20),
  panNumber: z.string().trim().max(20),
});

export type EmployeeFormValues = z.infer<typeof employeeFormSchema>;

export const shiftTemplateFormSchema = z.object({
  name: z.string().trim().min(2, 'Shift name must be at least 2 characters').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Shift code must be 2–20 characters')
    .max(20)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens only'),
  startTime: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  endTime: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  breakMinutes: z.number().int().min(0).max(240),
  isRotational: z.boolean(),
  rotationCycle: z.enum(['None', 'Weekly', 'Bi-Weekly', 'Monthly']),
  workingDays: z.array(z.string().min(2).max(16)).min(1, 'Select at least 1 day').max(7),
  status: z.enum(['active', 'inactive']),
});

export type ShiftTemplateFormValues = z.infer<typeof shiftTemplateFormSchema>;

export const shiftAssignmentFormSchema = z.object({
  scope: z.enum(['employee', 'department']),
  employeeId: z.string().trim().max(128),
  departmentId: z.string().trim().min(1, 'Select a department').max(128),
  shiftId: z.string().trim().min(1, 'Select a shift template').max(128),
  isRotational: z.boolean(),
  rotationPattern: z.enum(['Standard', 'Weekly Rotation', 'Bi-Weekly Rotation']),
  effectiveFrom: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  effectiveTo: z
    .string()
    .trim()
    .refine((val) => val === '' || DATE_ISO_PATTERN.test(val), 'Use YYYY-MM-DD format'),
});

export type ShiftAssignmentFormValues = z.infer<typeof shiftAssignmentFormSchema>;

export const attendanceCorrectionFormSchema = z.object({
  attendanceRecordId: z.string().trim().max(128),
  employeeId: z.string().trim().min(1, 'Employee is required').max(128),
  workDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  requestedClockIn: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  requestedClockOut: z.string().regex(TIME_24H_PATTERN, 'Use 24-hour HH:MM format'),
  requestedBreakMinutes: z.number().int().min(0).max(480),
  reason: z.string().trim().min(4, 'Explain why the correction is needed').max(300),
});

export type AttendanceCorrectionFormValues = z.infer<typeof attendanceCorrectionFormSchema>;

export const timesheetFormSchema = z.object({
  workDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  projectName: z.string().trim().min(2, 'Project name is required').max(100),
  taskTitle: z.string().trim().min(2, 'Task or deliverable title is required').max(160),
  hoursWorked: z.number().min(0.25, 'Minimum 0.25 hours').max(24, 'Maximum 24 hours per day'),
  billable: z.boolean(),
  notes: z.string().trim().max(240),
});

export type TimesheetFormValues = z.infer<typeof timesheetFormSchema>;

export const leaveTypeFormSchema = z.object({
  name: z.string().trim().min(2, 'Leave type name must be at least 2 characters').max(60),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Code must be 2–16 characters')
    .max(16)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens only'),
  annualQuota: z.number().min(0, 'Minimum quota is 0 days').max(180, 'Maximum quota is 180 days'),
  isPaid: z.boolean(),
  requiresAttachment: z.boolean(),
  description: z.string().trim().max(240),
  status: z.enum(['active', 'inactive']),
});

export type LeaveTypeFormValues = z.infer<typeof leaveTypeFormSchema>;

export const leaveRequestFormSchema = z
  .object({
    employeeId: z.string().trim().max(128),
    leaveTypeId: z.string().trim().min(1, 'Select a leave category').max(128),
    startDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
    endDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
    reason: z.string().trim().min(4, 'Provide a brief reason (min 4 characters)').max(300),
    attachmentName: z.string().trim().max(160),
    attachmentUrl: z.string().trim().max(512),
  })
  .refine((data) => data.endDate >= data.startDate, {
    message: 'End date must be on or after the start date',
    path: ['endDate'],
  });

export type LeaveRequestFormValues = z.infer<typeof leaveRequestFormSchema>;

export const holidayFormSchema = z.object({
  name: z.string().trim().min(2, 'Holiday name must be at least 2 characters').max(80),
  date: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  type: z.enum(['National', 'Regional', 'Company']),
  location: z.string().trim().min(2, 'Location scope is required').max(80),
  isOptional: z.boolean(),
  description: z.string().trim().max(240),
});

export type HolidayFormValues = z.infer<typeof holidayFormSchema>;

export const notificationFormSchema = z.object({
  category: z.enum(['leave', 'attendance', 'milestone', 'document', 'system']),
  title: z.string().trim().min(2, 'Title is required').max(120),
  message: z.string().trim().min(2, 'Message is required').max(300),
  targetModule: z.string().trim().min(2).max(40),
  recipientUid: z.string().trim().min(1, 'Select a recipient').max(128),
});

export type NotificationFormValues = z.infer<typeof notificationFormSchema>;

const MONTH_KEY_PATTERN = /^\d{4}-\d{2}$/;

export const salaryStructureFormSchema = z.object({
  name: z.string().trim().min(2, 'Structure name must be at least 2 characters').max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Code must be 2–20 characters')
    .max(20)
    .regex(CODE_PATTERN, 'Use uppercase letters, numbers, and hyphens only'),
  basicPct: z.number().min(10, 'Min 10%').max(100, 'Max 100%'),
  overtimeEligible: z.boolean(),
  otMultiplier: z.number().min(1, 'Min 1.0x').max(4, 'Max 4.0x'),
  description: z.string().trim().max(240),
  status: z.enum(['active', 'inactive']),
});

export type SalaryStructureFormValues = z.infer<typeof salaryStructureFormSchema>;

export const payrollRunConfigSchema = z.object({
  monthKey: z.string().regex(MONTH_KEY_PATTERN, 'Select a valid YYYY-MM payroll month'),
  workingDays: z
    .number()
    .int('Enter a whole number of days')
    .min(1, 'Minimum 1 working day')
    .max(31, 'Maximum 31 working days'),
  paidLeavesPerMonth: z
    .number()
    .min(0, 'Minimum 0 paid leaves')
    .max(31, 'Maximum 31 paid leaves'),
  notes: z.string().trim().max(300),
});

export type PayrollRunConfigValues = z.infer<typeof payrollRunConfigSchema>;

export const salaryAdvanceFormSchema = z.object({
  employeeId: z.string().trim().max(128),
  amount: z
    .number()
    .min(1, 'Enter an advance amount of at least 1')
    .max(100000000, 'Amount exceeds maximum limit'),
  advanceDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  repaymentMonthKey: z
    .string()
    .regex(MONTH_KEY_PATTERN, 'Select a valid YYYY-MM deduction month'),
  reason: z.string().trim().min(2, 'Provide a brief reason').max(240),
});

export type SalaryAdvanceFormValues = z.infer<typeof salaryAdvanceFormSchema>;

export const performanceGoalFormSchema = z.object({
  employeeId: z.string().trim().max(128),
  cycleLabel: z.string().trim().min(2, 'Cycle label is required (e.g. 2026 H2)').max(40),
  title: z.string().trim().min(2, 'Goal title is required').max(140),
  category: z.enum(['OKR', 'KPI', 'Development']),
  metricTarget: z.string().trim().min(2, 'Measurable target is required').max(160),
  weightPct: z.number().min(1, 'Min 1%').max(100, 'Max 100%'),
  progressPct: z.number().min(0, 'Min 0%').max(100, 'Max 100%'),
  dueDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  status: z.enum(['not_started', 'on_track', 'at_risk', 'completed']),
  notes: z.string().trim().max(300),
});

export type PerformanceGoalFormValues = z.infer<typeof performanceGoalFormSchema>;

export const performanceReviewFormSchema = z.object({
  employeeId: z.string().trim().max(128),
  cycleLabel: z.string().trim().min(2, 'Cycle label is required').max(40),
  selfSummary: z.string().trim().max(500),
  selfRating: z.number().min(0).max(5),
  managerFeedback: z.string().trim().max(500),
  managerRating: z.number().min(0).max(5),
  developmentPlan: z.string().trim().max(400),
});

export type PerformanceReviewFormValues = z.infer<typeof performanceReviewFormSchema>;

export const expenseClaimFormSchema = z.object({
  employeeId: z.string().trim().max(128),
  expenseDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
  category: z.enum([
    'Travel',
    'Meals',
    'Software',
    'Equipment',
    'Accommodation',
    'Client',
    'Other',
  ]),
  title: z.string().trim().min(2, 'Expense title is required').max(120),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP']),
  amount: z.number().min(1, 'Amount must be greater than 0').max(10000000),
  merchant: z.string().trim().min(2, 'Merchant or vendor is required').max(100),
  receiptName: z.string().trim().max(160),
  receiptUrl: z.string().trim().max(512),
  notes: z.string().trim().max(300),
});

export type ExpenseClaimFormValues = z.infer<typeof expenseClaimFormSchema>;

export const employeeDocumentFormSchema = z
  .object({
    employeeId: z.string().trim().max(128),
    title: z.string().trim().min(2, 'Document title is required').max(120),
    category: z.enum([
      'Offer Letter',
      'Employment Contract',
      'ID Proof',
      'Tax & Compliance',
      'Certificate',
      'Policy Acknowledgment',
    ]),
    storageType: z.enum(['in_app_vault', 'cloud_link', 'physical_archive']),
    storageProvider: z.string().trim().max(40),
    storageLocation: z.string().trim().max(200),
    fileName: z.string().trim().min(2, 'File name is required').max(160),
    fileMimeType: z.string().trim().max(100),
    fileSizeKb: z.number().min(1, 'Size must be at least 1 KB').max(51200),
    documentUrl: z.string().trim().max(512),
    issueDate: z.string().regex(DATE_ISO_PATTERN, 'Use YYYY-MM-DD format'),
    expiryDate: z
      .string()
      .trim()
      .refine((val) => val === '' || DATE_ISO_PATTERN.test(val), 'Use YYYY-MM-DD format'),
    notes: z.string().trim().max(240),
    status: z.enum(['active', 'archived']),
  })
  .superRefine((val, ctx) => {
    if (val.storageType === 'cloud_link') {
      if (!val.documentUrl || !/^https?:\/\/.+/i.test(val.documentUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['documentUrl'],
          message: 'Enter a valid cloud URL starting with https:// or http://',
        });
      }
    }
    if (val.storageType === 'physical_archive') {
      if (!val.storageLocation || val.storageLocation.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['storageLocation'],
          message: 'Enter the physical cabinet, drawer, or folder reference',
        });
      }
    }
  });

export type EmployeeDocumentFormValues = z.infer<typeof employeeDocumentFormSchema>;

export function isValidBlueprintId(value: string): boolean {
  return value.length >= 1 && value.length <= 128 && ID_PATTERN.test(value);
}
