import { jsPDF } from 'jspdf';
import { getCachedBrandWordmarkDataUrl } from '../data/branding';
import type { FirestoreSalaryStructure } from '../services/payrollFirestore';
import type { FirestoreEmployeePayrollBank } from '../services/workforceFirestore';

export type HrLetterType =
  | 'Offer Letter'
  | 'Appointment Letter'
  | 'Increment Letter'
  | 'Experience & Relieving Letter'
  | 'Warning Letter';

export const HR_LETTER_TYPES: HrLetterType[] = [
  'Offer Letter',
  'Appointment Letter',
  'Increment Letter',
  'Experience & Relieving Letter',
  'Warning Letter',
];

export interface HrLetterTemplateMeta {
  type: HrLetterType;
  shortLabel: string;
  description: string;
  defaultIncludeSalaryTable: boolean;
}

export const HR_LETTER_META: Record<HrLetterType, HrLetterTemplateMeta> = {
  'Offer Letter': {
    type: 'Offer Letter',
    shortLabel: 'Offer',
    description: 'Formal employment offer with role, joining date, and CTC structure.',
    defaultIncludeSalaryTable: true,
  },
  'Appointment Letter': {
    type: 'Appointment Letter',
    shortLabel: 'Appointment',
    description: 'Official appointment terms, probation, notice period, and salary annexure.',
    defaultIncludeSalaryTable: true,
  },
  'Increment Letter': {
    type: 'Increment Letter',
    shortLabel: 'Increment',
    description: 'Annual or merit compensation revision with updated CTC breakdown.',
    defaultIncludeSalaryTable: true,
  },
  'Experience & Relieving Letter': {
    type: 'Experience & Relieving Letter',
    shortLabel: 'Relieving',
    description: 'Tenure certification, role confirmation, and relieving clearance.',
    defaultIncludeSalaryTable: false,
  },
  'Warning Letter': {
    type: 'Warning Letter',
    shortLabel: 'Warning',
    description: 'Official disciplinary / compliance notice and corrective expectations.',
    defaultIncludeSalaryTable: false,
  },
};

export interface HrLetterCompensation {
  salaryStructureName: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  basicMonthly: number;
  hraMonthly: number;
  allowancesMonthly: number;
  grossMonthly: number;
  netMonthly: number;
  annualCtc: number;
}

export interface HrLetterDraftPayload {
  id?: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  departmentName: string;
  designationTitle: string;
  email: string;
  joiningDate: string;
  letterType: HrLetterType;
  referenceNumber: string;
  issueDate: string;
  companyName: string;
  companyAddress: string;
  subject: string;
  bodyText: string;
  includeSalaryTable: boolean;
  salaryStructureName: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  basicMonthly: number;
  hraMonthly: number;
  allowancesMonthly: number;
  grossMonthly: number;
  netMonthly: number;
  annualCtc: number;
  signatoryName: string;
  signatoryTitle: string;
}

export interface HrTemplateVariables {
  employeeName: string;
  employeeCode: string;
  designationTitle: string;
  departmentName: string;
  joiningDate: string;
  email: string;
  workLocation: string;
  employmentType: string;
  companyName: string;
  companyAddress: string;
  issueDate: string;
  referenceNumber: string;
  salaryStructureName: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  basicMonthly: number;
  hraMonthly: number;
  allowancesMonthly: number;
  grossMonthly: number;
  netMonthly: number;
  annualCtc: number;
  signatoryName: string;
  signatoryTitle: string;
}

export function toPdfSafeText(value: string): string {
  return (value || '')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\u00B7/g, ' | ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function formatLetterCurrency(
  amount: number,
  currency: 'INR' | 'USD' | 'EUR' | 'GBP' = 'INR',
  pdfSafe = false
): string {
  const safeCurrency = ['INR', 'USD', 'EUR', 'GBP'].includes(currency) ? currency : 'INR';
  const rounded = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  const formattedNumber = new Intl.NumberFormat(
    safeCurrency === 'INR' ? 'en-IN' : 'en-US',
    {
      style: 'decimal',
      maximumFractionDigits: 0,
    }
  ).format(rounded);

  if (pdfSafe) {
    const prefixMap: Record<string, string> = {
      INR: 'INR ',
      USD: '$',
      EUR: 'EUR ',
      GBP: 'GBP ',
    };
    return `${prefixMap[safeCurrency] ?? 'INR '}${formattedNumber}`;
  }

  const symbolMap: Record<string, string> = {
    INR: '₹',
    USD: '$',
    EUR: '€',
    GBP: '£',
  };
  return `${symbolMap[safeCurrency] ?? '₹'}${formattedNumber}`;
}

export function formatLetterHumanDate(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || 'TBD';
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildLetterReferenceNumber(letterType: HrLetterType, employeeCode: string, issueDate: string): string {
  const prefixMap: Record<HrLetterType, string> = {
    'Offer Letter': 'OFR',
    'Appointment Letter': 'APT',
    'Increment Letter': 'INC',
    'Experience & Relieving Letter': 'REL',
    'Warning Letter': 'WRN',
  };
  const year = (issueDate || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const cleanCode = (employeeCode || 'EMP').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 14) || 'EMP';
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `HR/${prefixMap[letterType]}/${year}/${cleanCode}-${suffix}`.slice(0, 48);
}

export function computeEmployeeSalaryBreakdown(
  payroll: FirestoreEmployeePayrollBank | null | undefined,
  structure: FirestoreSalaryStructure | null | undefined,
  currency: 'INR' | 'USD' | 'EUR' | 'GBP' = 'INR'
): HrLetterCompensation {
  const storedBasic = Math.max(0, Math.round(payroll?.basicSalary ?? 0));
  const storedHra = Math.max(0, Math.round(payroll?.hra ?? 0));
  const storedAllowances = Math.max(0, Math.round(payroll?.otherAllowances ?? 0));
  const storedSum = storedBasic + storedHra + storedAllowances;
  const ctcMonthly = payroll?.ctcAnnual && payroll.ctcAnnual > 0
    ? Math.round(payroll.ctcAnnual / 12)
    : 0;
  const monthlyGrossBasis = storedSum > 0 ? storedSum : ctcMonthly > 0 ? ctcMonthly : 50000;

  let basicMonthly = 0;
  let hraMonthly = 0;
  let allowancesMonthly = 0;

  if (structure) {
    const basicPct = Math.max(0, Number(structure.basicPct || 0));
    const hraPct = Math.max(0, Number(structure.hraPct || 0));
    const allowancePct = Math.max(0, Number(structure.allowancePct || 0));

    if (hraPct > 0 || allowancePct > 0) {
      const totalPct = Math.max(1, basicPct + hraPct + allowancePct);
      basicMonthly = Math.round(monthlyGrossBasis * (basicPct / totalPct));
      hraMonthly = Math.round(monthlyGrossBasis * (hraPct / totalPct));
      allowancesMonthly = Math.max(0, monthlyGrossBasis - basicMonthly - hraMonthly);
    } else if (basicPct > 0 && basicPct < 100) {
      basicMonthly = Math.round(monthlyGrossBasis * (basicPct / 100));
      const remainder = Math.max(0, monthlyGrossBasis - basicMonthly);
      hraMonthly = Math.round(remainder * 0.5);
      allowancesMonthly = Math.max(0, remainder - hraMonthly);
    } else if (storedHra > 0 || storedAllowances > 0) {
      basicMonthly = storedBasic;
      hraMonthly = storedHra;
      allowancesMonthly = storedAllowances;
    } else {
      basicMonthly = monthlyGrossBasis;
      hraMonthly = 0;
      allowancesMonthly = 0;
    }
  } else if (storedHra > 0 || storedAllowances > 0) {
    basicMonthly = storedBasic;
    hraMonthly = storedHra;
    allowancesMonthly = storedAllowances;
  } else {
    basicMonthly = Math.round(monthlyGrossBasis * 0.5);
    hraMonthly = Math.round(monthlyGrossBasis * 0.25);
    allowancesMonthly = Math.max(0, monthlyGrossBasis - basicMonthly - hraMonthly);
  }

  const grossMonthly = Math.max(0, basicMonthly + hraMonthly + allowancesMonthly);
  const pfDeduction = Math.round(basicMonthly * ((structure?.pfRatePct || 0) / 100));
  const esiDeduction = Math.round(grossMonthly * ((structure?.esiRatePct || 0) / 100));
  const ptDeduction = Math.round(structure?.ptAmount || 0);
  const tdsDeduction = Math.round(grossMonthly * ((structure?.tdsRatePct || 0) / 100));
  const totalDeductions = pfDeduction + esiDeduction + ptDeduction + tdsDeduction;
  const netMonthly = Math.max(0, grossMonthly - totalDeductions);
  const annualCtc = grossMonthly * 12;

  return {
    salaryStructureName: structure ? `${structure.name} (${structure.code})` : 'Standard CTC Structure',
    currency,
    basicMonthly,
    hraMonthly,
    allowancesMonthly,
    grossMonthly,
    netMonthly,
    annualCtc,
  };
}

export function buildTemplateSubjectAndBody(
  letterType: HrLetterType,
  vars: HrTemplateVariables
): { subject: string; bodyText: string } {
  const empName = vars.employeeName || 'Employee Name';
  const empCode = vars.employeeCode || 'EMP-001';
  const designation = vars.designationTitle || 'Team Member';
  const department = vars.departmentName || 'Operations';
  const company = vars.companyName || 'PeopleNest';
  const workLocation = vars.workLocation || 'Head Office';
  const employmentType = vars.employmentType || 'Full-Time';
  const joiningStr = formatLetterHumanDate(vars.joiningDate);
  const issueStr = formatLetterHumanDate(vars.issueDate);
  const ctcFmt = formatLetterCurrency(vars.annualCtc, vars.currency);
  const grossFmt = formatLetterCurrency(vars.grossMonthly, vars.currency);
  const basicFmt = formatLetterCurrency(vars.basicMonthly, vars.currency);
  const hraFmt = formatLetterCurrency(vars.hraMonthly, vars.currency);
  const allowFmt = formatLetterCurrency(vars.allowancesMonthly, vars.currency);
  const netFmt = formatLetterCurrency(vars.netMonthly, vars.currency);
  const structureLabel = vars.salaryStructureName || 'Standard Compensation Structure';

  switch (letterType) {
    case 'Offer Letter':
      return {
        subject: `Offer of Employment - ${designation} (${department})`,
        bodyText: [
          `Dear ${empName},`,
          `With reference to your recent interviews and discussions with our team, we are pleased to offer you the position of ${designation} in the ${department} department at ${company}, based out of ${workLocation}.`,
          `Your engagement will be on a ${employmentType} basis, with your expected date of joining on or before ${joiningStr}. Your Employee Reference Code upon onboarding will be ${empCode}.`,
          `Your annual Cost to Company (CTC) will be ${ctcFmt} per annum (${grossFmt} gross per month), structured under the "${structureLabel}" policy (Basic: ${basicFmt}/month, HRA: ${hraFmt}/month, Allowances: ${allowFmt}/month; estimated net take-home: ${netFmt}/month). A detailed salary breakup is provided in Annexure A below.`,
          `This offer is contingent upon satisfactory verification of your academic, identity, and prior employment credentials. You will initially serve a standard probation period of three (3) months from your joining date, during which your performance and role alignment will be reviewed.`,
          `Kindly sign and return a duplicate copy of this letter as confirmation of your acceptance. We look forward to welcoming you to ${company} and wish you a rewarding career with us.`,
        ].join('\n\n'),
      };

    case 'Appointment Letter':
      return {
        subject: `Letter of Appointment - ${designation} (${empCode})`,
        bodyText: [
          `Dear ${empName},`,
          `Further to your acceptance of our offer of employment, ${company} is pleased to formally appoint you as ${designation} in the ${department} department (${employmentType}), effective ${joiningStr}, assigned to our ${workLocation} office under Employee ID ${empCode}.`,
          `1. Compensation & Benefits: Your gross monthly remuneration is ${grossFmt} (${ctcFmt} Annual CTC) governed by "${structureLabel}". Statutory contributions and taxes, as applicable under Indian labour and income tax laws, will be deducted at source.`,
          `2. Probation & Confirmation: You shall undergo a probationary period of three (3) months from the date of joining. Upon satisfactory completion, your services will be confirmed in writing.`,
          `3. Working Hours & Leave Policy: You will adhere to the company's standard shift timings, attendance verification policies, and annual leave entitlements documented in the PeopleNest employee handbook.`,
          `4. Confidentiality & Notice Period: During and after your tenure with ${company}, you shall maintain strict confidentiality regarding proprietary data, client records, and intellectual property. Either party may terminate this appointment by serving thirty (30) days' prior written notice (or salary in lieu thereof, subject to management approval).`,
          `Please countersign the acceptance section below to acknowledge your agreement to these terms of employment.`,
        ].join('\n\n'),
      };

    case 'Increment Letter':
      return {
        subject: `Compensation Revision & Increment Letter - ${empName} (${empCode})`,
        bodyText: [
          `Dear ${empName},`,
          `In recognition of your dedication, consistent performance, and valuable contributions to the ${department} department at ${company}, the management is pleased to inform you of a revision in your compensation package.`,
          `Effective ${issueStr}, your revised remuneration as ${designation} (${empCode}) will be ${ctcFmt} per annum (${grossFmt} gross per month; estimated net take-home ${netFmt} per month) structured under "${structureLabel}". The updated monthly and annualized salary components are itemized in Annexure A below.`,
          `All other terms and conditions of your original Letter of Appointment remain unchanged. Your compensation details are strictly confidential and intended solely for your personal records.`,
          `We congratulate you on your progress and look forward to your continued leadership and excellence at ${company}.`,
        ].join('\n\n'),
      };

    case 'Experience & Relieving Letter':
      return {
        subject: `Service Experience & Relieving Certificate - ${empName} (${empCode})`,
        bodyText: [
          `TO WHOMSOEVER IT MAY CONCERN`,
          `This is to certify that ${empName} (Employee Code: ${empCode}) was employed with ${company} on a ${employmentType} basis from ${joiningStr} to ${issueStr}. At the time of relieving, ${empName} held the designation of ${designation} in the ${department} department at ${workLocation}.`,
          `During their tenure with ${company}, ${empName} demonstrated sound professional competence, integrity, and commitment toward assigned responsibilities and team goals.`,
          `${empName} has completed all exit formalities, handed over company assets and project responsibilities, and stands formally relieved from the services of ${company} effective close of business hours on ${issueStr}. Full and final settlement dues have been processed in accordance with company policy.`,
          `We thank ${empName} for their contributions and wish them every success in all future professional endeavors.`,
        ].join('\n\n'),
      };

    case 'Warning Letter':
      return {
        subject: `Official Written Warning Notice - ${empName} (${empCode})`,
        bodyText: [
          `Dear ${empName},`,
          `This letter serves as a formal written warning regarding adherence to company workplace, attendance, and operational standards expected of your role as ${designation} (${empCode}) in the ${department} department at ${company}.`,
          `It has been observed by management that recent conduct / attendance compliance fell short of established company policy guidelines. Please note that consistent punctuality, verified attendance compliance, and timely execution of assigned duties are mandatory terms of your ${employmentType} employment.`,
          `Corrective Action Required: With immediate effect from ${issueStr}, you are advised to ensure full compliance with company policies and reporting schedules. Your progress and adherence will be closely reviewed by your Reporting Manager and Human Resources over the next fifteen (15) days.`,
          `Please treat this communication with seriousness. Failure to demonstrate sustained improvement may result in further disciplinary action under company policy, up to and including termination of employment.`,
          `A copy of this notice is being placed in your official HR personnel file.`,
        ].join('\n\n'),
      };
  }
}

export function downloadHrLetterPdf(letter: HrLetterDraftPayload): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  doc.setCharSpace(0);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const contentWidth = pageWidth - margin * 2;
  const bottomSafeY = pageHeight - 54;

  const safeCompany = toPdfSafeText(letter.companyName || 'PeopleNest');
  const safeAddress = toPdfSafeText(letter.companyAddress || 'Corporate Headquarters');
  const safeType = toPdfSafeText(letter.letterType);
  const safeRef = toPdfSafeText(letter.referenceNumber || 'HR/REF/001');
  const safeDate = toPdfSafeText(formatLetterHumanDate(letter.issueDate));
  const safeEmpName = toPdfSafeText(letter.employeeName);
  const safeEmpCode = toPdfSafeText(letter.employeeCode);
  const safeDesg = toPdfSafeText(letter.designationTitle);
  const safeDept = toPdfSafeText(letter.departmentName);
  const safeEmail = toPdfSafeText(letter.email);
  const safeJoining = letter.joiningDate ? toPdfSafeText(formatLetterHumanDate(letter.joiningDate)) : '';
  const safeSubject = toPdfSafeText(letter.subject);
  const safeSignatory = toPdfSafeText(letter.signatoryName || 'Authorized Signatory');
  const safeSignatoryTitle = toPdfSafeText(letter.signatoryTitle || 'Human Resources');
  const fmt = (amount: number) => formatLetterCurrency(amount, letter.currency, true);

  const drawTopHeader = (isContinuation: boolean) => {
    doc.setFillColor(16, 42, 86);
    doc.rect(0, 0, pageWidth, isContinuation ? 50 : 84, 'F');

    const logoDataUrl = !isContinuation ? getCachedBrandWordmarkDataUrl() : null;
    let textStartX = margin;
    if (logoDataUrl) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(margin, 21, 86, 36, 4, 4, 'F');
        doc.addImage(logoDataUrl, 'JPEG', margin + 6, 26, 74, 24.6, undefined, 'FAST');
        textStartX = margin + 98;
      } catch {
        textStartX = margin;
      }
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isContinuation ? 13 : 17);
    doc.text(safeCompany, textStartX, isContinuation ? 31 : 36, {
      maxWidth: contentWidth - (textStartX - margin) - 170,
    });

    if (!isContinuation) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(203, 213, 225);
      doc.text(safeAddress, textStartX, 55, {
        maxWidth: contentWidth - (textStartX - margin) - 180,
      });
    }

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isContinuation ? 9 : 10);
    doc.text(safeType.toUpperCase(), pageWidth - margin, isContinuation ? 31 : 36, {
      align: 'right',
    });

    if (!isContinuation) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(191, 219, 254);
      doc.text('OFFICIAL HR CORRESPONDENCE', pageWidth - margin, 55, { align: 'right' });
    }
  };

  drawTopHeader(false);
  let y = 108;

  // Reference & Issue Date row
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(`Ref: ${safeRef}`, margin, y);
  doc.text(`Date: ${safeDate}`, pageWidth - margin, y, { align: 'right' });
  y += 16;

  // Recipient block
  const cardHeight = safeEmail ? 72 : 58;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.75);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentWidth, cardHeight, 5, 5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`To: ${safeEmpName} (${safeEmpCode})`, margin + 14, y + 20, {
    maxWidth: contentWidth - 180,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`${safeDesg} | ${safeDept}`, margin + 14, y + 38, {
    maxWidth: contentWidth - 180,
  });

  if (safeEmail) {
    doc.text(`Email: ${safeEmail}`, margin + 14, y + 55, {
      maxWidth: contentWidth - 180,
    });
  }

  if (safeJoining) {
    doc.text(`Date of Joining: ${safeJoining}`, pageWidth - margin - 14, y + 38, {
      align: 'right',
    });
  }

  y += cardHeight + 22;

  // Subject line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(16, 42, 86);
  const subjectLines = doc.splitTextToSize(`Subject: ${safeSubject}`, contentWidth) as string[];
  doc.text(subjectLines, margin, y);
  y += subjectLines.length * 14 + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.6);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > bottomSafeY) {
      doc.addPage();
      drawTopHeader(true);
      y = 74;
    }
  };

  // Body paragraphs
  const paragraphs = toPdfSafeText(letter.bodyText)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);

  for (const para of paragraphs) {
    const wrapped = doc.splitTextToSize(para, contentWidth) as string[];
    const needed = wrapped.length * 14.5 + 10;
    ensureSpace(needed);
    doc.text(wrapped, margin, y, { lineHeightFactor: 1.45 });
    y += wrapped.length * 14.5 + 10;
  }

  // Salary Structure Annexure Table
  if (letter.includeSalaryTable) {
    y += 6;
    ensureSpace(176);

    doc.setFillColor(16, 42, 86);
    doc.rect(margin, y, contentWidth, 22, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    const structTitle = toPdfSafeText(letter.salaryStructureName || 'Standard CTC Structure');
    doc.text(`ANNEXURE A: COMPENSATION BREAKDOWN (${structTitle})`, margin + 10, y + 14.5, {
      maxWidth: contentWidth - 20,
    });
    y += 22;

    doc.setFillColor(226, 232, 240);
    doc.rect(margin, y, contentWidth, 21, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(8.5);
    doc.text('SALARY COMPONENT', margin + 10, y + 14);
    doc.text('MONTHLY', pageWidth - margin - 115, y + 14, { align: 'right' });
    doc.text('ANNUAL', pageWidth - margin - 10, y + 14, { align: 'right' });
    y += 21;

    const rows: { label: string; monthly: number; annual: number; highlight?: boolean }[] = [
      { label: 'Basic Salary', monthly: letter.basicMonthly, annual: letter.basicMonthly * 12 },
      { label: 'House Rent Allowance (HRA)', monthly: letter.hraMonthly, annual: letter.hraMonthly * 12 },
      {
        label: 'Special & Other Allowances',
        monthly: letter.allowancesMonthly,
        annual: letter.allowancesMonthly * 12,
      },
      {
        label: 'Gross Salary / Total CTC',
        monthly: letter.grossMonthly,
        annual: letter.annualCtc,
        highlight: true,
      },
      {
        label: 'Estimated Net Monthly Take-Home',
        monthly: letter.netMonthly,
        annual: letter.netMonthly * 12,
      },
    ];

    for (const row of rows) {
      if (row.highlight) {
        doc.setFillColor(241, 245, 249);
        doc.rect(margin, y, contentWidth, 22, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(30, 41, 59);
      }
      doc.setFontSize(9);
      doc.text(row.label, margin + 10, y + 15);
      doc.text(fmt(row.monthly), pageWidth - margin - 115, y + 15, { align: 'right' });
      doc.text(fmt(row.annual), pageWidth - margin - 10, y + 15, { align: 'right' });
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.line(margin, y + 22, pageWidth - margin, y + 22);
      y += 22;
    }

    y += 14;
  }

  // Signatory block
  y += 12;
  ensureSpace(95);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`For ${safeCompany}`, margin, y);

  const showAcceptance =
    letter.letterType === 'Offer Letter' || letter.letterType === 'Appointment Letter';
  if (showAcceptance) {
    doc.text('Accepted & Acknowledged', pageWidth - margin, y, { align: 'right' });
  }

  y += 38;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.75);
  doc.line(margin, y, margin + 170, y);
  if (showAcceptance) {
    doc.line(pageWidth - margin - 170, y, pageWidth - margin, y);
  }

  y += 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(safeSignatory, margin, y);

  if (showAcceptance) {
    doc.text(safeEmpName, pageWidth - margin, y, { align: 'right' });
  }

  y += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(safeSignatoryTitle, margin, y);

  if (showAcceptance) {
    doc.text('Employee Signature & Date', pageWidth - margin, y, { align: 'right' });
  }

  // Stamp consistent footer on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(margin, pageHeight - 36, pageWidth - margin, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${safeCompany} | Confidential HR Document | Ref: ${safeRef}`,
      margin,
      pageHeight - 22
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 22, {
      align: 'right',
    });
  }

  const fileSlug = safeType.replace(/[^a-zA-Z0-9]+/g, '_');
  const codeSlug = (safeEmpCode || 'EMP').replace(/[^a-zA-Z0-9-]+/g, '_');
  const dateSlug = toPdfSafeText(letter.issueDate || 'date').replace(/[^0-9-]+/g, '');
  doc.save(`${fileSlug}_${codeSlug}_${dateSlug}.pdf`);
}
