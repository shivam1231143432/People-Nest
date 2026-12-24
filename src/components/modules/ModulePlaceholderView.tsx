import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Layers, Search } from 'lucide-react';
import { NAVIGATION_ITEMS, ROLE_PROFILES } from '../../data/navigation';
import { useToast } from '../../context/ToastContext';
import { ModuleId, UserRole } from '../../types/hrms';
import { Button } from '../ui/Button';
import { DataTable, TableColumn } from '../ui/DataTable';

interface ModulePlaceholderViewProps {
  moduleId: ModuleId;
  activeRole: UserRole;
  onReturnDashboard: () => void;
}

interface SchemaPreviewRow {
  id: string;
  field: string;
  type: string;
  access: string;
}

const MODULE_SCHEMAS: Partial<Record<ModuleId, SchemaPreviewRow[]>> = {
  [ModuleId.EMPLOYEES]: [
    { id: '1', field: 'employee_code / full_name', type: 'Directory Record', access: 'Org Read · HR Write' },
    { id: '2', field: 'department_id / designation_id', type: 'Foreign Key', access: 'HR & Admin' },
    { id: '3', field: 'salary_structure / bank_account', type: 'Restricted Field', access: 'Super Admin & HR Only' },
    { id: '4', field: 'employment_status', type: 'Active / Inactive', access: 'HR Deactivation' },
  ],
  [ModuleId.PAYROLL]: [
    { id: '1', field: 'basic_salary', type: 'Salary Structure', access: 'HR & Super Admin' },
    { id: '2', field: 'working_days / paid_days', type: 'Payroll Period', access: 'Configurable' },
    { id: '3', field: 'attendance_overtime_adj', type: 'Auto-Computed', access: 'Pre-Run Review' },
    { id: '4', field: 'payslip_pdf_url', type: 'Document Output', access: 'Employee Self-Read' },
  ],
  [ModuleId.ATTENDANCE]: [
    { id: '1', field: 'clock_in_at / clock_out_at', type: 'Session Timestamp', access: 'Overlap Guarded' },
    { id: '2', field: 'attendance_breaks', type: 'Break Ledger', access: 'Employee & Manager' },
    { id: '3', field: 'late_minutes / overtime_minutes', type: 'Policy Derived', access: 'Auto-Calculated' },
    { id: '4', field: 'correction_request_status', type: 'Approval Workflow', access: 'Manager & HR' },
  ],
};

const DEFAULT_SCHEMA_ROWS: SchemaPreviewRow[] = [
  { id: '1', field: 'company_id', type: 'Tenant Isolation Key', access: 'RLS Enforced' },
  { id: '2', field: 'created_at / updated_at', type: 'Audit Timestamp', access: 'Immutable Log' },
  { id: '3', field: 'role_permissions', type: 'RBAC Policy', access: 'Backend Enforced' },
];

export function ModulePlaceholderView({
  moduleId,
  activeRole,
  onReturnDashboard,
}: ModulePlaceholderViewProps) {
  const { showToast } = useToast();
  const [previewState, setPreviewState] = useState<'populated' | 'loading' | 'empty'>('populated');
  const [searchQuery, setSearchQuery] = useState('');

  const moduleMeta = NAVIGATION_ITEMS.find((item) => item.id === moduleId);
  const roleMeta = ROLE_PROFILES[activeRole];

  if (!moduleMeta) return null;

  const baseRows = MODULE_SCHEMAS[moduleId] ?? DEFAULT_SCHEMA_ROWS;
  const filteredRows =
    previewState === 'empty'
      ? []
      : baseRows.filter(
          (row) =>
            row.field.toLowerCase().includes(searchQuery.toLowerCase()) ||
            row.type.toLowerCase().includes(searchQuery.toLowerCase())
        );

  const columns: TableColumn<SchemaPreviewRow>[] = [
    {
      key: 'field',
      header: 'Planned Data Domain',
      sortable: true,
      sortValue: (r) => r.field,
      render: (r) => (
        <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
          {r.field}
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Classification',
      sortable: true,
      sortValue: (r) => r.type,
      render: (r) => <span>{r.type}</span>,
    },
    {
      key: 'access',
      header: 'Access Control',
      render: (r) => (
        <span className="font-medium text-navy-700 dark:text-blue-400">{r.access}</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Module Header Banner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-navy-700 dark:text-blue-400">
              <span>{moduleMeta.phaseTarget} Module</span>
              <span aria-hidden="true">·</span>
              <span>Active Role: {roleMeta.label}</span>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {moduleMeta.label}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {moduleMeta.summary}
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}
              onClick={onReturnDashboard}
            >
              Back to Dashboard
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Layers className="h-3.5 w-3.5" />}
              onClick={() =>
                showToast({
                  variant: 'info',
                  title: `${moduleMeta.label} scheduled for ${moduleMeta.phaseTarget}`,
                  description:
                    'Phase 1 establishes the navigation shell, design system, and role access boundaries.',
                })
              }
            >
              Module Roadmap
            </Button>
          </div>
        </div>

        {/* Planned Capabilities */}
        <div className="mt-6 border-t border-slate-100 dark:border-slate-800 pt-5">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Scheduled Functional Scope
          </h3>
          <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            {moduleMeta.capabilities.map((cap) => (
              <li
                key={cap}
                className="flex items-start gap-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed"
              >
                <CheckCircle2 className="h-4 w-4 text-navy-700 dark:text-blue-400 shrink-0 mt-0.5" />
                <span>{cap}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Design System State & Table Preview */}
      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative max-w-xs w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${moduleMeta.label.toLowerCase()} schema...`}
              aria-label={`Search ${moduleMeta.label} schema`}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-2 focus:outline-navy-600"
            />
          </div>

          <div
            role="group"
            aria-label="Preview table state"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5 self-start sm:self-auto"
          >
            {(['populated', 'loading', 'empty'] as const).map((state) => (
              <button
                key={state}
                type="button"
                onClick={() => setPreviewState(state)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                  previewState === state
                    ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {state} State
              </button>
            ))}
          </div>
        </div>

        <DataTable
          columns={columns}
          data={filteredRows}
          rowKey={(r) => r.id}
          loading={previewState === 'loading'}
          emptyTitle={`No ${moduleMeta.label.toLowerCase()} records yet`}
          emptyDescription={`Database tables and CRUD workflows for ${moduleMeta.label} will connect in ${moduleMeta.phaseTarget}.`}
          emptyActionLabel="Reset View"
          onEmptyAction={() => {
            setPreviewState('populated');
            setSearchQuery('');
          }}
        />
      </section>
    </div>
  );
}
