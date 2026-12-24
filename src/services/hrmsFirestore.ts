import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CompanyFormValues, CompanySettingsFormValues, PrivateContactFormValues } from '../lib/validation';
import { UserRole } from '../types/hrms';
import { claimPreapprovedAccess } from './supabaseSync';

export const DEFAULT_COMPANY_ID = 'peoplenest-hq';
export const DEFAULT_SETTINGS_ID = 'default';
export const BOOTSTRAP_OWNER_EMAIL = 'shivamsingh64616161@gmail.com';

export interface FirestoreUserProfile {
  uid: string;
  displayName: string;
  photoUrl?: string;
  companyId: string;
  companyOwnerUid: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreUserPrivateInfo {
  uid: string;
  email: string;
  phone?: string;
  address?: string;
  emergencyContact?: string;
  updatedAt?: Timestamp;
}

export interface FirestoreRoleDefinition {
  id: UserRole;
  label: string;
  description: string;
  permissions: string[];
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface FirestoreCompany {
  id: string;
  name: string;
  address: string;
  workingDays: string[];
  officeStartTime: string;
  officeEndTime: string;
  overtimeMultiplier: number;
  payrollCurrency: 'INR' | 'USD' | 'EUR' | 'GBP';
  ownerUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreCompanySettings {
  companyId: string;
  lateGraceMinutes: number;
  annualCasualLeaveDays: number;
  annualSickLeaveDays: number;
  annualEarnedLeaveDays: number;
  pfEnabled: boolean;
  esiEnabled: boolean;
  tdsEnabled: boolean;
  professionalTaxEnabled: boolean;
  notifyBirthdayDaysBefore: number;
  notifyDocumentExpiryDaysBefore: number;
  officeLatitude?: number;
  officeLongitude?: number;
  officeGeofenceRadiusMeters?: number;
  enforceOfficeGeofence?: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface FirestoreAuditLog {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
  createdAt?: Timestamp;
}

export const ALL_PERMISSION_KEYS: { key: string; label: string; module: string }[] = [
  { key: 'company:configure', label: 'Configure company settings & policies', module: 'Settings' },
  { key: 'rbac:manage', label: 'Manage roles & permissions matrix', module: 'Settings' },
  { key: 'employees:manage', label: 'Add, edit & deactivate employees', module: 'Employees' },
  { key: 'employees:view_restricted', label: 'View restricted salary & bank details', module: 'Employees' },
  { key: 'departments:manage', label: 'Create departments & assign heads', module: 'Departments' },
  { key: 'attendance:manage', label: 'Audit & approve attendance corrections', module: 'Attendance' },
  { key: 'attendance:clock', label: 'Clock in/out & log breaks', module: 'Attendance' },
  { key: 'shifts:manage', label: 'Create & assign work shifts', module: 'Shifts' },
  { key: 'leave:approve_manager', label: 'Approve team leave requests', module: 'Leave Management' },
  { key: 'leave:approve_hr', label: 'Final HR leave & holiday control', module: 'Leave Management' },
  { key: 'leave:apply', label: 'Apply for leave & check balance', module: 'Leave Management' },
  { key: 'timesheets:approve', label: 'Approve team timesheets', module: 'Timesheets' },
  { key: 'payroll:process', label: 'Process monthly payroll & structures', module: 'Payroll' },
  { key: 'payroll:view_self', label: 'Download personal PDF payslips', module: 'Payroll' },
  { key: 'performance:review', label: 'Conduct team performance reviews', module: 'Performance' },
  { key: 'expenses:approve', label: 'Approve employee expense claims', module: 'Expenses' },
  { key: 'documents:manage', label: 'Manage employee compliance vault', module: 'Documents' },
  { key: 'reports:export', label: 'Generate & export Excel/CSV/PDF reports', module: 'Reports' },
  { key: 'audit:view', label: 'View security & configuration audit logs', module: 'Settings' },
];

export const DEFAULT_ROLE_SEED: Record<
  UserRole,
  { label: string; description: string; permissions: string[] }
> = {
  [UserRole.SUPER_ADMIN]: {
    label: 'Super Admin',
    description: 'Complete organization access, company configuration, RBAC permission governance, and cross-department oversight.',
    permissions: ALL_PERMISSION_KEYS.map((p) => p.key),
  },
  [UserRole.HR_ADMIN]: {
    label: 'HR Admin',
    description: 'Manage employee lifecycle, attendance auditing, leave governance, payroll runs, compliance documents, and reports.',
    permissions: [
      'employees:manage',
      'employees:view_restricted',
      'departments:manage',
      'attendance:manage',
      'attendance:clock',
      'shifts:manage',
      'leave:approve_hr',
      'leave:apply',
      'payroll:process',
      'payroll:view_self',
      'performance:review',
      'expenses:approve',
      'documents:manage',
      'reports:export',
      'audit:view',
    ],
  },
  [UserRole.MANAGER]: {
    label: 'Manager',
    description: 'View-only access to assigned teams, attendance, shifts, leave, timesheets, performance, and expenses. No payroll or reports access.',
    permissions: [],
  },
  [UserRole.EMPLOYEE]: {
    label: 'Employee',
    description: 'View-only access to permitted workspace modules. Changes, payroll, reports, and settings are restricted to admins.',
    permissions: [],
  },
};

export interface FirestorePreapprovedAccess {
  email: string;
  companyId: string;
  companyOwnerUid: string;
  assignedRole: UserRole;
  linkedEmployeeId?: string;
  linkedEmployeeName?: string;
  department?: string;
  status: 'active' | 'invited';
  updatedBy: string;
  updatedAt?: Timestamp;
}

const DEFAULT_ROLE_TITLE_MAP: Record<UserRole, string> = {
  [UserRole.SUPER_ADMIN]: 'Super Administrator',
  [UserRole.HR_ADMIN]: 'HR Administrator',
  [UserRole.MANAGER]: 'Manager',
  [UserRole.EMPLOYEE]: 'Team Member',
};

export async function upsertPreapprovedAccessMirror(params: {
  email: string;
  companyId: string;
  companyOwnerUid: string;
  assignedRole: UserRole;
  linkedEmployeeId?: string | null;
  linkedEmployeeName?: string | null;
  department?: string | null;
  status: 'active' | 'invited';
  actorUid: string;
}): Promise<void> {
  const emailLower = params.email.trim().toLowerCase();
  const path = `preapproved_access/${emailLower}`;
  const payload: Record<string, unknown> = {
    email: emailLower,
    companyId: params.companyId,
    companyOwnerUid: params.companyOwnerUid,
    assignedRole: params.assignedRole,
    status: params.status,
    updatedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  };
  if (params.linkedEmployeeId) {
    payload.linkedEmployeeId = params.linkedEmployeeId.slice(0, 128);
  }
  if (params.linkedEmployeeName) {
    payload.linkedEmployeeName = params.linkedEmployeeName.slice(0, 120);
  }
  if (params.department) {
    payload.department = params.department.slice(0, 80);
  }
  try {
    await setDoc(doc(db, 'preapproved_access', emailLower), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePreapprovedAccessMirror(email: string): Promise<void> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return;
  try {
    await deleteDoc(doc(db, 'preapproved_access', emailLower));
  } catch {
    // Non-fatal if mirror doc was already removed or absent
  }
}

async function applyPreapprovedEmployeeLink(
  user: User,
  companyId: string,
  linkedEmployeeId?: string
): Promise<void> {
  if (!linkedEmployeeId) return;
  try {
    const empRef = doc(db, 'companies', companyId, 'employees', linkedEmployeeId);
    const empSnap = await getDoc(empRef);
    if (!empSnap.exists()) return;
    const empData = empSnap.data() as { linkedUid?: string };
    if (!empData.linkedUid || empData.linkedUid === '') {
      await updateDoc(empRef, {
        linkedUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking: role grant still succeeds even if employee was deleted or already linked
  }
}

export async function bootstrapUserWorkspace(user: User): Promise<FirestoreUserProfile> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const emailLower = (user.email ?? '').trim().toLowerCase();
  const isBootstrapOwner =
    Boolean(user.emailVerified) && emailLower === BOOTSTRAP_OWNER_EMAIL.toLowerCase();

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  let preapprovedMirror: FirestorePreapprovedAccess | null = null;
  if (!isBootstrapOwner && user.emailVerified && emailLower) {
    // Step 1: Verify & claim pre-approved email in Supabase (authoritative store)
    await claimPreapprovedAccess().catch(() => ({ matched: false, entry: null }));
    // Step 2: Load the verified Firestore preapproved_access mirror enforced by security rules
    try {
      const preSnap = await getDoc(doc(db, 'preapproved_access', emailLower));
      if (preSnap.exists()) {
        preapprovedMirror = preSnap.data() as FirestorePreapprovedAccess;
      }
    } catch {
      preapprovedMirror = null;
    }
  }

  const shouldGrantSuperAdmin =
    isBootstrapOwner || preapprovedMirror?.assignedRole === UserRole.SUPER_ADMIN;

  if (shouldGrantSuperAdmin) {
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: isBootstrapOwner ? user.email ?? BOOTSTRAP_OWNER_EMAIL : emailLower,
          grantedBy: isBootstrapOwner ? 'bootstrap' : 'preapproved',
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      if (isBootstrapOwner) {
        handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
      }
    }
  }

  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as FirestoreUserProfile;
    if (!isBootstrapOwner && preapprovedMirror) {
      const targetDept = (preapprovedMirror.department || existingData.department || 'General').slice(0, 80);
      const targetTitle = (
        DEFAULT_ROLE_TITLE_MAP[preapprovedMirror.assignedRole] || existingData.jobTitle || 'Team Member'
      ).slice(0, 80);
      const needsUpgrade =
        existingData.role !== preapprovedMirror.assignedRole ||
        existingData.companyId !== preapprovedMirror.companyId ||
        existingData.companyOwnerUid !== preapprovedMirror.companyOwnerUid ||
        existingData.status !== 'active' ||
        (preapprovedMirror.department && existingData.department !== targetDept);
      if (needsUpgrade) {
        try {
          await updateDoc(userRef, {
            role: preapprovedMirror.assignedRole,
            companyId: preapprovedMirror.companyId,
            companyOwnerUid: preapprovedMirror.companyOwnerUid,
            department: targetDept,
            jobTitle: targetTitle,
            status: 'active',
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Keep existing profile if rules reject upgrade
        }
      }
      await applyPreapprovedEmployeeLink(
        user,
        preapprovedMirror.companyId,
        preapprovedMirror.linkedEmployeeId
      );
      const refreshedSnap = await getDoc(userRef);
      return refreshedSnap.exists()
        ? (refreshedSnap.data() as FirestoreUserProfile)
        : existingData;
    }

    if (isBootstrapOwner && existingData.role === UserRole.SUPER_ADMIN) {
      await ensureCompanyAndRolesSeeded(user, existingData.companyId);
    }
    return existingData;
  }

  const displayName = (user.displayName || user.email?.split('@')[0] || 'PeopleNest User').slice(0, 120);
  const photoUrl = user.photoURL ? user.photoURL.slice(0, 512) : undefined;

  const assignedRole = isBootstrapOwner
    ? UserRole.SUPER_ADMIN
    : preapprovedMirror?.assignedRole ?? UserRole.EMPLOYEE;
  const assignedCompanyId = isBootstrapOwner
    ? DEFAULT_COMPANY_ID
    : preapprovedMirror?.companyId ?? DEFAULT_COMPANY_ID;
  const assignedCompanyOwner = isBootstrapOwner
    ? user.uid
    : preapprovedMirror?.companyOwnerUid ?? 'bootstrap-pending';
  const assignedDepartment = isBootstrapOwner
    ? 'Administration'
    : (preapprovedMirror?.department || 'General').slice(0, 80);
  const assignedJobTitle = isBootstrapOwner
    ? 'Super Administrator'
    : DEFAULT_ROLE_TITLE_MAP[assignedRole] || 'Team Member';

  const profilePayload: Record<string, unknown> = {
    uid: user.uid,
    displayName,
    companyId: assignedCompanyId,
    companyOwnerUid: assignedCompanyOwner,
    role: assignedRole,
    department: assignedDepartment,
    jobTitle: assignedJobTitle,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (photoUrl) {
    profilePayload.photoUrl = photoUrl;
  }

  try {
    await setDoc(userRef, profilePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }

  const privateRef = doc(db, 'users', user.uid, 'private', 'contact');
  try {
    await setDoc(privateRef, {
      uid: user.uid,
      email: (user.email ?? 'unknown@peoplenest.app').slice(0, 160),
      phone: '',
      address: '',
      emergencyContact: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/private/contact`);
  }

  if (!isBootstrapOwner && preapprovedMirror?.linkedEmployeeId) {
    await applyPreapprovedEmployeeLink(
      user,
      assignedCompanyId,
      preapprovedMirror.linkedEmployeeId
    );
  }

  if (isBootstrapOwner) {
    await ensureCompanyAndRolesSeeded(user, DEFAULT_COMPANY_ID);
    await writeAuditLog({
      companyId: DEFAULT_COMPANY_ID,
      companyOwnerUid: user.uid,
      actorUid: user.uid,
      actorName: displayName,
      actorRole: UserRole.SUPER_ADMIN,
      action: 'WORKSPACE_INITIALIZED',
      targetCollection: 'companies',
      targetId: DEFAULT_COMPANY_ID,
      summary: 'Initialized PeopleNest company configuration, RBAC roles, and Super Admin account.',
    });
  }

  const createdSnap = await getDoc(userRef);
  return createdSnap.data() as FirestoreUserProfile;
}

async function ensureCompanyAndRolesSeeded(user: User, companyId: string) {
  const companyRef = doc(db, 'companies', companyId);
  try {
    const companySnap = await getDoc(companyRef);
    if (!companySnap.exists()) {
      await setDoc(companyRef, {
        id: companyId,
        name: 'PeopleNest',
        address: 'Headquarters',
        workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        officeStartTime: '09:30',
        officeEndTime: '18:30',
        overtimeMultiplier: 1,
        payrollCurrency: 'INR',
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}`);
  }

  const settingsRef = doc(db, 'companies', companyId, 'settings', DEFAULT_SETTINGS_ID);
  try {
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        companyId,
        lateGraceMinutes: 15,
        annualCasualLeaveDays: 12,
        annualSickLeaveDays: 10,
        annualEarnedLeaveDays: 15,
        pfEnabled: false,
        esiEnabled: false,
        tdsEnabled: false,
        professionalTaxEnabled: false,
        notifyBirthdayDaysBefore: 3,
        notifyDocumentExpiryDaysBefore: 30,
        officeGeofenceRadiusMeters: 200,
        enforceOfficeGeofence: true,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}/settings/${DEFAULT_SETTINGS_ID}`);
  }

  try {
    const batch = writeBatch(db);
    let needsBatch = false;
    for (const roleKey of Object.values(UserRole)) {
      const roleRef = doc(db, 'roles', roleKey);
      const existingRole = await getDoc(roleRef);
      if (!existingRole.exists()) {
        const seed = DEFAULT_ROLE_SEED[roleKey];
        batch.set(roleRef, {
          id: roleKey,
          label: seed.label,
          description: seed.description,
          permissions: seed.permissions,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        needsBatch = true;
      }
    }
    if (needsBatch) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'roles');
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: FirestoreUserProfile | null) => void,
  onError: (err: Error) => void
) {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as FirestoreUserProfile) : null);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function fetchUserPrivateContact(uid: string): Promise<FirestoreUserPrivateInfo | null> {
  const path = `users/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact'));
    return snap.exists() ? (snap.data() as FirestoreUserPrivateInfo) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updateUserPrivateContact(
  uid: string,
  values: PrivateContactFormValues
): Promise<void> {
  const path = `users/${uid}/private/contact`;
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'contact'), {
      phone: values.phone.slice(0, 32),
      address: values.address.slice(0, 240),
      emergencyContact: values.emergencyContact.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchCompanyAndSettings(companyId: string): Promise<{
  company: FirestoreCompany | null;
  settings: FirestoreCompanySettings | null;
}> {
  try {
    const [companySnap, settingsSnap] = await Promise.all([
      getDoc(doc(db, 'companies', companyId)),
      getDoc(doc(db, 'companies', companyId, 'settings', DEFAULT_SETTINGS_ID)),
    ]);
    return {
      company: companySnap.exists() ? (companySnap.data() as FirestoreCompany) : null,
      settings: settingsSnap.exists() ? (settingsSnap.data() as FirestoreCompanySettings) : null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `companies/${companyId}`);
  }
}

export async function updateCompanyProfile(
  companyId: string,
  values: CompanyFormValues,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'companies', companyId), {
      name: values.name.slice(0, 120),
      address: values.address.slice(0, 240),
      workingDays: values.workingDays.slice(0, 7),
      officeStartTime: values.officeStartTime,
      officeEndTime: values.officeEndTime,
      overtimeMultiplier: Number(values.overtimeMultiplier),
      payrollCurrency: values.payrollCurrency,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'COMPANY_PROFILE_UPDATED',
      targetCollection: 'companies',
      targetId: companyId,
      summary: `Updated company profile for ${values.name} (${values.officeStartTime}–${values.officeEndTime}, ${values.payrollCurrency}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanySettings(
  companyId: string,
  values: CompanySettingsFormValues,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/settings/${DEFAULT_SETTINGS_ID}`;
  const payload: Record<string, unknown> = {
    lateGraceMinutes: Number(values.lateGraceMinutes),
    annualCasualLeaveDays: Number(values.annualCasualLeaveDays),
    annualSickLeaveDays: Number(values.annualSickLeaveDays),
    annualEarnedLeaveDays: Number(values.annualEarnedLeaveDays),
    pfEnabled: false,
    esiEnabled: false,
    tdsEnabled: false,
    professionalTaxEnabled: false,
    notifyBirthdayDaysBefore: Number(values.notifyBirthdayDaysBefore),
    notifyDocumentExpiryDaysBefore: Number(values.notifyDocumentExpiryDaysBefore),
    officeGeofenceRadiusMeters: Math.min(
      5000,
      Math.max(50, Math.round(Number(values.officeGeofenceRadiusMeters || 200)))
    ),
    enforceOfficeGeofence: Boolean(values.enforceOfficeGeofence),
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };

  if (typeof values.officeLatitude === 'number' && !Number.isNaN(values.officeLatitude)) {
    payload.officeLatitude = Number(values.officeLatitude.toFixed(6));
  }
  if (typeof values.officeLongitude === 'number' && !Number.isNaN(values.officeLongitude)) {
    payload.officeLongitude = Number(values.officeLongitude.toFixed(6));
  }

  try {
    await updateDoc(doc(db, 'companies', companyId, 'settings', DEFAULT_SETTINGS_ID), payload);
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'HR_POLICIES_UPDATED',
      targetCollection: 'settings',
      targetId: DEFAULT_SETTINGS_ID,
      summary: `Updated attendance grace (${values.lateGraceMinutes}m), geofence (${payload.officeGeofenceRadiusMeters}m), leave quotas, and alert policies.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateOfficeGeofenceLocation(
  companyId: string,
  params: {
    latitude: number;
    longitude: number;
    radiusMeters?: number;
    enforceOfficeGeofence?: boolean;
  },
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/settings/${DEFAULT_SETTINGS_ID}`;
  const radius = Math.min(5000, Math.max(50, Math.round(params.radiusMeters ?? 200)));
  const lat = Number(params.latitude.toFixed(6));
  const lng = Number(params.longitude.toFixed(6));
  try {
    await updateDoc(doc(db, 'companies', companyId, 'settings', DEFAULT_SETTINGS_ID), {
      officeLatitude: lat,
      officeLongitude: lng,
      officeGeofenceRadiusMeters: radius,
      enforceOfficeGeofence: params.enforceOfficeGeofence ?? true,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'OFFICE_GEOFENCE_UPDATED',
      targetCollection: 'settings',
      targetId: DEFAULT_SETTINGS_ID,
      summary: `Configured office geofence center (${lat}, ${lng}) with ${radius}m camera radius.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeRoles(
  onData: (roles: FirestoreRoleDefinition[]) => void,
  onError: (err: Error) => void
) {
  const roleMap = new Map<UserRole, FirestoreRoleDefinition>();
  const unsubscribers = Object.values(UserRole).map((roleId) => {
    const path = `roles/${roleId}`;
    return onSnapshot(
      doc(db, 'roles', roleId),
      (snap) => {
        if (snap.exists()) {
          roleMap.set(roleId, snap.data() as FirestoreRoleDefinition);
          onData(
            Object.values(UserRole)
              .map((id) => roleMap.get(id))
              .filter((r): r is FirestoreRoleDefinition => Boolean(r))
          );
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      }
    );
  });

  return () => {
    unsubscribers.forEach((unsub) => unsub());
  };
}

export async function updateRolePermissions(
  roleDef: FirestoreRoleDefinition,
  permissions: string[],
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `roles/${roleDef.id}`;
  try {
    await updateDoc(doc(db, 'roles', roleDef.id), {
      label: roleDef.label,
      description: roleDef.description,
      permissions: permissions.slice(0, 25),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId: actor.companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'ROLE_PERMISSIONS_UPDATED',
      targetCollection: 'roles',
      targetId: roleDef.id,
      summary: `Updated ${roleDef.label} permissions (${permissions.length} capabilities active).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchCompanyUsers(actor: FirestoreUserProfile): Promise<FirestoreUserProfile[]> {
  const path = 'users';
  try {
    const q =
      actor.role === UserRole.SUPER_ADMIN
        ? query(collection(db, 'users'), where('companyOwnerUid', '==', actor.uid), limit(50))
        : query(collection(db, 'users'), where('uid', '==', actor.uid), limit(1));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FirestoreUserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminUpdateUserRole(
  targetUser: FirestoreUserProfile,
  updates: { role: UserRole; department: string; jobTitle: string; status: 'active' | 'inactive' },
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `users/${targetUser.uid}`;
  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      role: updates.role,
      department: updates.department.slice(0, 80),
      jobTitle: updates.jobTitle.slice(0, 80),
      companyOwnerUid: actor.uid,
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId: actor.companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'USER_ROLE_UPDATED',
      targetCollection: 'users',
      targetId: targetUser.uid,
      summary: `Assigned ${updates.role} role and ${updates.status} status to ${targetUser.displayName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeAuditLogs(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (logs: FirestoreAuditLog[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/audit_logs`;
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(
          collection(db, 'companies', companyId, 'audit_logs'),
          where('companyOwnerUid', '==', actor.uid),
          limit(50)
        )
      : query(
          collection(db, 'companies', companyId, 'audit_logs'),
          where('actorUid', '==', actor.uid),
          limit(50)
        );

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FirestoreAuditLog, 'id'>),
        }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function writeAuditLog(payload: {
  companyId: string;
  companyOwnerUid: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  const logRef = doc(collection(db, 'companies', payload.companyId, 'audit_logs'));
  const path = `companies/${payload.companyId}/audit_logs/${logRef.id}`;
  try {
    await setDoc(logRef, {
      companyId: payload.companyId,
      companyOwnerUid: payload.companyOwnerUid,
      actorUid: payload.actorUid,
      actorName: payload.actorName.slice(0, 120),
      actorRole: payload.actorRole,
      action: payload.action.slice(0, 80),
      targetCollection: payload.targetCollection.slice(0, 80),
      targetId: payload.targetId.slice(0, 128),
      summary: payload.summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function commitDeleteBatch(refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

export async function purgeKnownDemoRecords(
  companyId: string,
  actor: FirestoreUserProfile
): Promise<number> {
  if (actor.role !== UserRole.SUPER_ADMIN) {
    return 0;
  }

  const flagKey = `peoplenest_demo_purged_v1_${companyId}`;
  if (typeof window !== 'undefined' && window.localStorage.getItem(flagKey) === 'done') {
    return 0;
  }

  const starterDeptIds = ['dept-engineering', 'dept-people-ops', 'dept-product-design'];
  const starterDesgIds = ['desg-eng-mgr', 'desg-sr-swe', 'desg-hr-partner', 'desg-product-des'];
  const starterEmpIds = ['emp-pn-1001', 'emp-pn-1002', 'emp-pn-1003', 'emp-pn-1004'];
  const starterShiftIds = ['shift-general-day', 'shift-early-apac', 'shift-rotational-ops'];
  const starterShiftAssignmentIds = ['shftasgn-starter-dept'];
  const starterLeaveTypeIds = ['lt-casual', 'lt-sick', 'lt-earned', 'lt-paid-special', 'lt-unpaid'];
  const starterSalaryIds = ['sal-standard-india', 'sal-executive-grade'];

  const holidayYears = [2024, 2025, 2026, 2027];
  const holidaySuffixes = [
    'newyear',
    'republic',
    'holi',
    'independence',
    'gandhi',
    'diwali',
    'christmas',
  ];
  const starterHolidayIds = holidayYears.flatMap((year) =>
    holidaySuffixes.map((suffix) => `hol-${year}-${suffix}`)
  );

  const candidateGroups: Array<{ col: string; ids: string[] }> = [
    { col: 'departments', ids: starterDeptIds },
    { col: 'designations', ids: starterDesgIds },
    { col: 'shifts', ids: starterShiftIds },
    { col: 'shift_assignments', ids: starterShiftAssignmentIds },
    { col: 'leave_types', ids: starterLeaveTypeIds },
    { col: 'holidays', ids: starterHolidayIds },
    { col: 'salary_structures', ids: starterSalaryIds },
  ];

  const deleteRefs: DocumentReference[] = [];
  let deletedPrimaryCount = 0;

  const empSnaps = await Promise.all(
    starterEmpIds.map((id) => getDoc(doc(db, 'companies', companyId, 'employees', id)))
  );
  empSnaps.forEach((snap) => {
    if (snap.exists()) {
      deleteRefs.push(doc(db, 'companies', companyId, 'employees', snap.id, 'restricted', 'personal'));
      deleteRefs.push(doc(db, 'companies', companyId, 'employees', snap.id, 'restricted', 'payroll'));
      deleteRefs.push(snap.ref);
      deletedPrimaryCount += 1;
    }
  });

  const groupChecks = candidateGroups.flatMap((group) =>
    group.ids.map((id) => getDoc(doc(db, 'companies', companyId, group.col, id)))
  );
  const groupSnaps = await Promise.all(groupChecks);
  groupSnaps.forEach((snap) => {
    if (snap.exists()) {
      deleteRefs.push(snap.ref);
      deletedPrimaryCount += 1;
    }
  });

  const docsSnap = await getDocs(
    query(
      collection(db, 'companies', companyId, 'employee_documents'),
      where('companyOwnerUid', '==', actor.uid)
    )
  );
  docsSnap.docs.forEach((d) => {
    if (d.id.startsWith('doc-offer-') || d.id.startsWith('doc-compliance-')) {
      deleteRefs.push(d.ref);
      deletedPrimaryCount += 1;
    }
  });

  if (deleteRefs.length > 0) {
    await commitDeleteBatch(deleteRefs);
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DEMO_DATA_PURGED',
      targetCollection: 'companies',
      targetId: companyId,
      summary: `Removed ${deletedPrimaryCount} starter demo record(s) from the workspace.`,
    });
  }

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(flagKey, 'done');
  }

  return deletedPrimaryCount;
}

export async function clearAllCompanyOperationalData(
  companyId: string,
  actor: FirestoreUserProfile
): Promise<number> {
  if (actor.role !== UserRole.SUPER_ADMIN) {
    throw new Error('Only Super Admin can clear workspace operational data.');
  }

  const companyFilteredCollections = ['leave_types', 'holidays'];
  const ownerFilteredCollections = [
    'departments',
    'designations',
    'shifts',
    'shift_assignments',
    'attendance_records',
    'attendance_corrections',
    'timesheets',
    'leave_requests',
    'notifications',
    'salary_structures',
    'payroll_runs',
    'payslips',
    'performance_goals',
    'performance_reviews',
    'expense_claims',
    'employee_documents',
  ];

  const deleteRefs: DocumentReference[] = [];
  let deletedPrimaryCount = 0;

  try {
    const empSnap = await getDocs(
      query(
        collection(db, 'companies', companyId, 'employees'),
        where('companyOwnerUid', '==', actor.uid)
      )
    );
    empSnap.docs.forEach((empDoc) => {
      deleteRefs.push(
        doc(db, 'companies', companyId, 'employees', empDoc.id, 'restricted', 'personal'),
        doc(db, 'companies', companyId, 'employees', empDoc.id, 'restricted', 'payroll'),
        empDoc.ref
      );
      deletedPrimaryCount += 1;
    });

    const [companySnaps, ownerSnaps] = await Promise.all([
      Promise.all(
        companyFilteredCollections.map((col) =>
          getDocs(query(collection(db, 'companies', companyId, col), where('companyId', '==', companyId)))
        )
      ),
      Promise.all(
        ownerFilteredCollections.map((col) =>
          getDocs(
            query(collection(db, 'companies', companyId, col), where('companyOwnerUid', '==', actor.uid))
          )
        )
      ),
    ]);

    [...companySnaps, ...ownerSnaps].forEach((snap) => {
      snap.docs.forEach((d) => {
        deleteRefs.push(d.ref);
        deletedPrimaryCount += 1;
      });
    });

    if (deleteRefs.length > 0) {
      await commitDeleteBatch(deleteRefs);
    }

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'WORKSPACE_DATA_RESET',
      targetCollection: 'companies',
      targetId: companyId,
      summary: `Cleared ${deletedPrimaryCount} operational record(s) from the workspace.`,
    });

    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`peoplenest_demo_purged_v1_${companyId}`, 'done');
    }

    return deletedPrimaryCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `companies/${companyId}`);
  }
}
