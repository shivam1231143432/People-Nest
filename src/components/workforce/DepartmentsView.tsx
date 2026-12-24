import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { DepartmentFormValues, departmentFormSchema } from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  createDepartment,
  deleteDepartment,
  FirestoreDepartment,
  FirestoreDesignation,
  FirestoreEmployee,
  updateDepartment,
} from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportDepartmentSummaryExcel } from '../../utils/excelWorkforce';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface DepartmentsViewProps {
  departments: FirestoreDepartment[];
  designations: FirestoreDesignation[];
  employees: FirestoreEmployee[];
  loading: boolean;
  effectiveRole: UserRole;
}

export function DepartmentsView({
  departments,
  designations,
  employees,
  loading,
  effectiveRole,
}: DepartmentsViewProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<FirestoreDepartment | null>(null);
  const [inspectDept, setInspectDept] = useState<FirestoreDepartment | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FirestoreDepartment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);

  const canManage =
    (userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN) &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;

  const form = useForm<DepartmentFormValues>({
    resolver: zodResolver(departmentFormSchema),
    defaultValues: {
      name: '',
      code: '',
      description: '',
      managerEmployeeId: '',
      status: 'active',
    },
  });

  const filteredDepartments = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return departments;
    return departments.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.code.toLowerCase().includes(q) ||
        (d.managerName ?? '').toLowerCase().includes(q)
    );
  }, [departments, search]);

  const openCreateModal = () => {
    setEditingDept(null);
    form.reset({
      name: '',
      code: '',
      description: '',
      managerEmployeeId: '',
      status: 'active',
    });
    setModalOpen(true);
  };

  const openEditModal = (dept: FirestoreDepartment) => {
    setEditingDept(dept);
    form.reset({
      name: dept.name,
      code: dept.code,
      description: dept.description ?? '',
      managerEmployeeId: dept.managerEmployeeId ?? '',
      status: dept.status,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (values: DepartmentFormValues) => {
    if (!userProfile) return;
    setSaving(true);
    const managerEmp = employees.find((e) => e.id === values.managerEmployeeId);
    try {
      if (editingDept) {
        await updateDepartment(companyId, editingDept, values, managerEmp, userProfile);
        showToast({
          variant: 'success',
          title: 'Department updated',
          description: `${values.name} (${values.code}) saved.`,
        });
      } else {
        await createDepartment(companyId, values, managerEmp, userProfile);
        showToast({
          variant: 'success',
          title: 'Department created',
          description: `${values.name} (${values.code}) added to organization.`,
        });
      }
      setModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Department save failed',
        description: err instanceof Error ? err.message : 'Check your role permissions.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!userProfile || !canManage || !deleteTarget || deleting) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await deleteDepartment(companyId, target, userProfile);
      if (inspectDept?.id === target.id) setInspectDept(null);
      if (editingDept?.id === target.id) {
        setEditingDept(null);
        setModalOpen(false);
      }
      showToast({
        variant: 'success',
        title: 'Department deleted',
        description: `${target.name} (${target.code}) has been removed.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to delete department',
        description: err instanceof Error ? err.message : 'Only admins can delete departments.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const totalActiveDepts = departments.filter((d) => d.status === 'active').length;
  const assignedManagers = departments.filter((d) => Boolean(d.managerEmployeeId)).length;

  const columns: TableColumn<FirestoreDepartment>[] = [
    {
      key: 'code',
      header: 'Code',
      sortable: true,
      sortValue: (d) => d.code,
      render: (d) => (
        <span className="font-mono text-xs font-semibold text-navy-800 dark:text-blue-400">
          {d.code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Department',
      sortable: true,
      sortValue: (d) => d.name,
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{d.name}</p>
          {d.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
              {d.description}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'managerName',
      header: 'Department Manager',
      render: (d) => (
        <span className="text-slate-700 dark:text-slate-300">
          {d.managerName || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'headcount',
      header: 'Employees',
      align: 'right',
      sortable: true,
      sortValue: (d) => employees.filter((e) => e.departmentId === d.id).length,
      render: (d) => {
        const count = employees.filter((e) => e.departmentId === d.id).length;
        const active = employees.filter(
          (e) => e.departmentId === d.id && e.employmentStatus === 'active'
        ).length;
        return (
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
            {active} / {count}
          </span>
        );
      },
    },
    {
      key: 'designations',
      header: 'Job Titles',
      align: 'right',
      render: (d) => (
        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
          {designations.filter((g) => g.departmentId === d.id).length}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => (
        <span
          className={
            d.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : 'font-medium text-slate-500 dark:text-slate-400'
          }
        >
          {d.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setInspectDept(d)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Users className="h-3 w-3" />
            <span>Team</span>
          </button>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => openEditModal(d)}
                aria-label={`Edit ${d.name}`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-navy-50 dark:hover:bg-navy-950/40 transition-colors cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(d)}
                aria-label={`Delete ${d.name}`}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                <span>Delete</span>
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  const inspectedEmployees = inspectDept
    ? employees.filter((e) => e.departmentId === inspectDept.id)
    : [];

  const deleteEmpCount = deleteTarget
    ? employees.filter((e) => e.departmentId === deleteTarget.id).length
    : 0;
  const deleteDesgCount = deleteTarget
    ? designations.filter((g) => g.departmentId === deleteTarget.id).length
    : 0;
  const deleteDescription = deleteTarget
    ? deleteEmpCount > 0 || deleteDesgCount > 0
      ? `Are you sure you want to permanently delete "${deleteTarget.name}" (${deleteTarget.code})? It is currently linked to ${deleteEmpCount} employee${deleteEmpCount === 1 ? '' : 's'} and ${deleteDesgCount} designation${deleteDesgCount === 1 ? '' : 's'}. You may want to reassign them after deleting.`
      : `Are you sure you want to permanently delete "${deleteTarget.name}" (${deleteTarget.code})? This action cannot be undone.`
    : '';

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Total Departments"
          value={departments.length}
          secondaryLabel={`${totalActiveDepts} active units`}
          icon={<Building2 className="h-4 w-4" />}
        />
        <StatCard
          label="Assigned Department Heads"
          value={`${assignedManagers} / ${departments.length}`}
          secondaryLabel="Managers linked to units"
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="Department Roster Coverage"
          value={employees.length}
          secondaryLabel="Total mapped employees"
          icon={<Users className="h-4 w-4" />}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-xs w-full">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search department or manager..."
            aria-label="Search departments"
            className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-2 focus:outline-navy-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            disabled={departments.length === 0}
            leftIcon={<Download className="h-3.5 w-3.5" />}
            onClick={() => {
              exportDepartmentSummaryExcel(departments, employees, designations);
              showToast({
                variant: 'success',
                title: 'Department report exported',
                description: 'Downloaded PeopleNest_Department_Report.xlsx',
              });
            }}
          >
            Export Report (.xlsx)
          </Button>
          {canManage && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateModal}
            >
              Add Department
            </Button>
          )}
        </div>
      </div>

      {/* Department Table */}
      <DataTable
        columns={columns}
        data={filteredDepartments}
        rowKey={(d) => d.id}
        loading={loading}
        emptyTitle="No departments configured"
        emptyDescription="Create your organization's departments to assign managers, designations, and employees."
        emptyActionLabel={canManage ? 'Create First Department' : undefined}
        onEmptyAction={canManage ? openCreateModal : undefined}
      />

      {/* Department Employees Slide-Over Drawer */}
      {inspectDept && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div>
                <p className="font-mono text-xs text-navy-700 dark:text-blue-400">
                  {inspectDept.code}
                </p>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  {inspectDept.name} Team ({inspectedEmployees.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectDept(null)}
                aria-label="Close team panel"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 text-xs">
                <span className="text-slate-500 dark:text-slate-400">Department Head: </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {inspectDept.managerName || 'Unassigned'}
                </span>
              </div>

              {inspectedEmployees.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                  No employees are currently assigned to {inspectDept.name}.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {inspectedEmployees.map((emp) => (
                    <li key={emp.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={emp.photoUrl} name={emp.fullName} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {emp.fullName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {emp.designationTitle} · {emp.workLocation}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-400 shrink-0">
                        {emp.employeeCode}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingDept ? `Edit ${editingDept.name}` : 'Create Department'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={form.handleSubmit(handleSubmit)} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Department Name
                  </label>
                  <input
                    type="text"
                    {...form.register('name')}
                    placeholder="e.g. Engineering"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                  />
                  {form.formState.errors.name && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {form.formState.errors.name.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Department Code
                  </label>
                  <input
                    type="text"
                    {...form.register('code')}
                    placeholder="e.g. ENG"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase text-slate-900 dark:text-slate-100"
                  />
                  {form.formState.errors.code && (
                    <p className="mt-1 text-[11px] text-red-600">
                      {form.formState.errors.code.message}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assign Department Manager
                </label>
                <select
                  {...form.register('managerEmployeeId')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="">Unassigned</option>
                  {employees
                    .filter((e) => e.employmentStatus === 'active')
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  {...form.register('description')}
                  placeholder="Scope and responsibilities of this unit..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Status
                </label>
                <select
                  {...form.register('status')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  {saving ? 'Saving...' : editingDept ? 'Update Department' : 'Create Department'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Delete ${deleteTarget.name}?` : 'Delete Department?'}
        description={deleteDescription}
        confirmLabel={deleting ? 'Deleting...' : 'Delete Department'}
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
