import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2,
  Check,
  Copy,
  Database,
  Download,
  History,
  KeyRound,
  LocateFixed,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { BRAND_LOGOS } from '../../data/branding';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  CompanyFormValues,
  companyFormSchema,
  CompanySettingsFormValues,
  companySettingsFormSchema,
} from '../../lib/validation';
import {
  adminUpdateUserRole,
  ALL_PERMISSION_KEYS,
  clearAllCompanyOperationalData,
  DEFAULT_COMPANY_ID,
  deletePreapprovedAccessMirror,
  fetchCompanyUsers,
  FirestoreAuditLog,
  FirestoreRoleDefinition,
  FirestoreUserProfile,
  subscribeAuditLogs,
  updateCompanyProfile,
  updateCompanySettings,
  updateRolePermissions,
  upsertPreapprovedAccessMirror,
} from '../../services/hrmsFirestore';
import {
  deletePreapprovedUser,
  fetchPreapprovedUsers,
  fetchSupabaseSchemaSql,
  fetchSupabaseSyncStatus,
  savePreapprovedUser,
  SupabasePreapprovedUser,
  SupabaseSyncResult,
  SupabaseSyncStatus,
  syncWorkspaceToSupabase,
} from '../../services/supabaseSync';
import {
  linkEmployeeAccount,
  type FirestoreDepartment,
  type FirestoreDesignation,
  type FirestoreEmployee,
} from '../../services/workforceFirestore';
import type {
  FirestoreAttendanceCorrection,
  FirestoreAttendanceRecord,
  FirestoreTimesheetEntry,
} from '../../services/timeAttendanceFirestore';
import type {
  FirestoreHoliday,
  FirestoreLeaveRequest,
  FirestoreLeaveType,
} from '../../services/leaveNotificationsFirestore';
import type {
  FirestorePayrollRun,
  FirestorePayslipRecord,
  FirestoreSalaryAdvance,
  FirestoreSalaryStructure,
} from '../../services/payrollFirestore';
import type {
  FirestoreEmployeeDocument,
  FirestoreExpenseClaim,
  FirestoreHrLetterRecord,
  FirestorePerformanceGoal,
  FirestorePerformanceReview,
} from '../../services/growthDocsFirestore';
import { getCurrentGpsPosition, parseLatLngInput } from '../../utils/geofence';
import { UserRole } from '../../types/hrms';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, TableColumn } from '../ui/DataTable';

type SettingsTab = 'company' | 'policies' | 'rbac' | 'users' | 'audit' | 'supabase';

interface SettingsViewProps {
  departments?: FirestoreDepartment[];
  designations?: FirestoreDesignation[];
  employees?: FirestoreEmployee[];
  attendanceRecords?: FirestoreAttendanceRecord[];
  attendanceCorrections?: FirestoreAttendanceCorrection[];
  timesheets?: FirestoreTimesheetEntry[];
  leaveTypes?: FirestoreLeaveType[];
  leaveRequests?: FirestoreLeaveRequest[];
  holidays?: FirestoreHoliday[];
  salaryStructures?: FirestoreSalaryStructure[];
  payrollRuns?: FirestorePayrollRun[];
  payslips?: FirestorePayslipRecord[];
  salaryAdvances?: FirestoreSalaryAdvance[];
  expenseClaims?: FirestoreExpenseClaim[];
  performanceGoals?: FirestorePerformanceGoal[];
  performanceReviews?: FirestorePerformanceReview[];
  hrLetters?: FirestoreHrLetterRecord[];
  employeeDocuments?: FirestoreEmployeeDocument[];
}

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function SettingsView({
  departments = [],
  designations = [],
  employees = [],
  attendanceRecords = [],
  attendanceCorrections = [],
  timesheets = [],
  leaveTypes = [],
  leaveRequests = [],
  holidays = [],
  salaryStructures = [],
  payrollRuns = [],
  payslips = [],
  salaryAdvances = [],
  expenseClaims = [],
  performanceGoals = [],
  performanceReviews = [],
  hrLetters = [],
  employeeDocuments = [],
}: SettingsViewProps = {}) {
  const { userProfile, company, companySettings, roles, refreshWorkspace } = useAuth();
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTab>('company');
  const [savingCompany, setSavingCompany] = useState(false);
  const [savingPolicies, setSavingPolicies] = useState(false);

  const [capturingOfficeGps, setCapturingOfficeGps] = useState(false);
  const [pasteLatLng, setPasteLatLng] = useState('');

  // RBAC matrix state
  const [selectedRoleId, setSelectedRoleId] = useState<UserRole>(UserRole.HR_ADMIN);
  const [draftPermissions, setDraftPermissions] = useState<string[]>([]);
  const [savingRole, setSavingRole] = useState(false);

  // Users directory state
  const [companyUsers, setCompanyUsers] = useState<FirestoreUserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    user: FirestoreUserProfile;
    nextRole: UserRole;
  } | null>(null);
  const [linkingUserUid, setLinkingUserUid] = useState<string | null>(null);

  // Pre-approved users state (Supabase + Firestore security rules mirror)
  const [preapprovedUsers, setPreapprovedUsers] = useState<SupabasePreapprovedUser[]>([]);
  const [loadingPreapproved, setLoadingPreapproved] = useState(false);
  const [preapprovedNotice, setPreapprovedNotice] = useState<string | null>(null);
  const [preapproveModalOpen, setPreapproveModalOpen] = useState(false);
  const [editingPreapproved, setEditingPreapproved] = useState<SupabasePreapprovedUser | null>(null);
  const [preapproveEmail, setPreapproveEmail] = useState('');
  const [preapproveRole, setPreapproveRole] = useState<UserRole>(UserRole.EMPLOYEE);
  const [preapproveEmpId, setPreapproveEmpId] = useState('');
  const [preapproveStatus, setPreapproveStatus] = useState<'active' | 'invited'>('invited');
  const [preapproveError, setPreapproveError] = useState<string | null>(null);
  const [savingPreapprove, setSavingPreapprove] = useState(false);
  const [pendingDeletePreapproved, setPendingDeletePreapproved] =
    useState<SupabasePreapprovedUser | null>(null);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<FirestoreAuditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  // Workspace data reset state (Super Admin only)
  const [resetConfirmStep, setResetConfirmStep] = useState<0 | 1 | 2>(0);
  const [resettingWorkspace, setResettingWorkspace] = useState(false);

  // Supabase PostgreSQL sync state (Admin / HR Admin)
  const [supabaseBusy, setSupabaseBusy] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseSyncStatus | null>(null);
  const [lastSupabaseSync, setLastSupabaseSync] = useState<SupabaseSyncResult | null>(null);

  const isSuperAdmin = userProfile?.role === UserRole.SUPER_ADMIN;
  const isHRAdmin =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;

  const companyForm = useForm<CompanyFormValues>({
    resolver: zodResolver(companyFormSchema),
    defaultValues: {
      name: company?.name ?? 'PeopleNest',
      address: company?.address ?? 'Headquarters',
      officeStartTime: company?.officeStartTime ?? '09:30',
      officeEndTime: company?.officeEndTime ?? '18:30',
      overtimeMultiplier: 1,
      payrollCurrency: company?.payrollCurrency ?? 'INR',
      workingDays: company?.workingDays ?? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    },
  });

  const policiesForm = useForm<CompanySettingsFormValues>({
    resolver: zodResolver(companySettingsFormSchema),
    defaultValues: {
      lateGraceMinutes: companySettings?.lateGraceMinutes ?? 15,
      annualCasualLeaveDays: companySettings?.annualCasualLeaveDays ?? 12,
      annualSickLeaveDays: companySettings?.annualSickLeaveDays ?? 10,
      annualEarnedLeaveDays: companySettings?.annualEarnedLeaveDays ?? 15,
      notifyBirthdayDaysBefore: companySettings?.notifyBirthdayDaysBefore ?? 3,
      notifyDocumentExpiryDaysBefore: companySettings?.notifyDocumentExpiryDaysBefore ?? 30,
      enforceOfficeGeofence: companySettings?.enforceOfficeGeofence ?? true,
      officeGeofenceRadiusMeters: companySettings?.officeGeofenceRadiusMeters ?? 200,
      officeLatitude:
        typeof companySettings?.officeLatitude === 'number'
          ? companySettings.officeLatitude
          : null,
      officeLongitude:
        typeof companySettings?.officeLongitude === 'number'
          ? companySettings.officeLongitude
          : null,
    },
  });

  useEffect(() => {
    if (company) {
      companyForm.reset({
        name: company.name,
        address: company.address,
        officeStartTime: company.officeStartTime,
        officeEndTime: company.officeEndTime,
        overtimeMultiplier: 1,
        payrollCurrency: company.payrollCurrency,
        workingDays: company.workingDays,
      });
    }
  }, [company, companyForm]);

  useEffect(() => {
    if (companySettings) {
      policiesForm.reset({
        lateGraceMinutes: companySettings.lateGraceMinutes,
        annualCasualLeaveDays: companySettings.annualCasualLeaveDays,
        annualSickLeaveDays: companySettings.annualSickLeaveDays,
        annualEarnedLeaveDays: companySettings.annualEarnedLeaveDays,
        notifyBirthdayDaysBefore: companySettings.notifyBirthdayDaysBefore,
        notifyDocumentExpiryDaysBefore: companySettings.notifyDocumentExpiryDaysBefore,
        enforceOfficeGeofence: companySettings.enforceOfficeGeofence ?? true,
        officeGeofenceRadiusMeters: companySettings.officeGeofenceRadiusMeters ?? 200,
        officeLatitude:
          typeof companySettings.officeLatitude === 'number'
            ? companySettings.officeLatitude
            : null,
        officeLongitude:
          typeof companySettings.officeLongitude === 'number'
            ? companySettings.officeLongitude
            : null,
      });
    }
  }, [companySettings, policiesForm]);

  useEffect(() => {
    const matched = roles.find((r) => r.id === selectedRoleId);
    if (matched) {
      setDraftPermissions(matched.permissions);
    }
  }, [roles, selectedRoleId]);

  const loadPreapprovedList = async () => {
    if (!isHRAdmin) return;
    setLoadingPreapproved(true);
    setPreapprovedNotice(null);
    try {
      const result = await fetchPreapprovedUsers(companyId);
      setPreapprovedUsers(result.users);
      if (result.tableMissing && result.message) {
        setPreapprovedNotice(result.message);
      }
    } catch (err) {
      setPreapprovedNotice(
        err instanceof Error ? err.message : 'Unable to load pre-approved users from Supabase.'
      );
    } finally {
      setLoadingPreapproved(false);
    }
  };

  useEffect(() => {
    if (!userProfile || activeTab !== 'users') return;
    setLoadingUsers(true);
    fetchCompanyUsers(userProfile)
      .then((list) => setCompanyUsers(list))
      .catch((err) => {
        showToast({
          variant: 'error',
          title: 'Failed to load user accounts',
          description: err instanceof Error ? err.message : 'Permission denied',
        });
      })
      .finally(() => setLoadingUsers(false));
    if (isHRAdmin) {
      void loadPreapprovedList();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userProfile, activeTab, companyId, isHRAdmin, showToast]);

  useEffect(() => {
    if (!userProfile) return;
    setLoadingLogs(true);
    const unsub = subscribeAuditLogs(
      companyId,
      userProfile,
      (logs) => {
        setAuditLogs(logs);
        setLoadingLogs(false);
      },
      (err) => {
        setLoadingLogs(false);
        showToast({
          variant: 'error',
          title: 'Unable to subscribe to audit logs',
          description: err.message,
        });
      }
    );
    return () => unsub();
  }, [companyId, userProfile, showToast]);

  if (!userProfile) return null;

  const handleSaveCompany = async (values: CompanyFormValues) => {
    setSavingCompany(true);
    try {
      await updateCompanyProfile(companyId, values, userProfile);
      await refreshWorkspace();
      showToast({
        variant: 'success',
        title: 'Company profile updated',
        description: 'Organization settings saved and logged to the audit trail.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to update company profile',
        description: err instanceof Error ? err.message : 'Check your permissions.',
      });
    } finally {
      setSavingCompany(false);
    }
  };

  const handleCaptureCurrentOfficeGps = async () => {
    setCapturingOfficeGps(true);
    try {
      const coords = await getCurrentGpsPosition();
      policiesForm.setValue('officeLatitude', coords.latitude, { shouldValidate: true });
      policiesForm.setValue('officeLongitude', coords.longitude, { shouldValidate: true });
      policiesForm.setValue('enforceOfficeGeofence', true, { shouldValidate: true });
      showToast({
        variant: 'success',
        title: 'Office GPS captured',
        description: `Coordinates set to ${coords.latitude}, ${coords.longitude} (±${coords.accuracyMeters}m). Click Save HR & Payroll Policies to apply.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to detect GPS location',
        description: err instanceof Error ? err.message : 'Enable location access and retry.',
      });
    } finally {
      setCapturingOfficeGps(false);
    }
  };

  const handleSavePolicies = async (values: CompanySettingsFormValues) => {
    setSavingPolicies(true);
    try {
      await updateCompanySettings(companyId, values, userProfile);
      await refreshWorkspace();
      showToast({
        variant: 'success',
        title: 'HR & leave policies updated',
        description: 'Attendance grace, 200m office geofence, leave quotas, and alert thresholds saved.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to update policies',
        description: err instanceof Error ? err.message : 'Check your permissions.',
      });
    } finally {
      setSavingPolicies(false);
    }
  };

  const handleTogglePermission = (permKey: string) => {
    if (!isSuperAdmin || selectedRoleId === UserRole.SUPER_ADMIN) return;
    setDraftPermissions((prev) =>
      prev.includes(permKey) ? prev.filter((k) => k !== permKey) : [...prev, permKey]
    );
  };

  const handleSaveRolePermissions = async () => {
    const roleDef = roles.find((r) => r.id === selectedRoleId);
    if (!roleDef || !isSuperAdmin) return;
    setSavingRole(true);
    try {
      await updateRolePermissions(roleDef, draftPermissions, userProfile);
      showToast({
        variant: 'success',
        title: `${roleDef.label} permissions saved`,
        description: `${draftPermissions.length} active permissions persisted.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to save role permissions',
        description: err instanceof Error ? err.message : 'Super Admin access required.',
      });
    } finally {
      setSavingRole(false);
    }
  };

  const handleConfirmUserRoleChange = async () => {
    if (!pendingRoleChange) return;
    const { user, nextRole } = pendingRoleChange;
    setPendingRoleChange(null);
    try {
      await adminUpdateUserRole(
        user,
        {
          role: nextRole,
          department: user.department,
          jobTitle: user.jobTitle,
          status: user.status,
        },
        userProfile
      );
      setCompanyUsers((prev) =>
        prev.map((u) => (u.uid === user.uid ? { ...u, role: nextRole } : u))
      );
      showToast({
        variant: 'success',
        title: 'User role updated',
        description: `${user.displayName} is now assigned ${nextRole}.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Role update rejected',
        description: err instanceof Error ? err.message : 'Super Admin privilege required.',
      });
    }
  };

  const openAddPreapproveModal = () => {
    setEditingPreapproved(null);
    setPreapproveEmail('');
    setPreapproveRole(UserRole.EMPLOYEE);
    setPreapproveEmpId('');
    setPreapproveStatus('invited');
    setPreapproveError(null);
    setPreapproveModalOpen(true);
  };

  const openEditPreapproveModal = (entry: SupabasePreapprovedUser) => {
    setEditingPreapproved(entry);
    setPreapproveEmail(entry.email);
    setPreapproveRole(entry.assigned_role as UserRole);
    setPreapproveEmpId(entry.linked_employee_id || '');
    setPreapproveStatus(entry.status);
    setPreapproveError(null);
    setPreapproveModalOpen(true);
  };

  const handleSavePreapprovedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !isSuperAdmin) return;
    const emailLower = preapproveEmail.trim().toLowerCase();
    const emailRegex = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/i;
    if (!emailLower || !emailRegex.test(emailLower)) {
      setPreapproveError('Enter a valid email address.');
      return;
    }

    const linkedEmp = employees.find((emp) => emp.id === preapproveEmpId) ?? null;
    setPreapproveError(null);
    setSavingPreapprove(true);
    try {
      const { user: saved, updated } = await savePreapprovedUser({
        companyId,
        email: emailLower,
        assignedRole: preapproveRole,
        linkedEmployeeId: linkedEmp?.id ?? null,
        linkedEmployeeCode: linkedEmp?.employeeCode ?? null,
        linkedEmployeeName: linkedEmp?.fullName ?? null,
        linkedDepartmentName: linkedEmp?.departmentName ?? null,
        status: preapproveStatus,
      });

      // Mirror into Firestore preapproved_access so Firestore rules verify role & employee link on Google sign-in
      await upsertPreapprovedAccessMirror({
        email: emailLower,
        companyId,
        companyOwnerUid: userProfile.companyOwnerUid || userProfile.uid,
        assignedRole: preapproveRole,
        linkedEmployeeId: linkedEmp?.id ?? null,
        linkedEmployeeName: linkedEmp?.fullName ?? null,
        department: linkedEmp?.departmentName || (preapproveRole === UserRole.SUPER_ADMIN ? 'Administration' : 'General'),
        status: preapproveStatus,
        actorUid: userProfile.uid,
      });

      setPreapprovedUsers((prev) => {
        const filtered = prev.filter((item) => item.id !== saved.id && item.email.toLowerCase() !== emailLower);
        return [saved, ...filtered];
      });
      setPreapprovedNotice(null);
      setPreapproveModalOpen(false);
      showToast({
        variant: 'success',
        title: updated ? 'Pre-approved user updated' : 'Email pre-approved in Supabase',
        description: `${emailLower} will receive ${preapproveRole}${
          linkedEmp ? ` linked to ${linkedEmp.fullName}` : ''
        } on next Google sign-in.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save pre-approved user.';
      setPreapproveError(msg);
      showToast({
        variant: 'error',
        title: 'Failed to save pre-approved email',
        description: msg,
      });
    } finally {
      setSavingPreapprove(false);
    }
  };

  const handleConfirmDeletePreapproved = async () => {
    if (!pendingDeletePreapproved) return;
    const target = pendingDeletePreapproved;
    setPendingDeletePreapproved(null);
    try {
      await deletePreapprovedUser(target.id, companyId);
      await deletePreapprovedAccessMirror(target.email);
      setPreapprovedUsers((prev) => prev.filter((item) => item.id !== target.id));
      showToast({
        variant: 'success',
        title: 'Pre-approval removed',
        description: `${target.email} was removed from Supabase and access rules.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to remove pre-approved email',
        description: err instanceof Error ? err.message : 'Super Admin privilege required.',
      });
    }
  };

  const handleConfirmWorkspaceReset = async () => {
    if (resetConfirmStep === 1) {
      setResetConfirmStep(2);
      return;
    }
    if (resetConfirmStep !== 2) return;

    setResetConfirmStep(0);
    setResettingWorkspace(true);
    try {
      const removedCount = await clearAllCompanyOperationalData(companyId, userProfile);
      await refreshWorkspace();
      showToast({
        variant: 'success',
        title: 'Workspace operational data cleared',
        description:
          removedCount > 0
            ? `Permanently removed ${removedCount} operational record(s). Company settings and user accounts were preserved.`
            : 'Workspace had no operational records to remove.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Workspace reset failed',
        description: err instanceof Error ? err.message : 'Super Admin privilege required.',
      });
    } finally {
      setResettingWorkspace(false);
    }
  };

  const selectedRoleDef: FirestoreRoleDefinition | undefined = roles.find(
    (r) => r.id === selectedRoleId
  );

  const userColumns: TableColumn<FirestoreUserProfile>[] = [
    {
      key: 'displayName',
      header: 'User',
      sortable: true,
      sortValue: (u) => u.displayName,
      render: (u) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{u.displayName}</p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {u.uid.slice(0, 14)}...
          </p>
        </div>
      ),
    },
    {
      key: 'department',
      header: 'Department / Title',
      render: (u) => (
        <div>
          <p className="text-slate-800 dark:text-slate-200">{u.department}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{u.jobTitle}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (u) => (
        <span
          className={
            u.status === 'active'
              ? 'font-medium text-emerald-700 dark:text-emerald-400'
              : 'font-medium text-slate-500 dark:text-slate-400'
          }
        >
          {u.status === 'active' ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'linkedEmployee',
      header: 'Linked Employee (Payslips)',
      render: (u) => {
        const currentEmp = employees.find((e) => e.linkedUid === u.uid) ?? null;
        if (!isSuperAdmin) {
          return (
            <span className="text-xs text-slate-600 dark:text-slate-300">
              {currentEmp ? `${currentEmp.fullName} (${currentEmp.employeeCode})` : 'Not linked'}
            </span>
          );
        }
        return (
          <select
            aria-label={`Link employee record for ${u.displayName}`}
            disabled={linkingUserUid === u.uid || employees.length === 0}
            value={currentEmp?.id ?? ''}
            onChange={async (e) => {
              const nextEmpId = e.target.value;
              const nextEmp = employees.find((emp) => emp.id === nextEmpId) ?? null;
              setLinkingUserUid(u.uid);
              try {
                const syncedCount = await linkEmployeeAccount({
                  companyId,
                  targetUid: u.uid,
                  targetDisplayName: u.displayName,
                  nextEmployee: nextEmp,
                  previousEmployee: currentEmp,
                  actor: userProfile,
                });
                showToast({
                  variant: 'success',
                  title: nextEmp ? 'Employee account linked' : 'Employee account unlinked',
                  description: nextEmp
                    ? `${u.displayName} linked to ${nextEmp.fullName} (${nextEmp.employeeCode})${
                        syncedCount > 0
                          ? `. Synced ${syncedCount} published payslip(s).`
                          : '.'
                      }`
                    : `${u.displayName} is no longer linked to an employee profile.`,
                });
              } catch (err) {
                showToast({
                  variant: 'error',
                  title: 'Failed to link employee',
                  description: err instanceof Error ? err.message : 'Check admin permissions.',
                });
              } finally {
                setLinkingUserUid(null);
              }
            }}
            className="h-8 max-w-[220px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-800 dark:text-slate-100 cursor-pointer disabled:opacity-50"
          >
            <option value="">Not linked</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.employeeCode})
              </option>
            ))}
          </select>
        );
      },
    },
    {
      key: 'role',
      header: 'Assigned Role',
      align: 'right',
      render: (u) =>
        isSuperAdmin && u.uid !== userProfile.uid ? (
          <select
            aria-label={`Change role for ${u.displayName}`}
            value={u.role}
            onChange={(e) =>
              setPendingRoleChange({ user: u, nextRole: e.target.value as UserRole })
            }
            className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            {Object.values(UserRole).map((roleVal) => (
              <option key={roleVal} value={roleVal}>
                {roleVal}
              </option>
            ))}
          </select>
        ) : (
          <span className="font-mono text-xs font-medium text-navy-700 dark:text-blue-400">
            {u.role}
          </span>
        ),
    },
  ];

  const auditColumns: TableColumn<FirestoreAuditLog>[] = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      sortable: true,
      sortValue: (l) => l.createdAt?.toMillis() ?? 0,
      render: (l) => (
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
          {l.createdAt ? l.createdAt.toDate().toLocaleString() : 'Pending'}
        </span>
      ),
    },
    {
      key: 'actorName',
      header: 'Actor',
      render: (l) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{l.actorName}</p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {l.actorRole}
          </p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Event',
      render: (l) => (
        <span className="font-mono text-xs font-medium text-navy-700 dark:text-blue-400">
          {l.action}
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Details',
      render: (l) => (
        <span className="text-slate-700 dark:text-slate-300 max-w-md truncate block">
          {l.summary}
        </span>
      ),
    },
  ];

  const preapprovedColumns: TableColumn<SupabasePreapprovedUser>[] = [
    {
      key: 'email',
      header: 'Email Address',
      sortable: true,
      sortValue: (p) => p.email,
      render: (p) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{p.email}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {p.claimed_uid
              ? `Signed in · ${p.claimed_at ? new Date(p.claimed_at).toLocaleDateString() : 'Linked'}`
              : 'Awaiting first Google sign-in'}
          </p>
        </div>
      ),
    },
    {
      key: 'assigned_role',
      header: 'Assigned Role',
      render: (p) => (
        <span className="font-mono text-xs font-medium text-navy-700 dark:text-blue-400">
          {p.assigned_role}
        </span>
      ),
    },
    {
      key: 'linked_employee',
      header: 'Linked Employee',
      render: (p) => (
        <span className="text-xs text-slate-700 dark:text-slate-300">
          {p.linked_employee_name
            ? `${p.linked_employee_name}${p.linked_employee_code ? ` (${p.linked_employee_code})` : ''}`
            : 'Not linked'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <span
          className={
            p.status === 'active'
              ? 'font-medium text-xs text-emerald-700 dark:text-emerald-400'
              : 'font-medium text-xs text-amber-700 dark:text-amber-400'
          }
        >
          {p.status === 'active' ? 'Active' : 'Invited'}
        </span>
      ),
    },
    ...(isSuperAdmin
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (p: SupabasePreapprovedUser) => (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  title={`Edit ${p.email}`}
                  onClick={() => openEditPreapproveModal(p)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={`Remove ${p.email}`}
                  onClick={() => setPendingDeletePreapproved(p)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const handleCheckSupabaseStatus = async () => {
    setSupabaseBusy(true);
    try {
      const status = await fetchSupabaseSyncStatus();
      setSupabaseStatus(status);
      showToast({
        variant: status.configured && status.tablesReady ? 'success' : 'info',
        title: !status.configured
          ? 'Supabase credentials not set yet'
          : status.tablesReady
          ? `Connected to ${status.projectHost}`
          : 'Supabase schema pending',
        description:
          status.message ||
          (status.tablesReady
            ? 'All 18 PeopleNest PostgreSQL tables are ready for sync.'
            : 'Check setup instructions below.'),
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to check Supabase connection',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSupabaseBusy(false);
    }
  };

  const handleDownloadSupabaseSchema = async () => {
    setSupabaseBusy(true);
    try {
      const sql = await fetchSupabaseSchemaSql();
      const blob = new Blob([sql], { type: 'text/sql;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'peoplenest_supabase_schema.sql';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      showToast({
        variant: 'success',
        title: 'Downloaded SQL schema',
        description: 'Run peoplenest_supabase_schema.sql in your Supabase SQL Editor.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to download SQL schema',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSupabaseBusy(false);
    }
  };

  const handleCopySupabaseSchema = async () => {
    setSupabaseBusy(true);
    try {
      const sql = await fetchSupabaseSchemaSql();
      await navigator.clipboard.writeText(sql);
      showToast({
        variant: 'success',
        title: 'SQL schema copied to clipboard',
        description: 'Paste and run it in your Supabase Dashboard > SQL Editor.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to copy SQL schema',
        description: err instanceof Error ? err.message : 'Use Download SQL Schema instead.',
      });
    } finally {
      setSupabaseBusy(false);
    }
  };

  const handleSyncToSupabase = async () => {
    setSupabaseBusy(true);
    try {
      const result = await syncWorkspaceToSupabase({
        companyId,
        company,
        departments,
        designations,
        employees,
        attendanceRecords,
        attendanceCorrections,
        timesheets,
        leaveTypes,
        leaveRequests,
        holidays,
        salaryStructures,
        payrollRuns,
        payslips,
        salaryAdvances,
        expenseClaims,
        performanceGoals,
        performanceReviews,
        hrLetters,
        employeeDocuments,
      });
      setLastSupabaseSync(result);
      showToast({
        variant: 'success',
        title: 'Synced workspace to Supabase',
        description: `Synchronized ${result.totalRows} records across ${Object.keys(result.tables).length} PostgreSQL tables.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Supabase sync failed',
        description: err instanceof Error ? err.message : 'Check server Secrets and SQL schema.',
      });
    } finally {
      setSupabaseBusy(false);
    }
  };

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'company', label: 'Company Profile', icon: <Building2 className="h-3.5 w-3.5" /> },
    { id: 'policies', label: 'HR & Payroll Policies', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
    { id: 'rbac', label: 'Roles & Permissions', icon: <KeyRound className="h-3.5 w-3.5" /> },
    { id: 'users', label: 'User Access', icon: <Users className="h-3.5 w-3.5" /> },
    { id: 'audit', label: 'Audit Logs', icon: <History className="h-3.5 w-3.5" /> },
    ...(isHRAdmin
      ? [
          {
            id: 'supabase' as SettingsTab,
            label: 'Supabase Sync',
            icon: <Database className="h-3.5 w-3.5" />,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header & Tab Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Organization Configuration & Access Governance
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Manage company settings, leave and payroll rules, RBAC permissions, user roles, and immutable audit trails.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            Tenant: {companyId}
          </span>
        </div>

        <div className="mt-5 flex flex-wrap gap-1.5 border-t border-slate-100 dark:border-slate-800 pt-4">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-navy-900 text-white dark:bg-navy-600'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Tab 1: Company Profile */}
      {activeTab === 'company' && (
        <div className="space-y-6">
          <form
            onSubmit={companyForm.handleSubmit(handleSaveCompany)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
          >
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Company Legal Name
                </label>
                <input
                  type="text"
                  {...companyForm.register('name')}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-navy-600"
                />
                {companyForm.formState.errors.name && (
                  <p className="mt-1 text-xs text-red-600">
                    {companyForm.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Payroll Currency
                </label>
                <select
                  {...companyForm.register('payrollCurrency')}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-navy-600"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Headquarters Address
                </label>
                <input
                  type="text"
                  {...companyForm.register('address')}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-navy-600"
                />
                {companyForm.formState.errors.address && (
                  <p className="mt-1 text-xs text-red-600">
                    {companyForm.formState.errors.address.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Office Start Time (24h)
                </label>
                <input
                  type="text"
                  {...companyForm.register('officeStartTime')}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-navy-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Office End Time (24h)
                </label>
                <input
                  type="text"
                  {...companyForm.register('officeEndTime')}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-navy-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Overtime Calculation Basis
                </label>
                <input
                  type="hidden"
                  {...companyForm.register('overtimeMultiplier', { valueAsNumber: true })}
                />
                <div className="flex h-10 w-full items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-3 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Basic Salary Hourly Rate (No Multiplier)
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Standard Working Days
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_DAYS.map((day) => {
                    const selected = companyForm.watch('workingDays').includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => {
                          const current = companyForm.getValues('workingDays');
                          const next = current.includes(day)
                            ? current.filter((d) => d !== day)
                            : [...current, day];
                          companyForm.setValue('workingDays', next, { shouldValidate: true });
                        }}
                        className={`h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          selected
                            ? 'bg-navy-900 text-white border-navy-900 dark:bg-navy-600 dark:border-navy-600'
                            : 'bg-white text-slate-600 border-slate-200 dark:bg-slate-950 dark:text-slate-400 dark:border-slate-700'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 dark:border-slate-800 pt-4">
              <Button
                type="submit"
                variant="primary"
                disabled={savingCompany}
                leftIcon={<Save className="h-4 w-4" />}
              >
                {savingCompany ? 'Saving...' : 'Save Company Profile'}
              </Button>
            </div>
          </form>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Organization Brand Logos
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Active BIMACE brand assets displayed across PeopleNest navigation, sign-in, payslips, and official HR correspondence.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 flex flex-col items-center justify-between gap-3">
                <div className="flex h-24 w-full items-center justify-center rounded-md bg-white p-3 border border-slate-100">
                  <img
                    src={BRAND_LOGOS.fullEmblem}
                    alt="BIMACE 2.0 Business Development Emblem"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Primary Emblem (2.0)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sign-in brand showcase
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 flex flex-col items-center justify-between gap-3">
                <div className="flex h-24 w-full items-center justify-center rounded-md bg-white p-3 border border-slate-100">
                  <img
                    src={BRAND_LOGOS.horizontalWordmark}
                    alt="BIMACE Horizontal Wordmark"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Horizontal Wordmark
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sidebar, HR letters &amp; PDFs
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 flex flex-col items-center justify-between gap-3">
                <div className="flex h-24 w-full items-center justify-center rounded-md bg-white p-3 border border-slate-100">
                  <img
                    src={BRAND_LOGOS.stackedMark}
                    alt="BIMACE Stacked Square Mark"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Compact Square Mark
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Collapsed rail, payslip &amp; tab icon
                  </p>
                </div>
              </div>
            </div>
          </section>

          {isSuperAdmin && (
            <section className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-red-900 dark:text-red-300">
                    Workspace Data Reset
                  </h3>
                  <p className="mt-1 text-xs text-red-700 dark:text-red-400 max-w-2xl">
                    Permanently clear all employees, departments, designations, shifts, attendance, leave, payroll, performance, expenses, and document records for this workspace. Company settings, RBAC roles, and user accounts remain intact.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={resettingWorkspace}
                  leftIcon={<Trash2 className="h-4 w-4" />}
                  onClick={() => setResetConfirmStep(1)}
                >
                  {resettingWorkspace ? 'Clearing Data...' : 'Clear All Operational Data'}
                </Button>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Tab 2: HR & Payroll Policies */}
      {activeTab === 'policies' && (
        <form
          onSubmit={policiesForm.handleSubmit(handleSavePolicies)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6"
        >
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Late Grace Window (Minutes)
              </label>
              <input
                type="number"
                {...policiesForm.register('lateGraceMinutes', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Annual Casual Leave Days
              </label>
              <input
                type="number"
                {...policiesForm.register('annualCasualLeaveDays', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Annual Sick Leave Days
              </label>
              <input
                type="number"
                {...policiesForm.register('annualSickLeaveDays', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Annual Earned Leave Days
              </label>
              <input
                type="number"
                {...policiesForm.register('annualEarnedLeaveDays', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Birthday Alert Lead (Days)
              </label>
              <input
                type="number"
                {...policiesForm.register('notifyBirthdayDaysBefore', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Document Expiry Alert Lead (Days)
              </label>
              <input
                type="number"
                {...policiesForm.register('notifyDocumentExpiryDaysBefore', { valueAsNumber: true })}
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-navy-700 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    200-Meter Office Geofence &amp; Camera Lock
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Attendance selfie cameras (Clock-In, Break-In, Break-Out, Clock-Out) open only when the employee&apos;s GPS is within this radius of the office. If browser GPS is blocked on desktop, right-click your office in Google Maps, copy the coordinates, and paste below.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={capturingOfficeGps}
                leftIcon={<LocateFixed className="h-3.5 w-3.5" />}
                onClick={() => void handleCaptureCurrentOfficeGps()}
              >
                {capturingOfficeGps ? 'Detecting GPS...' : 'Use Current GPS as Office'}
              </Button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="text"
                value={pasteLatLng}
                onChange={(e) => {
                  const next = e.target.value;
                  setPasteLatLng(next);
                  const parsed = parseLatLngInput(next);
                  if (parsed) {
                    policiesForm.setValue('officeLatitude', parsed.latitude, {
                      shouldValidate: true,
                    });
                    policiesForm.setValue('officeLongitude', parsed.longitude, {
                      shouldValidate: true,
                    });
                    policiesForm.setValue('enforceOfficeGeofence', true, {
                      shouldValidate: true,
                    });
                  }
                }}
                placeholder="Quick paste from Google Maps: e.g. 28.613939, 77.209021"
                aria-label="Quick paste office coordinates"
                className="h-9 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Office Latitude
                </label>
                <input
                  type="number"
                  step="0.000001"
                  placeholder="e.g. 28.613939"
                  {...policiesForm.register('officeLatitude', {
                    setValueAs: (v) =>
                      v === '' || v === null || v === undefined ? null : Number(v),
                  })}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                {policiesForm.formState.errors.officeLatitude && (
                  <p className="mt-1 text-xs text-red-600">
                    {policiesForm.formState.errors.officeLatitude.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Office Longitude
                </label>
                <input
                  type="number"
                  step="0.000001"
                  placeholder="e.g. 77.209021"
                  {...policiesForm.register('officeLongitude', {
                    setValueAs: (v) =>
                      v === '' || v === null || v === undefined ? null : Number(v),
                  })}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                {policiesForm.formState.errors.officeLongitude && (
                  <p className="mt-1 text-xs text-red-600">
                    {policiesForm.formState.errors.officeLongitude.message}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Allowed Camera Radius (Meters)
                </label>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  {...policiesForm.register('officeGeofenceRadiusMeters', {
                    valueAsNumber: true,
                  })}
                  className="h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                {policiesForm.formState.errors.officeGeofenceRadiusMeters && (
                  <p className="mt-1 text-xs text-red-600">
                    {policiesForm.formState.errors.officeGeofenceRadiusMeters.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col justify-end">
                <label className="flex h-10 items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 cursor-pointer">
                  <input
                    type="checkbox"
                    {...policiesForm.register('enforceOfficeGeofence')}
                    className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-navy-600"
                  />
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Lock camera outside zone
                  </span>
                </label>
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-slate-100 dark:border-slate-800 pt-4">
            <Button
              type="submit"
              variant="primary"
              disabled={savingPolicies}
              leftIcon={<Save className="h-4 w-4" />}
            >
              {savingPolicies ? 'Saving...' : 'Save HR & Payroll Policies'}
            </Button>
          </div>
        </form>
      )}

      {/* Tab 3: Roles & Permissions Matrix */}
      {activeTab === 'rbac' && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {Object.values(UserRole).map((rKey) => {
                const roleItem = roles.find((r) => r.id === rKey);
                const active = selectedRoleId === rKey;
                return (
                  <button
                    key={rKey}
                    type="button"
                    onClick={() => setSelectedRoleId(rKey)}
                    className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-navy-900 text-white dark:bg-navy-600'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {roleItem?.label ?? rKey}
                  </button>
                );
              })}
            </div>

            {isSuperAdmin && selectedRoleId !== UserRole.SUPER_ADMIN && (
              <Button
                variant="primary"
                size="sm"
                disabled={savingRole}
                leftIcon={<Save className="h-3.5 w-3.5" />}
                onClick={handleSaveRolePermissions}
              >
                {savingRole ? 'Saving...' : 'Save Role Permissions'}
              </Button>
            )}
          </div>

          {selectedRoleDef && (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {selectedRoleDef.description}
              {!isSuperAdmin && ' (Read-only: only Super Admin can modify RBAC permissions.)'}
              {isSuperAdmin &&
                selectedRoleId === UserRole.SUPER_ADMIN &&
                ' (Super Admin retains full governance permissions.)'}
            </p>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {ALL_PERMISSION_KEYS.map((perm) => {
              const checked = draftPermissions.includes(perm.key);
              const disabled = !isSuperAdmin || selectedRoleId === UserRole.SUPER_ADMIN;
              return (
                <button
                  key={perm.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleTogglePermission(perm.key)}
                  className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                    checked
                      ? 'border-navy-300 bg-navy-50/60 dark:border-navy-700 dark:bg-navy-950/60'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/30'
                  } ${disabled ? 'opacity-80 cursor-default' : 'cursor-pointer hover:border-navy-400'}`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      checked
                        ? 'border-navy-800 bg-navy-900 text-white dark:border-navy-500 dark:bg-navy-600'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {perm.label}
                    </p>
                    <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {perm.module} · {perm.key}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 4: User Access */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isSuperAdmin
                  ? 'Manage verified organization accounts, pre-approve emails, and assign roles.'
                  : 'Showing your account scope. Super Admin privileges are required to reassign user roles.'}
              </p>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isSuperAdmin && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                    onClick={openAddPreapproveModal}
                  >
                    Add User / Pre-Approve Email
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingUsers || loadingPreapproved ? 'animate-spin' : ''}`}
                    />
                  }
                  onClick={() => {
                    setLoadingUsers(true);
                    fetchCompanyUsers(userProfile)
                      .then(setCompanyUsers)
                      .finally(() => setLoadingUsers(false));
                    if (isHRAdmin) {
                      void loadPreapprovedList();
                    }
                  }}
                >
                  Reload Users
                </Button>
              </div>
            </div>
            <DataTable
              columns={userColumns}
              data={companyUsers}
              rowKey={(u) => u.uid}
              loading={loadingUsers}
              emptyTitle="No user accounts found"
              emptyDescription="Verified users who sign in to PeopleNest will appear here."
            />
          </div>

          {isHRAdmin && (
            <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pre-Approved Emails (Supabase)
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    When someone signs in with Google using a matching email below, their assigned role, linked employee record, and Attendance / Face Clock-In permissions unlock automatically.
                  </p>
                </div>
              </div>
              {preapprovedNotice && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 dark:border-amber-900/60 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
                  {preapprovedNotice}
                </div>
              )}
              <DataTable
                columns={preapprovedColumns}
                data={preapprovedUsers}
                rowKey={(p) => p.id}
                loading={loadingPreapproved}
                emptyTitle="No pre-approved emails yet"
                emptyDescription="Click '+ Add User / Pre-Approve Email' above to invite staff and pre-assign their role and employee profile."
              />
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Audit Logs */}
      {activeTab === 'audit' && (
        <div className="space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Immutable administrative and role-change audit trail enforced by backend security rules.
          </p>
          <DataTable
            columns={auditColumns}
            data={auditLogs}
            rowKey={(l) => l.id}
            loading={loadingLogs}
            emptyTitle="No audit events logged yet"
            emptyDescription="Configuration changes, role updates, and workspace initializations appear here."
          />
        </div>
      )}

      {/* Tab 6: Supabase PostgreSQL Sync */}
      {activeTab === 'supabase' && isHRAdmin && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Supabase PostgreSQL Sync
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Workforce, attendance, leave, payroll runs, payslips, expense, and HR document changes auto-sync in the background to your external Supabase PostgreSQL database when connected, or you can force an immediate sync below.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                disabled={supabaseBusy}
                leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${supabaseBusy ? 'animate-spin' : ''}`} />}
                onClick={() => void handleCheckSupabaseStatus()}
              >
                Verify Connection
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={supabaseBusy}
                leftIcon={<Database className="h-3.5 w-3.5" />}
                onClick={() => void handleSyncToSupabase()}
              >
                Sync Workspace Now
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                1. Initialize Tables in Supabase
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Open your Supabase project dashboard, navigate to <strong>SQL Editor</strong>, and run the PeopleNest schema script once to create all Row-Level-Security tables.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={supabaseBusy}
                  leftIcon={<Copy className="h-3.5 w-3.5" />}
                  onClick={() => void handleCopySupabaseSchema()}
                >
                  Copy SQL Schema
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={supabaseBusy}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => void handleDownloadSupabaseSchema()}
                >
                  Download .sql
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                2. Configure Server Secrets
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                In AI Studio <strong>Settings → Secrets</strong>, add these two server-only environment variables from your Supabase project <strong>Settings → API</strong>:
              </p>
              <div className="space-y-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                <div className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                  SUPABASE_URL
                </div>
                <div className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                  SUPABASE_SERVICE_ROLE_KEY
                </div>
              </div>
            </div>
          </div>

          {supabaseStatus?.message && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
              {supabaseStatus.message}
            </div>
          )}

          {(lastSupabaseSync || (supabaseStatus?.configured && supabaseStatus.tablesReady)) && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Synced PostgreSQL Table Counts
                </h4>
                {lastSupabaseSync && (
                  <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                    Synced {lastSupabaseSync.totalRows} rows at{' '}
                    {new Date(lastSupabaseSync.syncedAtIso).toLocaleTimeString()}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(
                  lastSupabaseSync?.tables || supabaseStatus?.rowCounts || {}
                ).map(([tableName, count]) => (
                  <div
                    key={tableName}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2"
                  >
                    <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {tableName.replace(/^pn_/, '')}
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {count}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(pendingRoleChange)}
        title="Confirm User Role Change"
        description={
          pendingRoleChange
            ? `Change ${pendingRoleChange.user.displayName}'s role from ${pendingRoleChange.user.role} to ${pendingRoleChange.nextRole}? Backend permissions update immediately.`
            : ''
        }
        confirmLabel="Assign Role"
        onConfirm={handleConfirmUserRoleChange}
        onCancel={() => setPendingRoleChange(null)}
      />

      <ConfirmDialog
        open={resetConfirmStep > 0}
        variant="danger"
        title={
          resetConfirmStep === 2
            ? 'Final Confirmation: Clear All Operational Data?'
            : 'Clear Workspace Operational Data?'
        }
        description={
          resetConfirmStep === 2
            ? 'This action cannot be undone. Every employee record, attendance entry, leave request, payroll run, payslip, review, expense, and document in this tenant will be permanently deleted.'
            : 'Proceeding will delete all workforce, time, leave, payroll, performance, expense, and document records while preserving company settings and user accounts.'
        }
        confirmLabel={resetConfirmStep === 2 ? 'Permanently Delete All Data' : 'Continue'}
        onConfirm={() => void handleConfirmWorkspaceReset()}
        onCancel={() => setResetConfirmStep(0)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeletePreapproved)}
        variant="danger"
        title="Remove Pre-Approved Email?"
        description={
          pendingDeletePreapproved
            ? `Remove ${pendingDeletePreapproved.email} from the Supabase pre-approved list? Future sign-ins with this email will no longer automatically receive ${pendingDeletePreapproved.assigned_role}.`
            : ''
        }
        confirmLabel="Remove"
        onConfirm={() => void handleConfirmDeletePreapproved()}
        onCancel={() => setPendingDeletePreapproved(null)}
      />

      {preapproveModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preapprove-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-50 text-navy-700 dark:bg-navy-900/50 dark:text-blue-300">
                  <UserPlus className="h-4 w-4" />
                </div>
                <div>
                  <h3
                    id="preapprove-modal-title"
                    className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                  >
                    {editingPreapproved ? 'Edit Pre-Approved Email' : 'Add User / Pre-Approve Email'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Stored in Supabase & applied automatically on Google sign-in
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setPreapproveModalOpen(false)}
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePreapprovedUser} className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="preapprove-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Email Address <span className="text-rose-500">*</span>
                </label>
                <input
                  id="preapprove-email"
                  type="email"
                  required
                  disabled={Boolean(editingPreapproved)}
                  value={preapproveEmail}
                  onChange={(e) => setPreapproveEmail(e.target.value)}
                  placeholder="employee@company.com"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 focus:border-navy-600 focus:outline-none disabled:opacity-60"
                />
              </div>

              <div>
                <label
                  htmlFor="preapprove-role"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Assigned Role
                </label>
                <select
                  id="preapprove-role"
                  value={preapproveRole}
                  onChange={(e) => setPreapproveRole(e.target.value as UserRole)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value={UserRole.SUPER_ADMIN}>SUPER_ADMIN</option>
                  <option value={UserRole.HR_ADMIN}>HR_ADMIN</option>
                  <option value={UserRole.MANAGER}>MANAGER</option>
                  <option value={UserRole.EMPLOYEE}>EMPLOYEE</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="preapprove-employee"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Linked Employee
                </label>
                <select
                  id="preapprove-employee"
                  value={preapproveEmpId}
                  onChange={(e) => setPreapproveEmpId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="">Not linked yet (link later)</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode}) — {emp.departmentName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="preapprove-status"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Status
                </label>
                <select
                  id="preapprove-status"
                  value={preapproveStatus}
                  onChange={(e) => setPreapproveStatus(e.target.value as 'active' | 'invited')}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="invited">Invited</option>
                  <option value="active">Active</option>
                </select>
              </div>

              {preapproveError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {preapproveError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={savingPreapprove}
                  onClick={() => setPreapproveModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={savingPreapprove}
                  leftIcon={<Save className="h-3.5 w-3.5" />}
                >
                  {savingPreapprove
                    ? 'Saving...'
                    : editingPreapproved
                    ? 'Update Access'
                    : 'Save & Pre-Approve'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
