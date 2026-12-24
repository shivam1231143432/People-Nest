import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CalendarClock,
  Clock,
  History,
  Pencil,
  Plus,
  RefreshCw,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  ShiftAssignmentFormValues,
  shiftAssignmentFormSchema,
  ShiftTemplateFormValues,
  shiftTemplateFormSchema,
} from '../../lib/validation';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  assignShift,
  createShiftTemplate,
  diffMinutesAcrossMidnight,
  FirestoreShiftAssignment,
  FirestoreShiftTemplate,
  formatMinutesAsDuration,
  getTodayIsoDate,
  updateShiftTemplate,
} from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { Button } from '../ui/Button';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';

interface ShiftsViewProps {
  shifts: FirestoreShiftTemplate[];
  assignments: FirestoreShiftAssignment[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  loading: boolean;
  effectiveRole: UserRole;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ShiftsView({
  shifts,
  assignments,
  employees,
  departments,
  loading,
  effectiveRole,
}: ShiftsViewProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'templates' | 'schedule' | 'history'>('templates');
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<FirestoreShiftTemplate | null>(null);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const canManage =
    (userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN) &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;

  const shiftForm = useForm<ShiftTemplateFormValues>({
    resolver: zodResolver(shiftTemplateFormSchema),
    defaultValues: {
      name: '',
      code: '',
      startTime: '09:30',
      endTime: '18:30',
      breakMinutes: 60,
      isRotational: false,
      rotationCycle: 'None',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      status: 'active',
    },
  });

  const assignForm = useForm<ShiftAssignmentFormValues>({
    resolver: zodResolver(shiftAssignmentFormSchema),
    defaultValues: {
      scope: 'department',
      employeeId: '',
      departmentId: '',
      shiftId: '',
      isRotational: false,
      rotationPattern: 'Standard',
      effectiveFrom: getTodayIsoDate(),
      effectiveTo: '',
    },
  });

  const activeAssignments = useMemo(
    () => assignments.filter((a) => a.status === 'active'),
    [assignments]
  );

  const openCreateShift = () => {
    setEditingShift(null);
    shiftForm.reset({
      name: '',
      code: '',
      startTime: '09:30',
      endTime: '18:30',
      breakMinutes: 60,
      isRotational: false,
      rotationCycle: 'None',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      status: 'active',
    });
    setShiftModalOpen(true);
  };

  const openEditShift = (shift: FirestoreShiftTemplate) => {
    setEditingShift(shift);
    shiftForm.reset({
      name: shift.name,
      code: shift.code,
      startTime: shift.startTime,
      endTime: shift.endTime,
      breakMinutes: shift.breakMinutes,
      isRotational: shift.isRotational,
      rotationCycle: shift.rotationCycle,
      workingDays: shift.workingDays,
      status: shift.status,
    });
    setShiftModalOpen(true);
  };

  const openAssignModal = (preselectedShiftId?: string) => {
    if (shifts.length === 0 || departments.length === 0) {
      showToast({
        variant: 'warning',
        title: 'Create shift & department first',
        description: 'You need at least one active shift and department before assigning schedules.',
      });
      return;
    }
    assignForm.reset({
      scope: employees.length > 0 ? 'employee' : 'department',
      employeeId: employees[0]?.id ?? '',
      departmentId: departments[0]?.id ?? '',
      shiftId: preselectedShiftId || shifts[0].id,
      isRotational: false,
      rotationPattern: 'Standard',
      effectiveFrom: getTodayIsoDate(),
      effectiveTo: '',
    });
    setAssignModalOpen(true);
  };

  const handleSaveShift = async (values: ShiftTemplateFormValues) => {
    if (!userProfile) return;
    setSaving(true);
    try {
      if (editingShift) {
        await updateShiftTemplate(companyId, editingShift, values, employees, userProfile);
        showToast({ variant: 'success', title: 'Shift updated', description: values.name });
      } else {
        await createShiftTemplate(companyId, values, employees, userProfile);
        showToast({ variant: 'success', title: 'Shift created', description: values.name });
      }
      setShiftModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save shift failed',
        description: err instanceof Error ? err.message : 'Check form inputs.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAssignment = async (values: ShiftAssignmentFormValues) => {
    if (!userProfile) return;
    const shift = shifts.find((s) => s.id === values.shiftId);
    const emp =
      values.scope === 'employee'
        ? employees.find((e) => e.id === values.employeeId)
        : undefined;
    const dept =
      departments.find((d) => d.id === (emp ? emp.departmentId : values.departmentId)) ??
      departments[0];

    if (!shift || !dept) {
      showToast({ variant: 'error', title: 'Select valid shift and department' });
      return;
    }
    if (values.scope === 'employee' && !emp) {
      showToast({ variant: 'error', title: 'Select an employee to assign' });
      return;
    }

    setSaving(true);
    try {
      await assignShift(
        companyId,
        { ...values, departmentId: dept.id },
        shift,
        dept,
        emp,
        activeAssignments,
        userProfile
      );
      showToast({
        variant: 'success',
        title: 'Shift assigned',
        description: emp
          ? `${emp.fullName} scheduled on ${shift.name}`
          : `${dept.name} scheduled on ${shift.name}`,
      });
      setAssignModalOpen(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Assignment failed',
        description: err instanceof Error ? err.message : 'Check permissions.',
      });
    } finally {
      setSaving(false);
    }
  };


  const toggleWorkingDay = (day: string) => {
    const current = shiftForm.getValues('workingDays');
    const next = current.includes(day)
      ? current.filter((d) => d !== day)
      : [...current, day];
    shiftForm.setValue('workingDays', next, { shouldValidate: true });
  };

  const shiftColumns: TableColumn<FirestoreShiftTemplate>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (s) => (
        <span className="font-mono text-xs font-semibold text-navy-800 dark:text-blue-400">
          {s.code}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Shift Name',
      render: (s) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{s.name}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {s.workingDays.join(' · ')}
          </p>
        </div>
      ),
    },
    {
      key: 'timing',
      header: 'Shift Hours',
      render: (s) => {
        const net =
          diffMinutesAcrossMidnight(s.startTime, s.endTime) - s.breakMinutes;
        return (
          <div>
            <p className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
              {s.startTime} – {s.endTime}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatMinutesAsDuration(net)} net · {s.breakMinutes}m break
            </p>
          </div>
        );
      },
    },
    {
      key: 'rotation',
      header: 'Schedule Type',
      render: (s) => (
        <span className={s.isRotational ? 'font-medium text-navy-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}>
          {s.isRotational ? `Rotational (${s.rotationCycle})` : 'Fixed Schedule'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <span
          className={
            s.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : 'font-medium text-slate-500'
          }
        >
          {s.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) =>
        canManage ? (
          <div className="inline-flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => openAssignModal(s.id)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <UserPlus className="h-3 w-3" />
              <span>Assign</span>
            </button>
            <button
              type="button"
              onClick={() => openEditShift(s)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:bg-navy-50 dark:hover:bg-navy-950/40 cursor-pointer"
            >
              <Pencil className="h-3 w-3" />
              <span>Edit</span>
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">View Only</span>
        ),
    },
  ];

  const historyColumns: TableColumn<FirestoreShiftAssignment>[] = [
    {
      key: 'scope',
      header: 'Scope',
      render: (a) => (
        <span className="capitalize font-medium text-slate-800 dark:text-slate-200">
          {a.scope}
        </span>
      ),
    },
    {
      key: 'target',
      header: 'Assigned To',
      render: (a) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">
            {a.scope === 'employee' ? a.employeeName : a.departmentName}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {a.scope === 'employee' ? `${a.employeeCode} · ${a.departmentName}` : 'Entire Department'}
          </p>
        </div>
      ),
    },
    {
      key: 'shiftName',
      header: 'Shift Window',
      render: (a) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{a.shiftName}</p>
          <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {a.shiftStartTime} – {a.shiftEndTime} ({a.breakMinutes}m break)
          </p>
        </div>
      ),
    },
    {
      key: 'rotationPattern',
      header: 'Rotation',
      render: (a) => (
        <span className="text-xs text-slate-700 dark:text-slate-300">{a.rotationPattern}</span>
      ),
    },
    {
      key: 'effective',
      header: 'Effective Window',
      render: (a) => (
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
          {a.effectiveFrom} → {a.effectiveTo || 'Present'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => (
        <span
          className={
            a.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400 capitalize'
              : 'font-medium text-slate-500 capitalize'
          }
        >
          {a.status}
        </span>
      ),
    },
  ];

  const watchScope = assignForm.watch('scope');
  const watchIsRotationalShift = shiftForm.watch('isRotational');
  const watchWorkingDays = shiftForm.watch('workingDays');
  const watchAssignRotational = assignForm.watch('isRotational');

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Active Shift Templates"
          value={shifts.filter((s) => s.status === 'active').length}
          secondaryLabel={`${shifts.length} total configured`}
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Active Schedule Allocations"
          value={activeAssignments.length}
          secondaryLabel="Employee & department rosters"
          icon={<CalendarClock className="h-4 w-4" />}
        />
        <StatCard
          label="Rotational Shifts"
          value={shifts.filter((s) => s.isRotational).length}
          secondaryLabel="Weekly / bi-weekly rotation coverage"
          icon={<RefreshCw className="h-4 w-4" />}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
          {(
            [
              { id: 'templates', label: 'Shift Templates' },
              { id: 'schedule', label: 'Weekly Roster' },
              { id: 'history', label: 'Shift History' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-md px-3 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManage && (
            <>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<UserPlus className="h-3.5 w-3.5" />}
                onClick={() => openAssignModal()}
              >
                Assign Shift
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={openCreateShift}
              >
                Create Shift
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Tab Views */}
      {activeTab === 'templates' && (
        <DataTable
          columns={shiftColumns}
          data={shifts}
          rowKey={(s) => s.id}
          loading={loading}
          emptyTitle="No shift templates created"
          emptyDescription="Create fixed or rotational shifts with defined start/end times and break durations."
          emptyActionLabel={canManage ? 'Create First Shift' : undefined}
          onEmptyAction={canManage ? openCreateShift : undefined}
        />
      )}

      {activeTab === 'schedule' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Weekly Shift Scheduling Grid
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Active employee and department shift schedules mapped across Monday–Sunday.
            </p>
          </div>
          {activeAssignments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No active shift assignments yet. Click &quot;Assign Shift&quot; to map employees or departments.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <th className="px-4 py-3 font-semibold text-slate-600 dark:text-slate-400">
                      Assignee / Unit
                    </th>
                    {WEEK_DAYS.map((day) => (
                      <th
                        key={day}
                        className="px-3 py-3 font-semibold text-slate-600 dark:text-slate-400 text-center"
                      >
                        {day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeAssignments.map((asgn) => {
                    const tpl = shifts.find((s) => s.id === asgn.shiftId);
                    const days = tpl?.workingDays ?? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
                    return (
                      <tr key={asgn.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {asgn.scope === 'employee'
                              ? asgn.employeeName
                              : `${asgn.departmentName} (Dept)`}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {asgn.shiftName} · {asgn.rotationPattern}
                          </p>
                        </td>
                        {WEEK_DAYS.map((day) => {
                          const scheduled = days.includes(day);
                          return (
                            <td key={day} className="px-2 py-3 text-center">
                              {scheduled ? (
                                <span className="font-mono text-[11px] tabular-nums text-navy-800 dark:text-blue-400 font-medium">
                                  {asgn.shiftStartTime}–{asgn.shiftEndTime}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">Off</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'history' && (
        <DataTable
          columns={historyColumns}
          data={assignments}
          rowKey={(a) => a.id}
          loading={loading}
          emptyTitle="No shift history recorded"
          emptyDescription="Whenever shifts are assigned or rotated for employees or departments, chronological history appears here."
        />
      )}

      {/* Create / Edit Shift Modal */}
      {shiftModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingShift ? `Edit ${editingShift.name}` : 'Create Shift Template'}
              </h3>
              <button
                type="button"
                onClick={() => setShiftModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={shiftForm.handleSubmit(handleSaveShift)}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Shift Name</label>
                  <input
                    type="text"
                    {...shiftForm.register('name')}
                    placeholder="e.g. Morning Engineering"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Shift Code</label>
                  <input
                    type="text"
                    {...shiftForm.register('code')}
                    placeholder="e.g. ENG-AM"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Start Time (24h)</label>
                  <input
                    type="time"
                    {...shiftForm.register('startTime')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">End Time (24h)</label>
                  <input
                    type="time"
                    {...shiftForm.register('endTime')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Break Duration (mins)</label>
                  <input
                    type="number"
                    {...shiftForm.register('breakMinutes', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Status</label>
                  <select
                    {...shiftForm.register('status')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium mb-1.5">Working Days</span>
                <div className="flex flex-wrap gap-1.5">
                  {WEEK_DAYS.map((day) => {
                    const active = watchWorkingDays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleWorkingDay(day)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium border cursor-pointer ${
                          active
                            ? 'bg-navy-900 text-white border-navy-900 dark:bg-navy-600 dark:border-navy-600'
                            : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...shiftForm.register('isRotational')}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Rotational Shift Template</span>
                </label>

                {watchIsRotationalShift && (
                  <select
                    {...shiftForm.register('rotationCycle')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="Weekly">Weekly Rotation</option>
                    <option value="Bi-Weekly">Bi-Weekly Rotation</option>
                    <option value="Monthly">Monthly Rotation</option>
                  </select>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setShiftModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  {saving ? 'Saving...' : editingShift ? 'Update Shift' : 'Create Shift'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Shift Modal */}
      {assignModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-navy-700 dark:text-blue-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Assign Shift Schedule
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={assignForm.handleSubmit(handleSaveAssignment)}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Assignment Scope</label>
                  <select
                    {...assignForm.register('scope')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="employee">Individual Employee</option>
                    <option value="department">Entire Department</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Shift Template</label>
                  <select
                    {...assignForm.register('shiftId')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.startTime}–{s.endTime})
                      </option>
                    ))}
                  </select>
                </div>

                {watchScope === 'employee' ? (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium mb-1">Employee</label>
                    <select
                      {...assignForm.register('employeeId')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      {employees
                        .filter((e) => e.employmentStatus === 'active')
                        .map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.fullName} ({emp.employeeCode}) · {emp.departmentName}
                          </option>
                        ))}
                    </select>
                  </div>
                ) : (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium mb-1">Department</label>
                    <select
                      {...assignForm.register('departmentId')}
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium mb-1">Effective From</label>
                  <input
                    type="date"
                    {...assignForm.register('effectiveFrom')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Effective To (Optional)</label>
                  <input
                    type="date"
                    {...assignForm.register('effectiveTo')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    {...assignForm.register('isRotational')}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Enable Rotational Schedule</span>
                </label>

                {watchAssignRotational && (
                  <select
                    {...assignForm.register('rotationPattern')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                  >
                    <option value="Weekly Rotation">Weekly Rotation</option>
                    <option value="Bi-Weekly Rotation">Bi-Weekly Rotation</option>
                  </select>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button variant="secondary" size="sm" onClick={() => setAssignModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={saving}>
                  {saving ? 'Assigning...' : 'Confirm Assignment'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
