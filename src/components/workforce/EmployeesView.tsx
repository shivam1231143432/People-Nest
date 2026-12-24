import React, { useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  ScanFace,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmployeeFormValues, employeeFormSchema } from '../../lib/validation';
import {
  FirestoreFaceProfile,
  resetEmployeeFaceProfile,
} from '../../services/faceVerificationFirestore';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import { TargetAttendanceEmployee } from '../../services/timeAttendanceFirestore';
import {
  createEmployee,
  fetchEmployeeRestrictedDetails,
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
  FirestoreEmployeePayrollBank,
  FirestoreEmployeePersonalPII,
  toggleEmployeeStatus,
  updateEmployee,
} from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import {
  downloadEmployeeImportTemplate,
  exportEmployeesToExcel,
  ParsedExcelResult,
  parseEmployeeExcelFile,
} from '../../utils/excelWorkforce';
import { FaceVerificationModal } from '../time/FaceVerificationModal';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';

interface EmployeesViewProps {
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  designations: FirestoreDesignation[];
  faceProfiles?: FirestoreFaceProfile[];
  loading: boolean;
  effectiveRole: UserRole;
}

export function EmployeesView({
  employees,
  departments,
  designations,
  faceProfiles = [],
  loading,
  effectiveRole,
}: EmployeesViewProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [desgFilter, setDesgFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Form Modal
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [formTab, setFormTab] = useState<'work' | 'personal' | 'payroll'>('work');
  const [editingEmp, setEditingEmp] = useState<FirestoreEmployee | null>(null);
  const [saving, setSaving] = useState(false);

  // Detail Drawer
  const [detailEmp, setDetailEmp] = useState<FirestoreEmployee | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailPersonal, setDetailPersonal] = useState<FirestoreEmployeePersonalPII | null>(null);
  const [detailPayroll, setDetailPayroll] = useState<FirestoreEmployeePayrollBank | null>(null);

  // Biometric Face Enrollment / Reset
  const [enrollTargetEmp, setEnrollTargetEmp] = useState<FirestoreEmployee | null>(null);
  const [resettingFaceId, setResettingFaceId] = useState<string | null>(null);

  // Status Confirmation
  const [statusTarget, setStatusTarget] = useState<FirestoreEmployee | null>(null);

  // Excel Import Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [parsedImport, setParsedImport] = useState<ParsedExcelResult | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canManage =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canViewRestrictedPayroll = canManage;
  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;

  const form = useForm<EmployeeFormValues>({
    resolver: zodResolver(employeeFormSchema),
    defaultValues: {
      employeeCode: '',
      fullName: '',
      photoUrl: '',
      gender: 'Prefer not to say',
      joiningDate: new Date().toISOString().slice(0, 10),
      departmentId: '',
      designationId: '',
      managerId: '',
      employmentType: 'Full-Time',
      employmentStatus: 'active',
      workLocation: 'Head Office',
      email: '',
      phone: '',
      dateOfBirth: '',
      address: '',
      emergencyContact: '',
      basicSalary: 50000,
      bankName: '',
      accountNumber: '',
      ifscCode: '',
      panNumber: '',
    },
  });

  const scopedEmployees = useMemo(() => {
    if (effectiveRole === UserRole.MANAGER && userProfile?.role === UserRole.SUPER_ADMIN) {
      return employees.filter(
        (e) => e.managerUid === userProfile.uid || (departments[0] ? e.departmentId === departments[0].id : true)
      );
    }
    if (effectiveRole === UserRole.EMPLOYEE && userProfile?.role === UserRole.SUPER_ADMIN) {
      return employees.slice(0, 1);
    }
    return employees;
  }, [employees, departments, effectiveRole, userProfile]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedEmployees.filter((emp) => {
      if (deptFilter !== 'all' && emp.departmentId !== deptFilter) return false;
      if (desgFilter !== 'all' && emp.designationId !== desgFilter) return false;
      if (statusFilter !== 'all' && emp.employmentStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeCode.toLowerCase().includes(q) ||
        emp.workLocation.toLowerCase().includes(q) ||
        emp.designationTitle.toLowerCase().includes(q)
      );
    });
  }, [scopedEmployees, deptFilter, desgFilter, statusFilter, search]);

  const openAddModal = () => {
    if (departments.length === 0 || designations.length === 0) {
      showToast({
        variant: 'warning',
        title: 'Setup Departments & Designations first',
        description: 'Create at least one department and job title before adding employees.',
      });
      return;
    }
    setEditingEmp(null);
    setFormTab('work');
    form.reset({
      employeeCode: `PN-${1005 + employees.length}`,
      fullName: '',
      photoUrl: '',
      gender: 'Prefer not to say',
      joiningDate: new Date().toISOString().slice(0, 10),
      departmentId: departments[0].id,
      designationId: designations[0].id,
      managerId: '',
      employmentType: 'Full-Time',
      employmentStatus: 'active',
      workLocation: 'Head Office',
      email: '',
      phone: '',
      dateOfBirth: '',
      address: '',
      emergencyContact: '',
      basicSalary: 60000,
      bankName: '',
      accountNumber: '',
      ifscCode: '',
      panNumber: '',
    });
    setFormModalOpen(true);
  };

  const openEditModal = async (emp: FirestoreEmployee) => {
    setEditingEmp(emp);
    setFormTab('work');
    setFormModalOpen(true);
    try {
      const restricted = await fetchEmployeeRestrictedDetails(
        companyId,
        emp.id,
        canViewRestrictedPayroll,
        canManage || emp.linkedUid === userProfile?.uid
      );
      form.reset({
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        photoUrl: emp.photoUrl ?? '',
        gender: emp.gender,
        joiningDate: emp.joiningDate,
        departmentId: emp.departmentId,
        designationId: emp.designationId,
        managerId: emp.managerId ?? '',
        employmentType: emp.employmentType,
        employmentStatus: emp.employmentStatus,
        workLocation: emp.workLocation,
        email: restricted.personal?.email ?? '',
        phone: restricted.personal?.phone ?? '',
        dateOfBirth: restricted.personal?.dateOfBirth ?? '',
        address: restricted.personal?.address ?? '',
        emergencyContact: restricted.personal?.emergencyContact ?? '',
        basicSalary: restricted.payroll?.basicSalary ?? 0,
        bankName: restricted.payroll?.bankName ?? '',
        accountNumber: restricted.payroll?.accountNumber ?? '',
        ifscCode: restricted.payroll?.ifscCode ?? '',
        panNumber: restricted.payroll?.panNumber ?? '',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not load restricted profile fields',
        description: err instanceof Error ? err.message : 'Access denied.',
      });
    }
  };

  const openDetailDrawer = async (emp: FirestoreEmployee) => {
    const canReadPersonal = canManage || emp.linkedUid === userProfile?.uid;
    setDetailEmp(emp);
    setDetailPersonal(null);
    setDetailPayroll(null);
    if (!canReadPersonal && !canViewRestrictedPayroll) {
      setDetailLoading(false);
      return;
    }
    setDetailLoading(true);
    try {
      const res = await fetchEmployeeRestrictedDetails(
        companyId,
        emp.id,
        canViewRestrictedPayroll,
        canReadPersonal
      );
      setDetailPersonal(res.personal);
      setDetailPayroll(res.payroll);
    } catch {
      // Restricted subcollections stay hidden for unauthorized roles
    } finally {
      setDetailLoading(false);
    }
  };

  const handleInvalidSubmit = (errors: Record<string, unknown>) => {
    const workKeys = [
      'employeeCode',
      'fullName',
      'departmentId',
      'designationId',
      'joiningDate',
      'workLocation',
    ];
    const personalKeys = ['email', 'phone', 'dateOfBirth', 'address', 'emergencyContact'];
    if (workKeys.some((k) => k in errors)) {
      setFormTab('work');
    } else if (personalKeys.some((k) => k in errors)) {
      setFormTab('personal');
    } else {
      setFormTab('payroll');
    }
    showToast({
      variant: 'warning',
      title: 'Please complete required employee fields',
      description: 'Highlighted fields need valid values before saving.',
    });
  };

  const handleSaveEmployee = async (values: EmployeeFormValues) => {
    if (!userProfile) return;
    const dept = departments.find((d) => d.id === values.departmentId);
    const desg = designations.find((d) => d.id === values.designationId);
    if (!dept || !desg) {
      showToast({ variant: 'error', title: 'Select valid department and designation' });
      return;
    }
    const managerEmp = employees.find((e) => e.id === values.managerId);
    setSaving(true);
    try {
      if (editingEmp) {
        await updateEmployee(companyId, editingEmp, values, dept, desg, managerEmp, userProfile);
        showToast({
          variant: 'success',
          title: 'Employee updated',
          description: `${values.fullName} (${values.employeeCode}) saved.`,
        });
      } else {
        await createEmployee(companyId, values, dept, desg, managerEmp, userProfile);
        showToast({
          variant: 'success',
          title: 'Employee added',
          description: `${values.fullName} onboarded to ${dept.name}.`,
        });
      }
      setFormModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Check form inputs and permissions.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmStatusToggle = async () => {
    if (!statusTarget || !userProfile) return;
    const nextStatus = statusTarget.employmentStatus === 'active' ? 'inactive' : 'active';
    const target = statusTarget;
    setStatusTarget(null);
    try {
      await toggleEmployeeStatus(companyId, target, nextStatus, userProfile);
      showToast({
        variant: nextStatus === 'inactive' ? 'warning' : 'success',
        title: nextStatus === 'inactive' ? 'Employee deactivated' : 'Employee reactivated',
        description: `${target.fullName} (${target.employeeCode})`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    }
  };

  const toTargetAttendanceEmployee = (emp: FirestoreEmployee): TargetAttendanceEmployee => ({
    id: emp.id,
    employeeCode: emp.employeeCode,
    fullName: emp.fullName,
    employeeUid: emp.linkedUid || userProfile?.uid || '',
    managerUid: emp.managerUid ?? '',
    departmentId: emp.departmentId,
    departmentName: emp.departmentName,
  });

  const handleResetFaceProfile = async (profile: FirestoreFaceProfile) => {
    if (!userProfile) return;
    setResettingFaceId(profile.id);
    try {
      await resetEmployeeFaceProfile({
        companyId,
        profile,
        actor: userProfile,
      });
      showToast({
        variant: 'warning',
        title: `Face profile reset · ${profile.employeeName}`,
        description: 'Employee will be required to enroll a new face selfie on next Clock-In.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Reset failed',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setResettingFaceId(null);
    }
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const parsed = await parseEmployeeExcelFile(file, departments, designations);
    setParsedImport(parsed);
  };

  const handleCommitExcelImport = async () => {
    if (!parsedImport || parsedImport.validRows.length === 0 || !userProfile) return;
    setImporting(true);
    let importedCount = 0;
    try {
      for (const row of parsedImport.validRows) {
        await createEmployee(
          companyId,
          row.values,
          row.department,
          row.designation,
          undefined,
          userProfile
        );
        importedCount += 1;
      }
      showToast({
        variant: 'success',
        title: `Imported ${importedCount} employees`,
        description: 'Records added to directory and restricted subcollections.',
      });
      setImportModalOpen(false);
      setParsedImport(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Bulk import interrupted',
        description: err instanceof Error ? err.message : 'Error during import.',
      });
    } finally {
      setImporting(false);
    }
  };

  const columns: TableColumn<FirestoreEmployee>[] = [
    {
      key: 'employeeCode',
      header: 'Employee ID',
      sortable: true,
      sortValue: (e) => e.employeeCode,
      render: (e) => (
        <span className="font-mono text-xs font-semibold text-navy-800 dark:text-blue-400">
          {e.employeeCode}
        </span>
      ),
    },
    {
      key: 'fullName',
      header: 'Employee',
      sortable: true,
      sortValue: (e) => e.fullName,
      render: (e) => (
        <div className="flex items-center gap-2.5">
          <Avatar src={e.photoUrl} name={e.fullName} size="sm" />
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100">{e.fullName}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {e.workLocation} · {e.employmentType}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'departmentName',
      header: 'Department',
      sortable: true,
      sortValue: (e) => e.departmentName,
      render: (e) => <span>{e.departmentName}</span>,
    },
    {
      key: 'designationTitle',
      header: 'Designation',
      sortable: true,
      sortValue: (e) => e.designationTitle,
      render: (e) => <span>{e.designationTitle}</span>,
    },
    {
      key: 'joiningDate',
      header: 'Joined',
      sortable: true,
      sortValue: (e) => e.joiningDate,
      render: (e) => (
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
          {e.joiningDate}
        </span>
      ),
    },
    {
      key: 'employmentStatus',
      header: 'Status',
      render: (e) => (
        <span
          className={
            e.employmentStatus === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : 'font-medium text-slate-500 dark:text-slate-400'
          }
        >
          {e.employmentStatus === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (e) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => void openDetailDrawer(e)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Eye className="h-3 w-3" />
            <span>View</span>
          </button>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => void openEditModal(e)}
                aria-label={`Edit ${e.fullName}`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-navy-50 dark:hover:bg-navy-950/40 cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusTarget(e)}
                aria-label={
                  e.employmentStatus === 'active'
                    ? `Deactivate ${e.fullName}`
                    : `Reactivate ${e.fullName}`
                }
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
              >
                <Power className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Search, Filters & Actions Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, ID, or location..."
                aria-label="Search employees"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>

            <select
              aria-label="Filter by department"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by designation"
              value={desgFilter}
              onChange={(e) => setDesgFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Designations</option>
              {designations.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by employment status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => {
                  setParsedImport(null);
                  setImportModalOpen(true);
                }}
              >
                Import Excel
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={filteredEmployees.length === 0}
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={() => {
                exportEmployeesToExcel(filteredEmployees);
                showToast({
                  variant: 'success',
                  title: 'Employee directory exported',
                  description: `Exported ${filteredEmployees.length} records to Excel (.xlsx).`,
                });
              }}
            >
              Export Excel
            </Button>
            {canManage && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={openAddModal}
              >
                Add Employee
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Employee Data Table */}
      <DataTable
        columns={columns}
        data={filteredEmployees}
        rowKey={(e) => e.id}
        loading={loading}
        emptyTitle="No employees found"
        emptyDescription="Add employees individually or import from Excel after configuring departments and designations."
        emptyActionLabel={canManage ? 'Add First Employee' : undefined}
        onEmptyAction={canManage ? openAddModal : undefined}
      />

      {/* Employee Detail Slide-Over Drawer */}
      {detailEmp && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div className="flex items-center gap-3">
                <Avatar src={detailEmp.photoUrl} name={detailEmp.fullName} size="md" />
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    {detailEmp.fullName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{detailEmp.employeeCode}</span> · {detailEmp.designationTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailEmp(null)}
                aria-label="Close employee details"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Employment Profile */}
              <section className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Employment & Organization
                </h4>
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs">
                  <div>
                    <span className="text-slate-500">Department</span>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {detailEmp.departmentName}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Reporting Manager</span>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {detailEmp.managerName || '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Joining Date</span>
                    <p className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                      {detailEmp.joiningDate}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Work Location</span>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {detailEmp.workLocation}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Employment Type</span>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {detailEmp.employmentType}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Status</span>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 capitalize">
                      {detailEmp.employmentStatus}
                    </p>
                  </div>
                </div>
              </section>

              {/* Biometric Face Recognition Profile */}
              {(() => {
                const detailFaceProfile =
                  faceProfiles.find((p) => p.id === detailEmp.id) ?? null;
                const canEnrollThisEmployee = canManage;

                return (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        Biometric Face Recognition Profile
                      </h4>
                      <span
                        className={`text-xs font-medium ${
                          detailFaceProfile?.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : detailFaceProfile?.status === 'reset'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {detailFaceProfile?.status === 'active'
                          ? 'Active'
                          : detailFaceProfile?.status === 'reset'
                          ? 'Reset Pending'
                          : 'Not Enrolled'}
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      {detailFaceProfile?.referenceImageDataUrl ? (
                        <div className="flex items-center gap-3">
                          <img
                            src={detailFaceProfile.referenceImageDataUrl}
                            alt={`Enrolled portrait for ${detailEmp.fullName}`}
                            referrerPolicy="no-referrer"
                            className="h-14 w-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                          <div className="min-w-0 flex-1 text-xs space-y-0.5">
                            <p className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>
                                Mandatory clock-in/out match active ·{' '}
                                <span className="font-mono tabular-nums">
                                  {detailFaceProfile.enrollmentConfidence}%
                                </span>{' '}
                                clarity
                              </span>
                            </p>
                            <p className="text-slate-500 dark:text-slate-400 truncate">
                              Enrolled by {detailFaceProfile.enrolledByName}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          No reference face portrait stored yet. Employee will enroll automatically on their next verified Clock-In or HR can capture one now.
                        </p>
                      )}

                      {(canEnrollThisEmployee || (canManage && detailFaceProfile?.status === 'active')) && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {canEnrollThisEmployee && (
                            <Button
                              variant="secondary"
                              size="sm"
                              leftIcon={<ScanFace className="h-3.5 w-3.5" />}
                              onClick={() => setEnrollTargetEmp(detailEmp)}
                            >
                              {detailFaceProfile?.status === 'active'
                                ? 'Update Face via Camera'
                                : 'Enroll Face via Camera'}
                            </Button>
                          )}
                          {canManage && detailFaceProfile?.status === 'active' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={resettingFaceId === detailFaceProfile.id}
                              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                              onClick={() => void handleResetFaceProfile(detailFaceProfile)}
                            >
                              {resettingFaceId === detailFaceProfile.id
                                ? 'Resetting...'
                                : 'Reset Face Profile'}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* Personal & Emergency Contact */}
              <section className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Personal & Emergency Contact
                </h4>
                {detailLoading ? (
                  <div className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                ) : detailPersonal ? (
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs">
                    <div>
                      <span className="text-slate-500">Email</span>
                      <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 truncate">
                        {detailPersonal.email}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Phone</span>
                      <p className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                        {detailPersonal.phone || '—'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Date of Birth</span>
                      <p className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                        {detailPersonal.dateOfBirth || '—'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Emergency Contact</span>
                      <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {detailPersonal.emergencyContact || '—'}
                      </p>
                    </div>
                    <div className="col-span-2">
                      <span className="text-slate-500">Address</span>
                      <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {detailPersonal.address || '—'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>Personal PII is restricted to HR Admin, Super Admin, and the employee.</span>
                  </div>
                )}
              </section>

              {/* Restricted Salary & Bank Information */}
              <section className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Salary & Bank Details (Restricted)
                </h4>
                {!canViewRestrictedPayroll ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>
                      Compensation and bank details are strictly restricted to Super Admin and HR Admin roles.
                    </span>
                  </div>
                ) : detailLoading ? (
                  <div className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                ) : detailPayroll ? (
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs">
                    <div>
                      <span className="text-slate-500">Monthly Basic</span>
                      <p className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        ₹{detailPayroll.basicSalary.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Annual CTC</span>
                      <p className="mt-0.5 font-mono font-semibold tabular-nums text-navy-800 dark:text-blue-400">
                        ₹{(detailPayroll.basicSalary * 12).toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Bank / Account</span>
                      <p className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                        {detailPayroll.bankName || '—'} · {detailPayroll.accountNumber || '—'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">IFSC / PAN</span>
                      <p className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                        {detailPayroll.ifscCode || '—'} · {detailPayroll.panNumber || '—'}
                      </p>
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Employee Modal */}
      {formModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-6 py-4">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingEmp ? `Edit ${editingEmp.fullName}` : 'Add New Employee'}
              </h3>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-1 border-b border-slate-100 dark:border-slate-800 px-6 py-2.5 bg-slate-50/70 dark:bg-slate-950/50">
              {(
                [
                  { id: 'work', label: 'Work & Role' },
                  { id: 'personal', label: 'Personal & Contact' },
                  { id: 'payroll', label: 'Salary & Bank (Restricted)' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFormTab(t.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    formTab === t.id
                      ? 'bg-navy-900 text-white dark:bg-navy-600'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={form.handleSubmit(handleSaveEmployee, handleInvalidSubmit)}
              className="flex-1 overflow-y-auto p-6 space-y-4"
            >
              {formTab === 'work' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Employee ID</label>
                    <input
                      type="text"
                      {...form.register('employeeCode')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                    />
                    {form.formState.errors.employeeCode && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {form.formState.errors.employeeCode.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Full Name</label>
                    <input
                      type="text"
                      {...form.register('fullName')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    />
                    {form.formState.errors.fullName && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {form.formState.errors.fullName.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Department</label>
                    <select
                      {...form.register('departmentId')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Designation</label>
                    <select
                      {...form.register('designationId')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      {designations.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.title} ({g.departmentName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Reporting Manager</label>
                    <select
                      {...form.register('managerId')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      <option value="">None / Executive</option>
                      {employees
                        .filter((e) => e.id !== editingEmp?.id)
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.fullName} ({e.employeeCode})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Joining Date</label>
                    <input
                      type="date"
                      {...form.register('joiningDate')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Employment Type</label>
                    <select
                      {...form.register('employmentType')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      <option value="Full-Time">Full-Time</option>
                      <option value="Part-Time">Part-Time</option>
                      <option value="Contract">Contract</option>
                      <option value="Intern">Intern</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Work Location</label>
                    <input
                      type="text"
                      {...form.register('workLocation')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Gender</label>
                    <select
                      {...form.register('gender')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Non-Binary">Non-Binary</option>
                      <option value="Prefer not to say">Prefer not to say</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Status</label>
                    <select
                      {...form.register('employmentStatus')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>
              )}

              {formTab === 'personal' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Email Address</label>
                    <input
                      type="email"
                      {...form.register('email')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    />
                    {form.formState.errors.email && (
                      <p className="mt-1 text-[11px] text-red-600">
                        {form.formState.errors.email.message}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Phone Number</label>
                    <input
                      type="text"
                      {...form.register('phone')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Date of Birth</label>
                    <input
                      type="date"
                      {...form.register('dateOfBirth')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Emergency Contact</label>
                    <input
                      type="text"
                      {...form.register('emergencyContact')}
                      placeholder="Name & phone number"
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium mb-1">Residential Address</label>
                    <textarea
                      rows={2}
                      {...form.register('address')}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                    />
                  </div>
                </div>
              )}

              {formTab === 'payroll' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium mb-1">Monthly Basic Salary</label>
                    <input
                      type="number"
                      {...form.register('basicSalary', { valueAsNumber: true })}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Bank Name</label>
                    <input
                      type="text"
                      {...form.register('bankName')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Account Number</label>
                    <input
                      type="text"
                      {...form.register('accountNumber')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">IFSC Code</label>
                    <input
                      type="text"
                      {...form.register('ifscCode')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">PAN Number</label>
                    <input
                      type="text"
                      {...form.register('panNumber')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
                <p className="text-[11px] text-slate-500">
                  {Object.keys(form.formState.errors).length > 0
                    ? 'Check required fields across tabs (e.g. Email on Personal tab).'
                    : 'All fields validated against schema rules.'}
                </p>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setFormModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm" disabled={saving}>
                    {saving ? 'Saving...' : editingEmp ? 'Save Changes' : 'Create Employee'}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Bulk Import Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-navy-700 dark:text-blue-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Import Employees from Excel
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Upload an `.xlsx` or `.csv` file matching existing department and designation codes. Download the template first to ensure valid formatting.
            </p>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={downloadEmployeeImportTemplate}
              >
                Download Template
              </Button>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => fileInputRef.current?.click()}
              >
                Choose Excel File
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleExcelFileSelected}
                className="hidden"
              />
            </div>

            {parsedImport && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2 text-xs">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Validated Rows: {parsedImport.validRows.length} ready · {parsedImport.errors.length} skipped
                </p>
                {parsedImport.errors.length > 0 && (
                  <ul className="max-h-28 overflow-y-auto space-y-1 text-red-600 dark:text-red-400">
                    {parsedImport.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button variant="secondary" size="sm" onClick={() => setImportModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={importing || !parsedImport || parsedImport.validRows.length === 0}
                onClick={handleCommitExcelImport}
              >
                {importing
                  ? 'Importing...'
                  : `Import ${parsedImport?.validRows.length ?? 0} Employees`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate / Reactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={
          statusTarget?.employmentStatus === 'active'
            ? `Deactivate ${statusTarget.fullName}?`
            : `Reactivate ${statusTarget?.fullName ?? 'Employee'}?`
        }
        description={
          statusTarget?.employmentStatus === 'active'
            ? `This marks ${statusTarget.employeeCode} as inactive in the directory and audit log without deleting historical records.`
            : `This restores ${statusTarget?.employeeCode ?? ''} to active employment status.`
        }
        confirmLabel={
          statusTarget?.employmentStatus === 'active' ? 'Deactivate Employee' : 'Reactivate Employee'
        }
        variant={statusTarget?.employmentStatus === 'active' ? 'danger' : 'primary'}
        onConfirm={handleConfirmStatusToggle}
        onCancel={() => setStatusTarget(null)}
      />

      {/* Biometric Face Profile Enrollment Modal */}
      {userProfile && enrollTargetEmp && (
        <FaceVerificationModal
          open={Boolean(enrollTargetEmp)}
          actionType="enroll"
          companyId={companyId}
          target={toTargetAttendanceEmployee(enrollTargetEmp)}
          actor={userProfile}
          preloadedProfile={faceProfiles.find((p) => p.id === enrollTargetEmp.id) ?? null}
          onClose={() => setEnrollTargetEmp(null)}
          onVerified={(_proof, savedProfile) => {
            showToast({
              variant: 'success',
              title: `Biometric profile saved · ${enrollTargetEmp.fullName}`,
              description: `${
                savedProfile?.enrollmentConfidence ?? 95
              }% facial clarity verified and ready for mandatory clock-in/out.`,
            });
            setEnrollTargetEmp(null);
          }}
        />
      )}
    </div>
  );
}
