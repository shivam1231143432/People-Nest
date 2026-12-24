import React, { useMemo, useState } from 'react';
import { Check, Clock, Search, Timer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import {
  approveAttendanceOvertime,
  formatCurrencyAmount,
  FirestoreSalaryStructure,
  rejectAttendanceOvertime,
  resolveDefaultOtMultiplier,
} from '../../services/payrollFirestore';
import {
  FirestoreAttendanceRecord,
  formatMinutesAsDuration,
} from '../../services/timeAttendanceFirestore';
import { Button } from '../ui/Button';

interface OvertimeApprovalsPanelProps {
  records: FirestoreAttendanceRecord[];
  salaryStructures: FirestoreSalaryStructure[];
  loading?: boolean;
}

type OtQueueFilter = 'pending' | 'approved' | 'rejected' | 'all';

function resolveRecordOtStatus(
  r: FirestoreAttendanceRecord
): 'none' | 'pending' | 'approved' | 'rejected' {
  if (
    r.otStatus === 'pending' ||
    r.otStatus === 'approved' ||
    r.otStatus === 'rejected'
  ) {
    return r.otStatus;
  }
  return (r.detectedOtMinutes ?? 0) > 0 ? 'pending' : 'none';
}

export function OvertimeApprovalsPanel({
  records,
  salaryStructures,
  loading = false,
}: OvertimeApprovalsPanelProps) {
  const { userProfile, company } = useAuth();
  const { showToast } = useToast();

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const currency = company?.payrollCurrency ?? 'INR';

  const { otMultiplier: defaultOtMultiplier, overtimeEligible } = useMemo(
    () => resolveDefaultOtMultiplier(salaryStructures, company),
    [salaryStructures, company]
  );

  const [statusFilter, setStatusFilter] = useState<OtQueueFilter>('pending');
  const [search, setSearch] = useState('');
  const [editedMinutesById, setEditedMinutesById] = useState<Record<string, number>>({});
  const [multiplierById, setMultiplierById] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<FirestoreAttendanceRecord | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const otRecords = useMemo(() => {
    return records
      .filter((r) => {
        const st = resolveRecordOtStatus(r);
        return (
          st === 'pending' ||
          st === 'approved' ||
          st === 'rejected' ||
          (r.detectedOtMinutes ?? 0) > 0 ||
          (r.approvedOtMinutes ?? 0) > 0
        );
      })
      .sort(
        (a, b) =>
          b.workDate.localeCompare(a.workDate) ||
          a.employeeName.localeCompare(b.employeeName)
      );
  }, [records]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let totalApprovedPay = 0;
    for (const r of otRecords) {
      const st = resolveRecordOtStatus(r);
      if (st === 'pending') pending += 1;
      else if (st === 'approved') {
        approved += 1;
        totalApprovedPay += Math.max(0, Math.round(r.otPayAmount ?? 0));
      } else if (st === 'rejected') {
        rejected += 1;
      }
    }
    return { pending, approved, rejected, all: otRecords.length, totalApprovedPay };
  }, [otRecords]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return otRecords.filter((r) => {
      const st = resolveRecordOtStatus(r);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.departmentName.toLowerCase().includes(q) ||
        r.workDate.toLowerCase().includes(q)
      );
    });
  }, [otRecords, statusFilter, search]);

  const getRowMinutes = (r: FirestoreAttendanceRecord): number => {
    if (editedMinutesById[r.id] !== undefined) {
      return editedMinutesById[r.id];
    }
    const st = resolveRecordOtStatus(r);
    if (st === 'approved' && r.approvedOtMinutes !== undefined) {
      return r.approvedOtMinutes;
    }
    return Math.max(0, Math.round(r.detectedOtMinutes ?? r.overtimeMinutes ?? 0));
  };

  const getRowMultiplier = (r: FirestoreAttendanceRecord): number => {
    if (multiplierById[r.id] !== undefined) {
      return multiplierById[r.id];
    }
    if (r.otMultiplier && r.otMultiplier >= 1) {
      return r.otMultiplier;
    }
    return defaultOtMultiplier;
  };

  const handleApprove = async (record: FirestoreAttendanceRecord) => {
    if (!userProfile) return;
    const approvedMinutes = Math.max(0, Math.min(960, Math.round(getRowMinutes(record))));
    const multiplier = getRowMultiplier(record);

    setBusyId(record.id);
    try {
      const result = await approveAttendanceOvertime({
        companyId,
        record,
        approvedOtMinutes: approvedMinutes,
        salaryStructures,
        company,
        actor: userProfile,
        otMultiplierOverride: multiplier,
      });

      showToast({
        variant: 'success',
        title: `Overtime approved · ${record.employeeName}`,
        description: `${result.approvedOtMinutes}m at ${result.otMultiplier}x = ${formatCurrencyAmount(
          result.otPayAmount,
          currency
        )}${
          result.updatedRunsCount > 0
            ? ` · Updated ${result.updatedRunsCount} open draft payroll run(s)`
            : ''
        }.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Overtime approval failed',
        description: err instanceof Error ? err.message : 'Unable to approve overtime.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!userProfile || !rejectTarget) return;
    const record = rejectTarget;
    const reason = rejectionReason.trim();
    setBusyId(record.id);
    try {
      const result = await rejectAttendanceOvertime({
        companyId,
        record,
        rejectionReason: reason,
        actor: userProfile,
      });
      setRejectTarget(null);
      setRejectionReason('');
      showToast({
        variant: 'info',
        title: `Overtime rejected · ${record.employeeName}`,
        description: `${record.workDate} (${record.detectedOtMinutes ?? 0}m detected) excluded from payroll${
          result.updatedRunsCount > 0
            ? ` · Synced ${result.updatedRunsCount} open draft payroll run(s)`
            : ''
        }.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Rejection failed',
        description: err instanceof Error ? err.message : 'Unable to reject overtime.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Summary & Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Timer className="h-4 w-4 text-navy-700 dark:text-blue-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Admin Overtime Approval Queue
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pending overtime beyond shift end is excluded from payroll until approved. Default rate:{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {defaultOtMultiplier}x
              </span>{' '}
              ({overtimeEligible ? 'OT Eligible structure' : 'Manual admin override'}) · Approved payouts{' '}
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                {formatCurrencyAmount(counts.totalApprovedPay, currency)}
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
              {(
                [
                  { id: 'pending', label: `Pending (${counts.pending})` },
                  { id: 'approved', label: `Approved (${counts.approved})` },
                  { id: 'rejected', label: `Rejected (${counts.rejected})` },
                  { id: 'all', label: `All (${counts.all})` },
                ] as { id: OtQueueFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee or date..."
                aria-label="Search overtime approvals"
                className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Queue Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {loading ? (
          <div className="p-6 space-y-3">
            <div className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
            <div className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2">
            <Clock className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {statusFilter === 'pending'
                ? 'No pending overtime requests'
                : 'No matching overtime records'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              When an employee clocks out past their shift end time beyond the configured grace window,
              detected overtime appears here for review before entering payroll.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Shift End</th>
                  <th className="px-4 py-3 font-medium">Actual Clock-Out</th>
                  <th className="px-4 py-3 font-medium text-right">Detected OT</th>
                  <th className="px-4 py-3 font-medium text-right">Approved Minutes</th>
                  <th className="px-4 py-3 font-medium text-right">Multiplier</th>
                  <th className="px-4 py-3 font-medium">Status &amp; Payout</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRecords.map((r) => {
                  const st = resolveRecordOtStatus(r);
                  const detectedMins = Math.max(
                    0,
                    Math.round(r.detectedOtMinutes ?? r.overtimeMinutes ?? 0)
                  );
                  const currentInputMins = getRowMinutes(r);
                  const currentMultiplier = getRowMultiplier(r);
                  const isBusy = busyId === r.id;

                  return (
                    <tr
                      key={r.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {r.employeeName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {r.employeeCode} · {r.departmentName}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <p>{r.workDate}</p>
                        <p className="font-sans text-[11px] text-slate-400">{r.shiftName}</p>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.scheduledEndTime}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {r.clockOutTime || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <p className="font-semibold text-navy-700 dark:text-blue-400">
                          {detectedMins}m
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {formatMinutesAsDuration(detectedMins)}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {st === 'pending' ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <input
                              type="number"
                              min={0}
                              max={960}
                              step={1}
                              aria-label={`Approved overtime minutes for ${r.employeeName} on ${r.workDate}`}
                              value={currentInputMins}
                              disabled={isBusy}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setEditedMinutesById((prev) => ({
                                  ...prev,
                                  [r.id]: Number.isNaN(val)
                                    ? 0
                                    : Math.max(0, Math.min(960, Math.round(val))),
                                }));
                              }}
                              className="h-8 w-20 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
                            />
                            <span className="text-[11px] text-slate-400">m</span>
                          </div>
                        ) : (
                          <span className="font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                            {r.approvedOtMinutes ?? 0}m
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {st === 'pending' ? (
                          <select
                            aria-label={`Overtime multiplier for ${r.employeeName}`}
                            value={currentMultiplier}
                            disabled={isBusy}
                            onChange={(e) => {
                              const nextMult = Number(e.target.value);
                              setMultiplierById((prev) => ({
                                ...prev,
                                [r.id]: nextMult,
                              }));
                            }}
                            className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100 cursor-pointer"
                          >
                            {[1.25, 1.5, 2, 2.5, 3].map((m) => (
                              <option key={m} value={m}>
                                {m}x
                              </option>
                            ))}
                            {![1.25, 1.5, 2, 2.5, 3].includes(currentMultiplier) && (
                              <option value={currentMultiplier}>{currentMultiplier}x</option>
                            )}
                          </select>
                        ) : (
                          <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                            {st === 'approved' && r.otMultiplier ? `${r.otMultiplier}x` : '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {st === 'pending' ? (
                          <div>
                            <span className="font-medium text-amber-700 dark:text-amber-400">
                              Pending Approval
                            </span>
                            <p className="text-[11px] text-slate-400">Excluded from payroll</p>
                          </div>
                        ) : st === 'approved' ? (
                          <div>
                            <p className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                              Approved · {formatCurrencyAmount(r.otPayAmount ?? 0, currency)}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {r.approvedBy ? `by ${r.approvedBy}` : 'Approved'}
                              {r.otHourlyRate ? ` · ${formatCurrencyAmount(r.otHourlyRate, currency)}/hr` : ''}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <span className="font-medium text-red-600 dark:text-red-400">
                              Rejected
                            </span>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                              {r.otRejectionReason || (r.approvedBy ? `by ${r.approvedBy}` : 'Excluded')}
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {st === 'pending' ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApprove(r)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              <span>{isBusy ? 'Saving...' : 'Approve'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectionReason('');
                                setRejectTarget(r);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                            >
                              <X className="h-3 w-3" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {r.approvedAt ? r.approvedAt.slice(0, 10) : 'Reviewed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reject Confirmation Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Reject Detected Overtime
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {rejectTarget.employeeName} ({rejectTarget.workDate}) ·{' '}
              <span className="font-mono font-medium">
                {rejectTarget.detectedOtMinutes ?? 0}m detected
              </span>{' '}
              (Shift end {rejectTarget.scheduledEndTime} → Out {rejectTarget.clockOutTime})
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">
                Rejection Note (Optional)
              </label>
              <textarea
                rows={2}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. Overtime not pre-approved by manager..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setRejectTarget(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={busyId === rejectTarget.id}
                onClick={() => void handleConfirmReject()}
              >
                {busyId === rejectTarget.id ? 'Rejecting...' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
