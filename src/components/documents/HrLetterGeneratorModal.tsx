import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Download,
  Eye,
  FileSignature,
  FileText,
  IndianRupee,
  RefreshCw,
  Save,
  UserCheck,
  X,
} from 'lucide-react';
import { BRAND_LOGOS } from '../../data/branding';
import { useToast } from '../../context/ToastContext';
import {
  FirestoreHrLetterRecord,
  saveHrLetterRecord,
} from '../../services/growthDocsFirestore';
import {
  DEFAULT_COMPANY_ID,
  FirestoreCompany,
  FirestoreUserProfile,
} from '../../services/hrmsFirestore';
import type { FirestoreSalaryStructure } from '../../services/payrollFirestore';
import { getTodayIsoDate } from '../../services/timeAttendanceFirestore';
import {
  FirestoreEmployee,
  FirestoreEmployeePayrollBank,
  fetchEmployeeRestrictedDetails,
} from '../../services/workforceFirestore';
import {
  HR_LETTER_META,
  HR_LETTER_TYPES,
  HrLetterDraftPayload,
  HrLetterType,
  buildLetterReferenceNumber,
  buildTemplateSubjectAndBody,
  computeEmployeeSalaryBreakdown,
  downloadHrLetterPdf,
  formatLetterCurrency,
  formatLetterHumanDate,
} from '../../utils/hrLetterPdf';
import { Button } from '../ui/Button';

interface HrLetterGeneratorModalProps {
  open: boolean;
  editingLetter: FirestoreHrLetterRecord | null;
  employees: FirestoreEmployee[];
  salaryStructures: FirestoreSalaryStructure[];
  company: FirestoreCompany | null;
  userProfile: FirestoreUserProfile | null;
  onClose: () => void;
  onSaved?: (letterId: string) => void;
}

export function HrLetterGeneratorModal({
  open,
  editingLetter,
  employees,
  salaryStructures,
  company,
  userProfile,
  onClose,
  onSaved,
}: HrLetterGeneratorModalProps) {
  const { showToast } = useToast();
  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const todayIso = getTodayIsoDate();

  const sortedEmployees = useMemo(() => {
    return [...employees].sort((a, b) => {
      if (a.employmentStatus !== b.employmentStatus) {
        return a.employmentStatus === 'active' ? -1 : 1;
      }
      return a.fullName.localeCompare(b.fullName);
    });
  }, [employees]);

  const activeStructures = useMemo(
    () => salaryStructures.filter((s) => s.status === 'active'),
    [salaryStructures]
  );

  const defaultStructure = activeStructures[0] ?? salaryStructures[0] ?? null;

  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('editor');
  const [selectedEmpId, setSelectedEmpId] = useState<string>('');
  const [selectedStructureId, setSelectedStructureId] = useState<string>('');
  const [letterType, setLetterType] = useState<HrLetterType>('Offer Letter');
  const [referenceNumber, setReferenceNumber] = useState<string>('');
  const [issueDate, setIssueDate] = useState<string>(todayIso);
  const [companyName, setCompanyName] = useState<string>(company?.name || 'PeopleNest');
  const [companyAddress, setCompanyAddress] = useState<string>(
    company?.address || 'Corporate Headquarters'
  );
  const [email, setEmail] = useState<string>('');
  const [joiningDate, setJoiningDate] = useState<string>('');
  const [includeSalaryTable, setIncludeSalaryTable] = useState<boolean>(true);
  const [currency, setCurrency] = useState<'INR' | 'USD' | 'EUR' | 'GBP'>(
    company?.payrollCurrency || 'INR'
  );
  const [basicMonthly, setBasicMonthly] = useState<number>(25000);
  const [hraMonthly, setHraMonthly] = useState<number>(12500);
  const [allowancesMonthly, setAllowancesMonthly] = useState<number>(12500);
  const [netMonthly, setNetMonthly] = useState<number>(50000);
  const [salaryStructureName, setSalaryStructureName] = useState<string>('Standard CTC Structure');
  const [subject, setSubject] = useState<string>('');
  const [bodyText, setBodyText] = useState<string>('');
  const [signatoryName, setSignatoryName] = useState<string>(
    userProfile?.displayName || 'Authorized Signatory'
  );
  const [signatoryTitle, setSignatoryTitle] = useState<string>(
    userProfile?.jobTitle || 'Head of Human Resources'
  );

  const [loadingEmployeePii, setLoadingEmployeePii] = useState<boolean>(false);
  const [cachedPayroll, setCachedPayroll] = useState<FirestoreEmployeePayrollBank | null>(null);
  const [bodyManuallyEdited, setBodyManuallyEdited] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const initializedSessionKeyRef = useRef<string | null>(null);

  const selectedEmployee = useMemo(
    () => sortedEmployees.find((e) => e.id === selectedEmpId) ?? null,
    [sortedEmployees, selectedEmpId]
  );

  const selectedStructure = useMemo(
    () => salaryStructures.find((s) => s.id === selectedStructureId) ?? null,
    [salaryStructures, selectedStructureId]
  );

  const grossMonthly = Math.max(0, Math.round(basicMonthly + hraMonthly + allowancesMonthly));
  const annualCtc = Math.max(0, grossMonthly * 12);

  // Initialize state only when modal opens or switches target letter
  useEffect(() => {
    if (!open) {
      initializedSessionKeyRef.current = null;
      return;
    }
    const sessionKey = editingLetter ? `edit:${editingLetter.id}` : 'create:new';
    if (initializedSessionKeyRef.current === sessionKey) {
      return;
    }
    initializedSessionKeyRef.current = sessionKey;
    setMobilePane('editor');

    if (editingLetter) {
      setSelectedEmpId(editingLetter.employeeId);
      const matchedStruct = salaryStructures.find(
        (s) => `${s.name} (${s.code})` === editingLetter.salaryStructureName
      );
      setSelectedStructureId(matchedStruct?.id || '');
      setLetterType(editingLetter.letterType);
      setReferenceNumber(editingLetter.referenceNumber);
      setIssueDate(editingLetter.issueDate);
      setCompanyName(editingLetter.companyName);
      setCompanyAddress(editingLetter.companyAddress || '');
      setEmail(editingLetter.email || '');
      setJoiningDate(editingLetter.joiningDate || '');
      setIncludeSalaryTable(editingLetter.includeSalaryTable);
      setCurrency(editingLetter.currency);
      setBasicMonthly(editingLetter.basicMonthly);
      setHraMonthly(editingLetter.hraMonthly);
      setAllowancesMonthly(editingLetter.allowancesMonthly);
      setNetMonthly(editingLetter.netMonthly);
      setSalaryStructureName(editingLetter.salaryStructureName || 'Standard CTC Structure');
      setSubject(editingLetter.subject);
      setBodyText(editingLetter.bodyText);
      setSignatoryName(editingLetter.signatoryName);
      setSignatoryTitle(editingLetter.signatoryTitle);
      setBodyManuallyEdited(true);
      setCachedPayroll(null);
      return;
    }

    const firstEmp = sortedEmployees[0] ?? null;
    const initialEmpId = firstEmp?.id || '';
    const initialStructId = defaultStructure?.id || '';
    const initialCurrency = company?.payrollCurrency || 'INR';
    const initialCompany = company?.name || 'PeopleNest';
    const initialAddress = company?.address || 'Corporate Headquarters';
    const initialSignName = userProfile?.displayName || 'Authorized Signatory';
    const initialSignTitle = userProfile?.jobTitle || 'Human Resources';

    setSelectedEmpId(initialEmpId);
    setSelectedStructureId(initialStructId);
    setLetterType('Offer Letter');
    setIssueDate(todayIso);
    setCompanyName(initialCompany);
    setCompanyAddress(initialAddress);
    setCurrency(initialCurrency);
    setIncludeSalaryTable(true);
    setSignatoryName(initialSignName);
    setSignatoryTitle(initialSignTitle);
    setBodyManuallyEdited(false);
    setCachedPayroll(null);

    if (firstEmp) {
      const ref = buildLetterReferenceNumber('Offer Letter', firstEmp.employeeCode, todayIso);
      setReferenceNumber(ref);
      setJoiningDate(firstEmp.joiningDate || todayIso);
      const breakdown = computeEmployeeSalaryBreakdown(null, defaultStructure, initialCurrency);
      setBasicMonthly(breakdown.basicMonthly);
      setHraMonthly(breakdown.hraMonthly);
      setAllowancesMonthly(breakdown.allowancesMonthly);
      setNetMonthly(breakdown.netMonthly);
      setSalaryStructureName(breakdown.salaryStructureName);

      const generated = buildTemplateSubjectAndBody('Offer Letter', {
        employeeName: firstEmp.fullName,
        employeeCode: firstEmp.employeeCode,
        designationTitle: firstEmp.designationTitle,
        departmentName: firstEmp.departmentName,
        joiningDate: firstEmp.joiningDate || todayIso,
        email: '',
        workLocation: firstEmp.workLocation || 'Head Office',
        employmentType: firstEmp.employmentType || 'Full-Time',
        companyName: initialCompany,
        companyAddress: initialAddress,
        issueDate: todayIso,
        referenceNumber: ref,
        ...breakdown,
        signatoryName: initialSignName,
        signatoryTitle: initialSignTitle,
      });
      setSubject(generated.subject);
      setBodyText(generated.bodyText);
    }
  }, [
    open,
    editingLetter,
    sortedEmployees,
    salaryStructures,
    defaultStructure,
    company,
    userProfile,
    todayIso,
  ]);

  // Fetch restricted PII (email) and restricted Payroll (salary) when selected employee changes
  useEffect(() => {
    if (!open || !selectedEmpId || editingLetter) return;
    const emp = sortedEmployees.find((e) => e.id === selectedEmpId);
    if (!emp) return;

    let cancelled = false;
    setLoadingEmployeePii(true);
    setJoiningDate(emp.joiningDate || todayIso);

    fetchEmployeeRestrictedDetails(companyId, emp.id, true, true)
      .then(({ personal, payroll }) => {
        if (cancelled) return;
        const resolvedEmail = personal?.email || '';
        setEmail(resolvedEmail);
        setCachedPayroll(payroll);

        const struct =
          salaryStructures.find((s) => s.id === selectedStructureId) ?? defaultStructure;
        const breakdown = computeEmployeeSalaryBreakdown(payroll, struct, currency);
        setBasicMonthly(breakdown.basicMonthly);
        setHraMonthly(breakdown.hraMonthly);
        setAllowancesMonthly(breakdown.allowancesMonthly);
        setNetMonthly(breakdown.netMonthly);
        setSalaryStructureName(breakdown.salaryStructureName);

        const nextRef = buildLetterReferenceNumber(letterType, emp.employeeCode, issueDate);
        setReferenceNumber(nextRef);

        if (!bodyManuallyEdited) {
          const generated = buildTemplateSubjectAndBody(letterType, {
            employeeName: emp.fullName,
            employeeCode: emp.employeeCode,
            designationTitle: emp.designationTitle,
            departmentName: emp.departmentName,
            joiningDate: emp.joiningDate || todayIso,
            email: resolvedEmail,
            workLocation: emp.workLocation || 'Head Office',
            employmentType: emp.employmentType || 'Full-Time',
            companyName,
            companyAddress,
            issueDate,
            referenceNumber: nextRef,
            ...breakdown,
            signatoryName,
            signatoryTitle,
          });
          setSubject(generated.subject);
          setBodyText(generated.bodyText);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEmail('');
          setCachedPayroll(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingEmployeePii(false);
      });

    return () => {
      cancelled = true;
    };
    // Intentionally triggers specifically on employee selection while modal is open in create mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedEmpId, editingLetter, companyId]);

  const applyTemplateVars = (
    targetType: HrLetterType,
    overrides?: Partial<{
      basic: number;
      hra: number;
      allowances: number;
      net: number;
      structName: string;
      refNo: string;
      curr: 'INR' | 'USD' | 'EUR' | 'GBP';
    }>
  ) => {
    const emp = selectedEmployee;
    const empName = editingLetter?.employeeName || emp?.fullName || 'Employee Name';
    const empCode = editingLetter?.employeeCode || emp?.employeeCode || 'EMP-001';
    const desg = editingLetter?.designationTitle || emp?.designationTitle || 'Team Member';
    const dept = editingLetter?.departmentName || emp?.departmentName || 'General';

    const b = overrides?.basic ?? basicMonthly;
    const h = overrides?.hra ?? hraMonthly;
    const a = overrides?.allowances ?? allowancesMonthly;
    const g = Math.max(0, Math.round(b + h + a));
    const n = overrides?.net ?? netMonthly;
    const ctc = g * 12;

    const generated = buildTemplateSubjectAndBody(targetType, {
      employeeName: empName,
      employeeCode: empCode,
      designationTitle: desg,
      departmentName: dept,
      joiningDate: joiningDate || emp?.joiningDate || todayIso,
      email,
      workLocation: emp?.workLocation || 'Head Office',
      employmentType: emp?.employmentType || 'Full-Time',
      companyName,
      companyAddress,
      issueDate,
      referenceNumber: overrides?.refNo ?? referenceNumber,
      salaryStructureName: overrides?.structName ?? salaryStructureName,
      currency: overrides?.curr ?? currency,
      basicMonthly: b,
      hraMonthly: h,
      allowancesMonthly: a,
      grossMonthly: g,
      netMonthly: n,
      annualCtc: ctc,
      signatoryName,
      signatoryTitle,
    });
    setSubject(generated.subject);
    setBodyText(generated.bodyText);
    setBodyManuallyEdited(false);
  };

  const handleChangeTemplate = (nextType: HrLetterType) => {
    setLetterType(nextType);
    setIncludeSalaryTable(HR_LETTER_META[nextType].defaultIncludeSalaryTable);
    const empCode = editingLetter?.employeeCode || selectedEmployee?.employeeCode || 'EMP';
    const nextRef = editingLetter
      ? referenceNumber
      : buildLetterReferenceNumber(nextType, empCode, issueDate);
    if (!editingLetter) {
      setReferenceNumber(nextRef);
    }
    applyTemplateVars(nextType, { refNo: nextRef });
  };

  const handleChangeStructure = (structureId: string) => {
    setSelectedStructureId(structureId);
    const struct = salaryStructures.find((s) => s.id === structureId) ?? null;
    const breakdown = computeEmployeeSalaryBreakdown(cachedPayroll, struct, currency);
    setBasicMonthly(breakdown.basicMonthly);
    setHraMonthly(breakdown.hraMonthly);
    setAllowancesMonthly(breakdown.allowancesMonthly);
    setNetMonthly(breakdown.netMonthly);
    setSalaryStructureName(breakdown.salaryStructureName);

    if (!bodyManuallyEdited) {
      applyTemplateVars(letterType, {
        basic: breakdown.basicMonthly,
        hra: breakdown.hraMonthly,
        allowances: breakdown.allowancesMonthly,
        net: breakdown.netMonthly,
        structName: breakdown.salaryStructureName,
      });
    }
  };

  const handleNumericCompChange = (
    field: 'basic' | 'hra' | 'allowances' | 'net',
    rawVal: string
  ) => {
    const val = Math.max(0, Math.round(Number(rawVal) || 0));
    if (field === 'basic') {
      setBasicMonthly(val);
      setNetMonthly(val + hraMonthly + allowancesMonthly);
    } else if (field === 'hra') {
      setHraMonthly(val);
      setNetMonthly(basicMonthly + val + allowancesMonthly);
    } else if (field === 'allowances') {
      setAllowancesMonthly(val);
      setNetMonthly(basicMonthly + hraMonthly + val);
    } else {
      setNetMonthly(val);
    }
  };

  const buildDraftPayload = (): HrLetterDraftPayload | null => {
    const emp = selectedEmployee;
    const empId = editingLetter?.employeeId || emp?.id || '';
    const empCode = editingLetter?.employeeCode || emp?.employeeCode || '';
    const empName = editingLetter?.employeeName || emp?.fullName || '';
    const empUid = editingLetter?.employeeUid ?? emp?.linkedUid ?? '';
    const deptName = editingLetter?.departmentName || emp?.departmentName || 'General';
    const desgTitle = editingLetter?.designationTitle || emp?.designationTitle || 'Employee';

    if (!empId || !empName) {
      showToast({
        variant: 'warning',
        title: 'Select an employee first',
        description: 'Choose an active or onboarded employee to populate the official letter.',
      });
      return null;
    }
    if (subject.trim().length < 2 || bodyText.trim().length < 10) {
      showToast({
        variant: 'warning',
        title: 'Letter subject & body required',
        description: 'Ensure both the subject line and letter content are filled in.',
      });
      return null;
    }

    return {
      id: editingLetter?.id,
      employeeId: empId,
      employeeCode: empCode,
      employeeName: empName,
      employeeUid: empUid,
      departmentName: deptName,
      designationTitle: desgTitle,
      email: email.trim(),
      joiningDate: joiningDate.trim(),
      letterType,
      referenceNumber: referenceNumber.trim() || `HR/${todayIso}`,
      issueDate: issueDate || todayIso,
      companyName: companyName.trim() || 'PeopleNest',
      companyAddress: companyAddress.trim(),
      subject: subject.trim(),
      bodyText: bodyText.trim(),
      includeSalaryTable,
      salaryStructureName: salaryStructureName.trim() || 'Standard CTC Structure',
      currency,
      basicMonthly,
      hraMonthly,
      allowancesMonthly,
      grossMonthly,
      netMonthly,
      annualCtc,
      signatoryName: signatoryName.trim() || 'Authorized Signatory',
      signatoryTitle: signatoryTitle.trim() || 'Human Resources',
    };
  };

  const handleSaveAndExport = async (downloadPdfAfterSave: boolean) => {
    if (!userProfile) return;
    const payload = buildDraftPayload();
    if (!payload) return;

    setSaving(true);
    try {
      const savedId = await saveHrLetterRecord({
        companyId,
        letterId: editingLetter?.id,
        draft: payload,
        actor: userProfile,
      });

      if (downloadPdfAfterSave) {
        downloadHrLetterPdf({ ...payload, id: savedId });
      }

      showToast({
        variant: 'success',
        title: editingLetter
          ? downloadPdfAfterSave
            ? 'Letter updated & PDF downloaded'
            : 'Issued letter updated'
          : downloadPdfAfterSave
          ? 'HR letter issued & PDF downloaded'
          : 'HR letter saved to history',
        description: `${payload.letterType} (${payload.referenceNumber}) for ${payload.employeeName}.`,
      });
      onSaved?.(savedId);
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to save HR letter',
        description: err instanceof Error ? err.message : 'Insufficient permissions.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadOnly = () => {
    const payload = buildDraftPayload();
    if (!payload) return;
    downloadHrLetterPdf(payload);
    showToast({
      variant: 'success',
      title: 'A4 PDF generated',
      description: `${payload.letterType} downloaded for ${payload.employeeName}.`,
    });
  };

  if (!open) return null;

  const previewEmpName = editingLetter?.employeeName || selectedEmployee?.fullName || 'Employee Name';
  const previewEmpCode = editingLetter?.employeeCode || selectedEmployee?.employeeCode || 'EMP-001';
  const previewDesg =
    editingLetter?.designationTitle || selectedEmployee?.designationTitle || 'Designation';
  const previewDept =
    editingLetter?.departmentName || selectedEmployee?.departmentName || 'Department';
  const previewParagraphs = bodyText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const showAcceptance =
    letterType === 'Offer Letter' || letterType === 'Appointment Letter';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="HR Letter Generator"
    >
      <div className="flex h-[94vh] w-full max-w-[1340px] flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-900 text-white dark:bg-blue-600 shrink-0">
              <FileSignature className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {editingLetter
                  ? `Edit / Re-open: ${editingLetter.letterType} (${editingLetter.referenceNumber})`
                  : 'Official HR Letter Generator'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Auto-populates employee profile & Salary Structure compensation with live A4 PDF export
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Mobile pane switcher */}
            <div className="inline-flex lg:hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setMobilePane('editor')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  mobilePane === 'editor'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Editor
              </button>
              <button
                type="button"
                onClick={() => setMobilePane('preview')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  mobilePane === 'preview'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                A4 Preview
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close letter generator"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Two-Pane Body */}
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12">
          {/* Left Pane: Configuration & Letter Editor */}
          <div
            className={`lg:col-span-6 overflow-y-auto border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-5 ${
              mobilePane === 'preview' ? 'hidden lg:block' : 'block'
            }`}
          >
            {/* 1. Template Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300">
                  1. Select Letter Template
                </label>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {HR_LETTER_META[letterType].description}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {HR_LETTER_TYPES.map((type) => {
                  const active = letterType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => handleChangeTemplate(type)}
                      className={`flex items-center justify-between gap-1.5 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-navy-800 bg-navy-900 text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="truncate">{type}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Employee Selector & Auto-Filled Identity */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <UserCheck className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400" />
                  <span>2. Employee Selection & Auto-Populated Profile</span>
                </span>
                {loadingEmployeePii && (
                  <span className="text-[11px] text-blue-600 dark:text-blue-400">
                    Loading PII & salary...
                  </span>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Employee
                </label>
                <select
                  aria-label="Select employee for HR letter"
                  disabled={Boolean(editingLetter)}
                  value={selectedEmpId}
                  onChange={(e) => {
                    setBodyManuallyEdited(false);
                    setSelectedEmpId(e.target.value);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-70"
                >
                  {sortedEmployees.length === 0 ? (
                    <option value="">No employees available</option>
                  ) : (
                    sortedEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode}) · {emp.designationTitle} ·{' '}
                        {emp.departmentName}
                        {emp.employmentStatus === 'inactive' ? ' [Inactive]' : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Employee Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="employee@company.com"
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Joining Date
                  </label>
                  <input
                    type="date"
                    value={joiningDate}
                    onChange={(e) => setJoiningDate(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                  <span className="block text-slate-400">Code</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {previewEmpCode}
                  </span>
                </div>
                <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 truncate">
                  <span className="block text-slate-400">Designation</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {previewDesg}
                  </span>
                </div>
                <div className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 truncate">
                  <span className="block text-slate-400">Department</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {previewDept}
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Linked Salary Structure Breakdown */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <IndianRupee className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>3. Linked Salary Structure & Compensation</span>
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSalaryTable}
                    onChange={(e) => setIncludeSalaryTable(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  <span>Include Annexure A Table</span>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Salary Structure Template
                  </label>
                  <select
                    aria-label="Salary structure template"
                    value={selectedStructureId}
                    onChange={(e) => handleChangeStructure(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Default 50 / 25 / 25 Split ({salaryStructureName})</option>
                    {salaryStructures.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code}) — Basic {s.basicPct}%
                        {s.hraPct ? ` / HRA ${s.hraPct}%` : ''}
                        {s.allowancePct ? ` / Allow ${s.allowancePct}%` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Currency
                  </label>
                  <select
                    aria-label="Salary currency"
                    value={currency}
                    onChange={(e) =>
                      setCurrency(e.target.value as 'INR' | 'USD' | 'EUR' | 'GBP')
                    }
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Basic (Mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={basicMonthly}
                    onChange={(e) => handleNumericCompChange('basic', e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    HRA (Mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={hraMonthly}
                    onChange={(e) => handleNumericCompChange('hra', e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Allowances (Mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={allowancesMonthly}
                    onChange={(e) => handleNumericCompChange('allowances', e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Net Pay (Mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={netMonthly}
                    onChange={(e) => handleNumericCompChange('net', e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Gross Monthly: </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatLetterCurrency(grossMonthly, currency)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Annual CTC: </span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatLetterCurrency(annualCtc, currency)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => applyTemplateVars(letterType)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-navy-700 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Sync Amounts to Body</span>
                </button>
              </div>
            </div>

            {/* 4. Company Letterhead & Signatory */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Building2 className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400" />
                <span>4. Company Header, Issue Date & Authorized Signatory</span>
              </span>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Company Name
                  </label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Company Header / Office Address
                  </label>
                  <input
                    type="text"
                    value={companyAddress}
                    onChange={(e) => setCompanyAddress(e.target.value)}
                    placeholder="Corporate Headquarters"
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Reference Number
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Authorized Signatory Name
                  </label>
                  <input
                    type="text"
                    value={signatoryName}
                    onChange={(e) => setSignatoryName(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Signatory Designation
                  </label>
                  <input
                    type="text"
                    value={signatoryTitle}
                    onChange={(e) => setSignatoryTitle(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* 5. Editable Subject & Letter Content */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <FileText className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400" />
                  <span>5. Subject & Editable Letter Content</span>
                </span>
                <button
                  type="button"
                  onClick={() => applyTemplateVars(letterType)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-navy-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Reset Template Text</span>
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Subject Line
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setBodyManuallyEdited(true);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Letter Body (Separate paragraphs with a blank line)
                </label>
                <textarea
                  rows={10}
                  value={bodyText}
                  onChange={(e) => {
                    setBodyText(e.target.value);
                    setBodyManuallyEdited(true);
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-xs leading-relaxed text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Right Pane: Live A4 Letterhead Preview */}
          <div
            className={`lg:col-span-6 overflow-y-auto bg-slate-100 dark:bg-slate-950 p-4 sm:p-6 ${
              mobilePane === 'editor' ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="mb-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Eye className="h-3.5 w-3.5" />
                <span>Live A4 Print & PDF Preview</span>
              </span>
              <span className="font-mono text-[11px]">210 × 297 mm</span>
            </div>

            {/* A4 Sheet */}
            <div className="mx-auto w-full max-w-[610px] rounded-md border border-slate-300 bg-white text-slate-900 shadow-xl overflow-hidden">
              {/* Navy Letterhead Banner */}
              <div className="bg-[#102a56] px-7 py-5 text-white flex items-start justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="rounded-md bg-white px-2 py-1 shrink-0">
                    <img
                      src={BRAND_LOGOS.horizontalWordmark}
                      alt="BIMACE logo"
                      className="h-6 w-auto object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-lg font-bold tracking-tight truncate">
                      {companyName || 'PeopleNest'}
                    </h4>
                    <p className="mt-0.5 text-[11px] text-slate-300 leading-snug">
                      {companyAddress || 'Corporate Headquarters'}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-white">
                    {letterType}
                  </p>
                  <p className="mt-0.5 text-[10px] uppercase tracking-wider text-blue-200">
                    Official HR Correspondence
                  </p>
                </div>
              </div>

              {/* Letter Content Area */}
              <div className="px-7 py-6 space-y-4 text-[12px] leading-relaxed text-slate-800">
                {/* Ref & Date */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
                  <span className="font-mono">Ref: {referenceNumber || 'HR/REF/001'}</span>
                  <span>Date: {formatLetterHumanDate(issueDate)}</span>
                </div>

                {/* Recipient Card */}
                <div className="rounded border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[12px] font-bold text-slate-900">
                      To: {previewEmpName} ({previewEmpCode})
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {previewDesg} · {previewDept}
                    </p>
                    {email && (
                      <p className="text-[11px] text-slate-600">Email: {email}</p>
                    )}
                  </div>
                  {joiningDate && (
                    <div className="text-right text-[11px] text-slate-600">
                      <span className="block text-[10px] uppercase tracking-wide text-slate-400">
                        Date of Joining
                      </span>
                      <span className="font-medium text-slate-800">
                        {formatLetterHumanDate(joiningDate)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Subject Line */}
                <div className="border-b border-slate-200 pb-2">
                  <p className="text-[12.5px] font-bold text-[#102a56]">
                    Subject: {subject || letterType}
                  </p>
                </div>

                {/* Body Paragraphs */}
                <div className="space-y-3 text-[11.5px] leading-[1.6] text-slate-800">
                  {previewParagraphs.length === 0 ? (
                    <p className="italic text-slate-400">Enter letter content in the editor...</p>
                  ) : (
                    previewParagraphs.map((para, idx) => (
                      <p key={idx} className="whitespace-pre-line">
                        {para}
                      </p>
                    ))
                  )}
                </div>

                {/* Optional Salary Annexure Table */}
                {includeSalaryTable && (
                  <div className="pt-2">
                    <div className="bg-[#102a56] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-wide text-white">
                      Annexure A: Compensation Breakdown ({salaryStructureName})
                    </div>
                    <table className="w-full border-collapse border border-slate-200 text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800">
                          <th className="border-b border-slate-200 px-3 py-1.5 text-left font-semibold">
                            Salary Component
                          </th>
                          <th className="border-b border-slate-200 px-3 py-1.5 text-right font-semibold">
                            Monthly
                          </th>
                          <th className="border-b border-slate-200 px-3 py-1.5 text-right font-semibold">
                            Annual
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="border-b border-slate-100 px-3 py-1.5">Basic Salary</td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(basicMonthly, currency)}
                          </td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(basicMonthly * 12, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-b border-slate-100 px-3 py-1.5">
                            House Rent Allowance (HRA)
                          </td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(hraMonthly, currency)}
                          </td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(hraMonthly * 12, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="border-b border-slate-100 px-3 py-1.5">
                            Special & Other Allowances
                          </td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(allowancesMonthly, currency)}
                          </td>
                          <td className="border-b border-slate-100 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(allowancesMonthly * 12, currency)}
                          </td>
                        </tr>
                        <tr className="bg-slate-50 font-bold text-slate-900">
                          <td className="border-b border-slate-200 px-3 py-1.5">
                            Gross Salary / Total CTC
                          </td>
                          <td className="border-b border-slate-200 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(grossMonthly, currency)}
                          </td>
                          <td className="border-b border-slate-200 px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatLetterCurrency(annualCtc, currency)}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1.5 text-slate-700">
                            Estimated Net Monthly Take-Home
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {formatLetterCurrency(netMonthly, currency)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600">
                            {formatLetterCurrency(netMonthly * 12, currency)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Signatory & Optional Acceptance Block */}
                <div className="pt-6 grid grid-cols-2 gap-6 items-end">
                  <div>
                    <p className="text-[11px] text-slate-600">
                      For {companyName || 'PeopleNest'}
                    </p>
                    <div className="mt-9 border-t border-slate-400 pt-1.5 w-44">
                      <p className="text-[11.5px] font-bold text-slate-900">
                        {signatoryName || 'Authorized Signatory'}
                      </p>
                      <p className="text-[10.5px] text-slate-600">
                        {signatoryTitle || 'Human Resources'}
                      </p>
                    </div>
                  </div>

                  {showAcceptance && (
                    <div className="flex flex-col items-end text-right">
                      <p className="text-[11px] text-slate-600">Accepted & Acknowledged</p>
                      <div className="mt-9 border-t border-slate-400 pt-1.5 w-44">
                        <p className="text-[11.5px] font-bold text-slate-900">{previewEmpName}</p>
                        <p className="text-[10.5px] text-slate-600">
                          Employee Signature & Date
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* A4 Preview Footer */}
              <div className="border-t border-slate-200 bg-slate-50 px-7 py-2.5 flex items-center justify-between text-[10px] text-slate-500">
                <span>
                  {companyName || 'PeopleNest'} · Confidential HR Document · Ref:{' '}
                  {referenceNumber || 'HR/REF/001'}
                </span>
                <span>Page 1</span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Saving records lightweight history in PeopleNest so Admins can re-open or re-download PDF anytime.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={handleDownloadOnly}
              disabled={saving}
            >
              Download PDF
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Save className="h-3.5 w-3.5" />}
              onClick={() => void handleSaveAndExport(false)}
              disabled={saving}
            >
              {saving ? 'Saving...' : editingLetter ? 'Update History' : 'Save to History'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<FileSignature className="h-3.5 w-3.5" />}
              onClick={() => void handleSaveAndExport(true)}
              disabled={saving}
            >
              {saving
                ? 'Saving...'
                : editingLetter
                ? 'Update & Download PDF'
                : 'Save & Download PDF'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
