import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DepartmentFormValues,
  DesignationFormValues,
  EmployeeFormValues,
} from '../lib/validation';
import { UserRole } from '../types/hrms';
import { FirestoreUserProfile, writeAuditLog } from './hrmsFirestore';

export interface FirestoreDepartment {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  name: string;
  code: string;
  description?: string;
  managerEmployeeId?: string;
  managerUid?: string;
  managerName?: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreDesignation {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  title: string;
  code: string;
  gradeLevel: string;
  departmentId: string;
  departmentName: string;
  reportsToDesignationId?: string;
  reportsToTitle?: string;
  description?: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreEmployee {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeCode: string;
  fullName: string;
  photoUrl?: string;
  gender: 'Female' | 'Male' | 'Non-Binary' | 'Prefer not to say';
  joiningDate: string;
  birthMonthDay?: string;
  departmentId: string;
  departmentName: string;
  designationId: string;
  designationTitle: string;
  managerId?: string;
  managerUid?: string;
  managerName?: string;
  linkedUid?: string;
  employmentType: 'Full-Time' | 'Part-Time' | 'Contract' | 'Intern';
  employmentStatus: 'active' | 'inactive';
  workLocation: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreEmployeePersonalPII {
  employeeId: string;
  companyId: string;
  email: string;
  phone?: string;
  dateOfBirth?: string;
  address?: string;
  emergencyContact?: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface FirestoreEmployeePayrollBank {
  employeeId: string;
  companyId: string;
  basicSalary: number;
  hra: number;
  otherAllowances: number;
  ctcAnnual: number;
  bankName?: string;
  accountNumber?: string;
  ifscCode?: string;
  panNumber?: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

function makeSlugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${clean || 'item'}-${suffix}`;
}

function buildHrAdminList(actor: FirestoreUserProfile): string[] {
  const ids = new Set<string>([actor.companyOwnerUid]);
  if (actor.role === UserRole.HR_ADMIN || actor.role === UserRole.SUPER_ADMIN) {
    ids.add(actor.uid);
  }
  return Array.from(ids).slice(0, 10);
}

// ---------- Subscriptions ----------

export function subscribeDepartments(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreDepartment[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/departments`;
  const col = collection(db, 'companies', companyId, 'departments');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : query(col, where('managerUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreDepartment)
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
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

export function subscribeDesignations(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreDesignation[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/designations`;
  const col = collection(db, 'companies', companyId, 'designations');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : query(col, where('hrAdminUids', 'array-contains', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreDesignation)
        .sort((a, b) => a.gradeLevel.localeCompare(b.gradeLevel) || a.title.localeCompare(b.title));
      onData(items);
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

export function subscribeEmployees(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreEmployee[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/employees`;
  const col = collection(db, 'companies', companyId, 'employees');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : actor.role === UserRole.MANAGER
      ? query(col, where('managerUid', '==', actor.uid))
      : query(col, where('linkedUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreEmployee)
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
      onData(items);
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

// ---------- Department CRUD ----------

export async function createDepartment(
  companyId: string,
  values: DepartmentFormValues,
  managerEmp: FirestoreEmployee | undefined,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('dept', values.code || values.name);
  const path = `companies/${companyId}/departments/${id}`;
  const payload: Record<string, unknown> = {
    id,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids: buildHrAdminList(actor),
    name: values.name.slice(0, 80),
    code: values.code.toUpperCase().slice(0, 16),
    description: values.description.slice(0, 240),
    status: values.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (managerEmp) {
    payload.managerEmployeeId = managerEmp.id;
    payload.managerName = managerEmp.fullName;
    if (managerEmp.linkedUid) payload.managerUid = managerEmp.linkedUid;
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'departments', id), payload);
    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DEPARTMENT_CREATED',
      targetCollection: 'departments',
      targetId: id,
      summary: `Created department ${values.name} (${values.code}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDepartment(
  companyId: string,
  dept: FirestoreDepartment,
  values: DepartmentFormValues,
  managerEmp: FirestoreEmployee | undefined,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/departments/${dept.id}`;
  const updates: Record<string, unknown> = {
    name: values.name.slice(0, 80),
    code: values.code.toUpperCase().slice(0, 16),
    description: values.description.slice(0, 240),
    managerEmployeeId: managerEmp ? managerEmp.id : '',
    managerName: managerEmp ? managerEmp.fullName : '',
    managerUid: managerEmp?.linkedUid ?? '',
    hrAdminUids: buildHrAdminList(actor),
    status: values.status,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'companies', companyId, 'departments', dept.id), updates);
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DEPARTMENT_UPDATED',
      targetCollection: 'departments',
      targetId: dept.id,
      summary: `Updated department ${values.name} (${values.status}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDepartment(
  companyId: string,
  dept: FirestoreDepartment,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/departments/${dept.id}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'departments', dept.id));
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DEPARTMENT_DELETED',
      targetCollection: 'departments',
      targetId: dept.id,
      summary: `Deleted department ${dept.name} (${dept.code}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Designation CRUD ----------

export async function createDesignation(
  companyId: string,
  values: DesignationFormValues,
  department: FirestoreDepartment,
  reportsTo: FirestoreDesignation | undefined,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('desg', values.code || values.title);
  const path = `companies/${companyId}/designations/${id}`;
  const payload: Record<string, unknown> = {
    id,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids: buildHrAdminList(actor),
    title: values.title.slice(0, 80),
    code: values.code.toUpperCase().slice(0, 20),
    gradeLevel: values.gradeLevel.slice(0, 24),
    departmentId: department.id,
    departmentName: department.name,
    reportsToDesignationId: reportsTo ? reportsTo.id : '',
    reportsToTitle: reportsTo ? reportsTo.title : '',
    description: values.description.slice(0, 240),
    status: values.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'designations', id), payload);
    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DESIGNATION_CREATED',
      targetCollection: 'designations',
      targetId: id,
      summary: `Created designation ${values.title} (${values.gradeLevel}) in ${department.name}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDesignation(
  companyId: string,
  designation: FirestoreDesignation,
  values: DesignationFormValues,
  department: FirestoreDepartment,
  reportsTo: FirestoreDesignation | undefined,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/designations/${designation.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'designations', designation.id), {
      title: values.title.slice(0, 80),
      code: values.code.toUpperCase().slice(0, 20),
      gradeLevel: values.gradeLevel.slice(0, 24),
      departmentId: department.id,
      departmentName: department.name,
      reportsToDesignationId: reportsTo ? reportsTo.id : '',
      reportsToTitle: reportsTo ? reportsTo.title : '',
      description: values.description.slice(0, 240),
      hrAdminUids: buildHrAdminList(actor),
      status: values.status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DESIGNATION_UPDATED',
      targetCollection: 'designations',
      targetId: designation.id,
      summary: `Updated designation ${values.title} (${values.gradeLevel}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteDesignation(
  companyId: string,
  designation: FirestoreDesignation,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/designations/${designation.id}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'designations', designation.id));
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DESIGNATION_DELETED',
      targetCollection: 'designations',
      targetId: designation.id,
      summary: `Deleted designation ${designation.title} (${designation.code}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Employee CRUD & Restricted Subcollections ----------

export async function createEmployee(
  companyId: string,
  values: EmployeeFormValues,
  department: FirestoreDepartment,
  designation: FirestoreDesignation,
  managerEmp: FirestoreEmployee | undefined,
  actor: FirestoreUserProfile
): Promise<string> {
  const id = makeSlugId('emp', values.employeeCode || values.fullName);
  const path = `companies/${companyId}/employees/${id}`;
  const birthMonthDay =
    values.dateOfBirth && values.dateOfBirth.length === 10
      ? values.dateOfBirth.slice(5, 10)
      : '';
  const ctcAnnual = values.basicSalary * 12;

  const dirPayload: Record<string, unknown> = {
    id,
    companyId,
    companyOwnerUid: actor.companyOwnerUid,
    hrAdminUids: buildHrAdminList(actor),
    employeeCode: values.employeeCode.toUpperCase().slice(0, 32),
    fullName: values.fullName.slice(0, 120),
    photoUrl: values.photoUrl.slice(0, 512),
    gender: values.gender,
    joiningDate: values.joiningDate,
    birthMonthDay,
    departmentId: department.id,
    departmentName: department.name,
    designationId: designation.id,
    designationTitle: designation.title,
    managerId: managerEmp ? managerEmp.id : '',
    managerUid: managerEmp?.linkedUid ?? '',
    managerName: managerEmp ? managerEmp.fullName : '',
    employmentType: values.employmentType,
    employmentStatus: values.employmentStatus,
    workLocation: values.workLocation.slice(0, 80),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const personalPayload = {
    employeeId: id,
    companyId,
    email: values.email.slice(0, 160),
    phone: values.phone.slice(0, 32),
    dateOfBirth: values.dateOfBirth.slice(0, 10),
    address: values.address.slice(0, 240),
    emergencyContact: values.emergencyContact.slice(0, 120),
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };

  const payrollPayload = {
    employeeId: id,
    companyId,
    basicSalary: Number(values.basicSalary),
    hra: 0,
    otherAllowances: 0,
    ctcAnnual: Number(ctcAnnual),
    bankName: values.bankName.slice(0, 100),
    accountNumber: values.accountNumber.slice(0, 36),
    ifscCode: values.ifscCode.toUpperCase().slice(0, 20),
    panNumber: values.panNumber.toUpperCase().slice(0, 20),
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'employees', id), dirPayload);
    batch.set(doc(db, 'companies', companyId, 'employees', id, 'restricted', 'personal'), personalPayload);
    batch.set(doc(db, 'companies', companyId, 'employees', id, 'restricted', 'payroll'), payrollPayload);
    await batch.commit();

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'EMPLOYEE_CREATED',
      targetCollection: 'employees',
      targetId: id,
      summary: `Added employee ${values.fullName} (${values.employeeCode}) to ${department.name}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateEmployee(
  companyId: string,
  employee: FirestoreEmployee,
  values: EmployeeFormValues,
  department: FirestoreDepartment,
  designation: FirestoreDesignation,
  managerEmp: FirestoreEmployee | undefined,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/employees/${employee.id}`;
  const birthMonthDay =
    values.dateOfBirth && values.dateOfBirth.length === 10
      ? values.dateOfBirth.slice(5, 10)
      : employee.birthMonthDay ?? '';
  const ctcAnnual = values.basicSalary * 12;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'employees', employee.id), {
      employeeCode: values.employeeCode.toUpperCase().slice(0, 32),
      fullName: values.fullName.slice(0, 120),
      photoUrl: values.photoUrl.slice(0, 512),
      gender: values.gender,
      joiningDate: values.joiningDate,
      birthMonthDay,
      departmentId: department.id,
      departmentName: department.name,
      designationId: designation.id,
      designationTitle: designation.title,
      managerId: managerEmp ? managerEmp.id : '',
      managerUid: managerEmp?.linkedUid ?? '',
      managerName: managerEmp ? managerEmp.fullName : '',
      employmentType: values.employmentType,
      employmentStatus: values.employmentStatus,
      workLocation: values.workLocation.slice(0, 80),
      hrAdminUids: buildHrAdminList(actor),
      updatedAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'companies', companyId, 'employees', employee.id, 'restricted', 'personal'),
      {
        employeeId: employee.id,
        companyId,
        email: values.email.slice(0, 160),
        phone: values.phone.slice(0, 32),
        dateOfBirth: values.dateOfBirth.slice(0, 10),
        address: values.address.slice(0, 240),
        emergencyContact: values.emergencyContact.slice(0, 120),
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      }
    );

    batch.set(
      doc(db, 'companies', companyId, 'employees', employee.id, 'restricted', 'payroll'),
      {
        employeeId: employee.id,
        companyId,
        basicSalary: Number(values.basicSalary),
        hra: 0,
        otherAllowances: 0,
        ctcAnnual: Number(ctcAnnual),
        bankName: values.bankName.slice(0, 100),
        accountNumber: values.accountNumber.slice(0, 36),
        ifscCode: values.ifscCode.toUpperCase().slice(0, 20),
        panNumber: values.panNumber.toUpperCase().slice(0, 20),
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      }
    );

    await batch.commit();

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'EMPLOYEE_UPDATED',
      targetCollection: 'employees',
      targetId: employee.id,
      summary: `Updated profile and compensation record for ${values.fullName} (${values.employeeCode}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleEmployeeStatus(
  companyId: string,
  employee: FirestoreEmployee,
  nextStatus: 'active' | 'inactive',
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/employees/${employee.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'employees', employee.id), {
      employmentStatus: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: nextStatus === 'inactive' ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_REACTIVATED',
      targetCollection: 'employees',
      targetId: employee.id,
      summary: `${nextStatus === 'inactive' ? 'Deactivated' : 'Reactivated'} ${employee.fullName} (${employee.employeeCode}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function assignDesignationToEmployee(
  companyId: string,
  employee: FirestoreEmployee,
  designation: FirestoreDesignation,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/employees/${employee.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'employees', employee.id), {
      designationId: designation.id,
      designationTitle: designation.title,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DESIGNATION_ASSIGNED',
      targetCollection: 'employees',
      targetId: employee.id,
      summary: `Assigned ${designation.title} (${designation.gradeLevel}) to ${employee.fullName} (${employee.employeeCode}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function linkEmployeeAccount(params: {
  companyId: string;
  targetUid: string;
  targetDisplayName: string;
  nextEmployee: FirestoreEmployee | null;
  previousEmployee: FirestoreEmployee | null;
  actor: FirestoreUserProfile;
}): Promise<number> {
  const { companyId, targetUid, targetDisplayName, nextEmployee, previousEmployee, actor } = params;
  const path = `companies/${companyId}/employees`;
  const hrAdminUids = buildHrAdminList(actor);
  let syncedPayslipsCount = 0;

  try {
    const batch = writeBatch(db);
    if (previousEmployee && previousEmployee.id !== nextEmployee?.id) {
      batch.update(doc(db, 'companies', companyId, 'employees', previousEmployee.id), {
        linkedUid: '',
        hrAdminUids,
        updatedAt: serverTimestamp(),
      });
    }
    if (nextEmployee) {
      batch.update(doc(db, 'companies', companyId, 'employees', nextEmployee.id), {
        linkedUid: targetUid.slice(0, 128),
        hrAdminUids,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    // Sync employeeUid on already-published payslips so linked employees immediately see past payslips
    try {
      const slipsCol = collection(db, 'companies', companyId, 'payslips');
      const slipsQ =
        actor.role === UserRole.SUPER_ADMIN
          ? query(slipsCol, where('companyOwnerUid', '==', actor.uid))
          : query(slipsCol, where('hrAdminUids', 'array-contains', actor.uid));
      const slipsSnap = await getDocs(slipsQ);

      const updates: { ref: ReturnType<typeof doc>; uid: string }[] = [];
      for (const slipDoc of slipsSnap.docs) {
        const slipData = slipDoc.data() as { employeeId?: string; employeeUid?: string };
        if (
          previousEmployee &&
          previousEmployee.id !== nextEmployee?.id &&
          slipData.employeeId === previousEmployee.id &&
          slipData.employeeUid === targetUid
        ) {
          updates.push({ ref: slipDoc.ref, uid: '' });
        } else if (
          nextEmployee &&
          slipData.employeeId === nextEmployee.id &&
          slipData.employeeUid !== targetUid
        ) {
          updates.push({ ref: slipDoc.ref, uid: targetUid.slice(0, 128) });
        }
      }

      for (let i = 0; i < updates.length; i += 8) {
        const slipBatch = writeBatch(db);
        for (const item of updates.slice(i, i + 8)) {
          slipBatch.update(item.ref, {
            employeeUid: item.uid,
            updatedAt: serverTimestamp(),
          });
        }
        await slipBatch.commit();
      }
      syncedPayslipsCount = updates.filter((u) => Boolean(u.uid)).length;
    } catch {
      // Non-blocking: employee link itself succeeded
    }

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'EMPLOYEE_ACCOUNT_LINKED',
      targetCollection: 'employees',
      targetId: nextEmployee?.id ?? previousEmployee?.id ?? targetUid,
      summary: nextEmployee
        ? `Linked login account ${targetDisplayName} to employee ${nextEmployee.fullName} (${nextEmployee.employeeCode})${
            syncedPayslipsCount > 0 ? ` and synced ${syncedPayslipsCount} payslip(s)` : ''
          }.`
        : `Unlinked login account ${targetDisplayName} from ${previousEmployee?.fullName ?? 'employee record'}.`,
    });

    return syncedPayslipsCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchEmployeeRestrictedDetails(
  companyId: string,
  employeeId: string,
  canReadPayroll: boolean,
  canReadPersonal = true
): Promise<{
  personal: FirestoreEmployeePersonalPII | null;
  payroll: FirestoreEmployeePayrollBank | null;
}> {
  let personal: FirestoreEmployeePersonalPII | null = null;
  let payroll: FirestoreEmployeePayrollBank | null = null;

  if (canReadPersonal) {
    try {
      const personalSnap = await getDoc(
        doc(db, 'companies', companyId, 'employees', employeeId, 'restricted', 'personal')
      );
      if (personalSnap.exists()) {
        personal = personalSnap.data() as FirestoreEmployeePersonalPII;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `companies/${companyId}/employees/${employeeId}/restricted/personal`);
    }
  }

  if (canReadPayroll) {
    try {
      const payrollSnap = await getDoc(
        doc(db, 'companies', companyId, 'employees', employeeId, 'restricted', 'payroll')
      );
      if (payrollSnap.exists()) {
        payroll = payrollSnap.data() as FirestoreEmployeePayrollBank;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `companies/${companyId}/employees/${employeeId}/restricted/payroll`);
    }
  }

  return { personal, payroll };
}


