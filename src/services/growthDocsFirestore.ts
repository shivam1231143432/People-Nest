import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
import {
  EmployeeDocumentFormValues,
  ExpenseClaimFormValues,
  PerformanceGoalFormValues,
  PerformanceReviewFormValues,
} from '../lib/validation';
import { ModuleId, UserRole } from '../types/hrms';
import type { HrLetterDraftPayload, HrLetterType } from '../utils/hrLetterPdf';
import { FirestoreUserProfile, writeAuditLog } from './hrmsFirestore';
import { TargetAttendanceEmployee, getTodayIsoDate } from './timeAttendanceFirestore';

export type GoalCategory = 'OKR' | 'KPI' | 'Development';
export type GoalStatus = 'not_started' | 'on_track' | 'at_risk' | 'completed';

export interface FirestorePerformanceGoal {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentId: string;
  departmentName: string;
  cycleLabel: string;
  title: string;
  category: GoalCategory;
  metricTarget: string;
  weightPct: number;
  progressPct: number;
  dueDate: string;
  status: GoalStatus;
  notes?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ReviewStatus = 'self_pending' | 'manager_review' | 'completed';

export interface FirestorePerformanceReview {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentId: string;
  departmentName: string;
  cycleLabel: string;
  selfSummary?: string;
  selfRating: number;
  managerFeedback?: string;
  managerRating: number;
  developmentPlan?: string;
  reviewerUid?: string;
  reviewerName?: string;
  status: ReviewStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ExpenseCategory =
  | 'Travel'
  | 'Meals'
  | 'Software'
  | 'Equipment'
  | 'Accommodation'
  | 'Client'
  | 'Other';

export type ExpenseStatus =
  | 'pending_manager'
  | 'pending_hr'
  | 'approved'
  | 'reimbursed'
  | 'rejected'
  | 'cancelled';

export interface FirestoreExpenseClaim {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  managerUid?: string;
  departmentId: string;
  departmentName: string;
  expenseDate: string;
  category: ExpenseCategory;
  title: string;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  amount: number;
  merchant: string;
  receiptName?: string;
  receiptUrl?: string;
  notes?: string;
  status: ExpenseStatus;
  managerReviewerUid?: string;
  managerReviewerName?: string;
  hrReviewerUid?: string;
  hrReviewerName?: string;
  rejectionReason?: string;
  reimbursedRef?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type DocumentCategory =
  | 'Offer Letter'
  | 'Employment Contract'
  | 'ID Proof'
  | 'Tax & Compliance'
  | 'Certificate'
  | 'Policy Acknowledgment';

export type DocumentStorageType = 'in_app_vault' | 'cloud_link' | 'physical_archive';

export interface DocumentFilePayload {
  fileName: string;
  fileMimeType: string;
  fileSizeKb: number;
  dataUrl: string;
}

export interface FirestoreEmployeeDocumentContent {
  id: string;
  companyId: string;
  documentId: string;
  fileName: string;
  fileMimeType: string;
  fileSizeKb: number;
  dataUrl: string;
  uploadedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreEmployeeDocument {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid: string;
  departmentName: string;
  title: string;
  category: DocumentCategory;
  fileName: string;
  fileMimeType?: string;
  fileSizeKb: number;
  documentUrl?: string;
  storageType?: DocumentStorageType;
  storageProvider?: string;
  storageLocation?: string;
  hasStoredFile?: boolean;
  issueDate: string;
  expiryDate?: string;
  notes?: string;
  status: 'active' | 'archived';
  uploadedByUid: string;
  uploadedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FirestoreHrLetterRecord {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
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
  issuedByUid: string;
  issuedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

function makeSlugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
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

function subscribeRoleScoped<T extends { id: string }>(
  path: string,
  colPath: [string, string, string],
  actor: FirestoreUserProfile,
  includeManagerScope: boolean,
  sortFn: (a: T, b: T) => number,
  onData: (items: T[]) => void,
  onError: (err: Error) => void
) {
  const col = collection(db, ...colPath);

  if (actor.role === UserRole.SUPER_ADMIN) {
    const q = query(col, where('companyOwnerUid', '==', actor.uid));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map((d) => d.data() as T).sort(sortFn);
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

  const buckets = new Map<string, Map<string, T>>();
  const emitMerged = () => {
    const merged = new Map<string, T>();
    buckets.forEach((b) => b.forEach((v, k) => merged.set(k, v)));
    onData(Array.from(merged.values()).sort(sortFn));
  };

  const queries: { key: string; q: ReturnType<typeof query> }[] = [
    { key: 'self', q: query(col, where('employeeUid', '==', actor.uid)) },
  ];

  if (actor.role === UserRole.HR_ADMIN) {
    queries.push({ key: 'hr', q: query(col, where('hrAdminUids', 'array-contains', actor.uid)) });
  } else if (includeManagerScope && actor.role === UserRole.MANAGER) {
    queries.push({ key: 'mgr', q: query(col, where('managerUid', '==', actor.uid)) });
  }

  const unsubs = queries.map(({ key, q }) =>
    onSnapshot(
      q,
      (snap) => {
        const b = new Map<string, T>();
        snap.docs.forEach((d) => b.set(d.id, d.data() as T));
        buckets.set(key, b);
        emitMerged();
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped as Error);
        }
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

// ---------- Subscriptions ----------

export function subscribePerformanceGoals(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestorePerformanceGoal[]) => void,
  onError: (err: Error) => void
) {
  return subscribeRoleScoped<FirestorePerformanceGoal>(
    `companies/${companyId}/performance_goals`,
    ['companies', companyId, 'performance_goals'],
    actor,
    true,
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title),
    onData,
    onError
  );
}

export function subscribePerformanceReviews(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestorePerformanceReview[]) => void,
  onError: (err: Error) => void
) {
  return subscribeRoleScoped<FirestorePerformanceReview>(
    `companies/${companyId}/performance_reviews`,
    ['companies', companyId, 'performance_reviews'],
    actor,
    true,
    (a, b) => b.cycleLabel.localeCompare(a.cycleLabel) || a.employeeName.localeCompare(b.employeeName),
    onData,
    onError
  );
}

export function subscribeExpenseClaims(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreExpenseClaim[]) => void,
  onError: (err: Error) => void
) {
  return subscribeRoleScoped<FirestoreExpenseClaim>(
    `companies/${companyId}/expense_claims`,
    ['companies', companyId, 'expense_claims'],
    actor,
    true,
    (a, b) => b.expenseDate.localeCompare(a.expenseDate) || a.employeeCode.localeCompare(b.employeeCode),
    onData,
    onError
  );
}

export function subscribeEmployeeDocuments(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreEmployeeDocument[]) => void,
  onError: (err: Error) => void
) {
  return subscribeRoleScoped<FirestoreEmployeeDocument>(
    `companies/${companyId}/employee_documents`,
    ['companies', companyId, 'employee_documents'],
    actor,
    false,
    (a, b) => b.issueDate.localeCompare(a.issueDate) || a.title.localeCompare(b.title),
    onData,
    onError
  );
}

export function subscribeHrLetters(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreHrLetterRecord[]) => void,
  onError: (err: Error) => void
) {
  return subscribeRoleScoped<FirestoreHrLetterRecord>(
    `companies/${companyId}/hr_letters`,
    ['companies', companyId, 'hr_letters'],
    actor,
    false,
    (a, b) =>
      b.issueDate.localeCompare(a.issueDate) ||
      (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0) ||
      a.employeeName.localeCompare(b.employeeName),
    onData,
    onError
  );
}

// ---------- Performance Goals & Reviews ----------

export async function createPerformanceGoal(params: {
  companyId: string;
  values: PerformanceGoalFormValues;
  target: TargetAttendanceEmployee;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, values, target, actor } = params;
  const id = makeSlugId('goal', `${target.employeeCode}-${values.title}`);
  const path = `companies/${companyId}/performance_goals/${id}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'performance_goals', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      managerUid: target.managerUid,
      departmentId: target.departmentId,
      departmentName: target.departmentName,
      cycleLabel: values.cycleLabel.slice(0, 40),
      title: values.title.slice(0, 140),
      category: values.category,
      metricTarget: values.metricTarget.slice(0, 160),
      weightPct: Number(values.weightPct),
      progressPct: Number(values.progressPct),
      dueDate: values.dueDate,
      status: values.status,
      notes: values.notes.slice(0, 300),
      createdByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'PERFORMANCE_GOAL_CREATED',
      targetCollection: 'performance_goals',
      targetId: id,
      summary: `Created ${values.category} goal "${values.title}" for ${target.fullName}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updatePerformanceGoal(params: {
  companyId: string;
  goal: FirestorePerformanceGoal;
  values: PerformanceGoalFormValues;
  isManagerOrHR: boolean;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, goal, values, isManagerOrHR, actor } = params;
  const path = `companies/${companyId}/performance_goals/${goal.id}`;

  const payload = isManagerOrHR
    ? {
        cycleLabel: values.cycleLabel.slice(0, 40),
        title: values.title.slice(0, 140),
        category: values.category,
        metricTarget: values.metricTarget.slice(0, 160),
        weightPct: Number(values.weightPct),
        progressPct: Number(values.progressPct),
        dueDate: values.dueDate,
        status: values.status,
        notes: values.notes.slice(0, 300),
        hrAdminUids: buildHrAdminList(actor),
        updatedAt: serverTimestamp(),
      }
    : {
        progressPct: Number(values.progressPct),
        status: values.status,
        notes: values.notes.slice(0, 300),
        updatedAt: serverTimestamp(),
      };

  try {
    await updateDoc(doc(db, 'companies', companyId, 'performance_goals', goal.id), payload);
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'PERFORMANCE_GOAL_UPDATED',
      targetCollection: 'performance_goals',
      targetId: goal.id,
      summary: `Updated progress (${values.progressPct}%) on "${goal.title}".`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createPerformanceReviewCycle(params: {
  companyId: string;
  values: PerformanceReviewFormValues;
  target: TargetAttendanceEmployee;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, values, target, actor } = params;
  const id = makeSlugId('rev', `${target.employeeCode}-${values.cycleLabel}`);
  const path = `companies/${companyId}/performance_reviews/${id}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'performance_reviews', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      managerUid: target.managerUid,
      departmentId: target.departmentId,
      departmentName: target.departmentName,
      cycleLabel: values.cycleLabel.slice(0, 40),
      selfSummary: values.selfSummary.slice(0, 500),
      selfRating: Number(values.selfRating || 0),
      managerFeedback: '',
      managerRating: 0,
      developmentPlan: values.developmentPlan.slice(0, 400),
      reviewerUid: '',
      reviewerName: '',
      status: values.selfSummary.trim().length > 0 ? 'manager_review' : 'self_pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function submitSelfPerformanceReview(params: {
  companyId: string;
  review: FirestorePerformanceReview;
  selfSummary: string;
  selfRating: number;
  developmentPlan: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, review, selfSummary, selfRating, developmentPlan, actor } = params;
  const path = `companies/${companyId}/performance_reviews/${review.id}`;

  try {
    await updateDoc(doc(db, 'companies', companyId, 'performance_reviews', review.id), {
      selfSummary: selfSummary.slice(0, 500),
      selfRating: Math.min(5, Math.max(1, Number(selfRating))),
      developmentPlan: developmentPlan.slice(0, 400),
      status: 'manager_review',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'SELF_REVIEW_SUBMITTED',
      targetCollection: 'performance_reviews',
      targetId: review.id,
      summary: `${review.employeeName} submitted self-appraisal for ${review.cycleLabel}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function submitManagerPerformanceReview(params: {
  companyId: string;
  review: FirestorePerformanceReview;
  managerFeedback: string;
  managerRating: number;
  developmentPlan: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, review, managerFeedback, managerRating, developmentPlan, actor } = params;
  const path = `companies/${companyId}/performance_reviews/${review.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'performance_reviews', review.id), {
      managerFeedback: managerFeedback.slice(0, 500),
      managerRating: Math.min(5, Math.max(1, Number(managerRating))),
      developmentPlan: developmentPlan.slice(0, 400),
      reviewerUid: actor.uid,
      reviewerName: actor.displayName,
      status: 'completed',
      updatedAt: serverTimestamp(),
    });

    if (review.employeeUid) {
      const notifId = makeSlugId('ntf', 'perf');
      batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids: buildHrAdminList(actor),
        recipientUid: review.employeeUid,
        category: 'milestone',
        title: `Performance Review Finalized (${review.cycleLabel})`,
        message: `${actor.displayName} completed your ${review.cycleLabel} appraisal (Rating: ${managerRating.toFixed(
          1
        )}/5).`,
        targetModule: ModuleId.PERFORMANCE,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'MANAGER_REVIEW_COMPLETED',
      targetCollection: 'performance_reviews',
      targetId: review.id,
      summary: `Completed ${review.cycleLabel} review for ${review.employeeName} (${managerRating}/5).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Expense Claims ----------

export async function submitExpenseClaim(params: {
  companyId: string;
  values: ExpenseClaimFormValues;
  target: TargetAttendanceEmployee;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, values, target, actor } = params;
  const id = makeSlugId('exp', `${target.employeeCode}-${values.category}`);
  const path = `companies/${companyId}/expense_claims/${id}`;
  const hrAdminUids = buildHrAdminList(actor);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'expense_claims', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      managerUid: target.managerUid,
      departmentId: target.departmentId,
      departmentName: target.departmentName,
      expenseDate: values.expenseDate,
      category: values.category,
      title: values.title.slice(0, 120),
      currency: values.currency,
      amount: Number(values.amount),
      merchant: values.merchant.slice(0, 100),
      receiptName: values.receiptName.slice(0, 160),
      receiptUrl: values.receiptUrl.slice(0, 512),
      notes: values.notes.slice(0, 300),
      status: 'pending_manager',
      managerReviewerUid: '',
      managerReviewerName: '',
      hrReviewerUid: '',
      hrReviewerName: '',
      rejectionReason: '',
      reimbursedRef: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const recipients = new Set<string>();
    if (target.managerUid) recipients.add(target.managerUid);
    if (actor.companyOwnerUid) recipients.add(actor.companyOwnerUid);
    recipients.forEach((recipientUid) => {
      const notifId = makeSlugId('ntf', 'exp');
      batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
        id: notifId,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        recipientUid,
        category: 'system',
        title: `New Expense Claim: ${target.fullName}`,
        message: `${values.title} (${values.currency} ${values.amount}) at ${values.merchant}.`,
        targetModule: ModuleId.EXPENSES,
        isRead: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'EXPENSE_SUBMITTED',
      targetCollection: 'expense_claims',
      targetId: id,
      summary: `${target.fullName} submitted ${values.currency} ${values.amount} claim (${values.category}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function reviewExpenseAsManager(params: {
  companyId: string;
  claim: FirestoreExpenseClaim;
  decision: 'pending_hr' | 'rejected';
  rejectionReason: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, claim, decision, rejectionReason, actor } = params;
  if (decision === 'rejected' && rejectionReason.trim().length < 4) {
    throw new Error('Provide at least 4 characters explaining why the claim was rejected.');
  }
  const path = `companies/${companyId}/expense_claims/${claim.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'expense_claims', claim.id), {
      status: decision,
      managerReviewerUid: actor.uid,
      managerReviewerName: actor.displayName,
      rejectionReason: decision === 'rejected' ? rejectionReason.trim().slice(0, 240) : '',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: decision === 'pending_hr' ? 'EXPENSE_MGR_APPROVED' : 'EXPENSE_MGR_REJECTED',
      targetCollection: 'expense_claims',
      targetId: claim.id,
      summary: `Manager ${decision === 'pending_hr' ? 'endorsed' : 'rejected'} ${claim.employeeName}'s ${claim.title}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reviewExpenseAsHR(params: {
  companyId: string;
  claim: FirestoreExpenseClaim;
  decision: 'approved' | 'reimbursed' | 'rejected';
  rejectionReason: string;
  reimbursedRef?: string;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, claim, decision, rejectionReason, reimbursedRef = '', actor } = params;
  if (decision === 'rejected' && rejectionReason.trim().length < 4) {
    throw new Error('Provide at least 4 characters explaining why the claim was rejected.');
  }
  const path = `companies/${companyId}/expense_claims/${claim.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'expense_claims', claim.id), {
      status: decision,
      hrReviewerUid: actor.uid,
      hrReviewerName: actor.displayName,
      rejectionReason: decision === 'rejected' ? rejectionReason.trim().slice(0, 240) : '',
      reimbursedRef: decision === 'reimbursed' ? (reimbursedRef.trim() || `UTR-${Date.now().toString().slice(-6)}`).slice(0, 64) : '',
      updatedAt: serverTimestamp(),
    });

    const notifId = makeSlugId('ntf', 'exp-hr');
    batch.set(doc(db, 'companies', companyId, 'notifications', notifId), {
      id: notifId,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      recipientUid: claim.employeeUid,
      category: 'system',
      title: `Expense ${decision.toUpperCase()}: ${claim.title}`,
      message:
        decision === 'rejected'
          ? `Your claim (${claim.currency} ${claim.amount}) was declined: ${rejectionReason.trim()}`
          : `Your reimbursement (${claim.currency} ${claim.amount}) status is now ${decision}.`,
      targetModule: ModuleId.EXPENSES,
      isRead: false,
      createdByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: `EXPENSE_${decision.toUpperCase()}`,
      targetCollection: 'expense_claims',
      targetId: claim.id,
      summary: `HR Finance marked ${claim.employeeName}'s ${claim.title} as ${decision}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelExpenseClaim(
  companyId: string,
  claim: FirestoreExpenseClaim,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/expense_claims/${claim.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'expense_claims', claim.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'EXPENSE_CANCELLED',
      targetCollection: 'expense_claims',
      targetId: claim.id,
      summary: `Cancelled expense claim ${claim.title}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------- Document Vault ----------

export async function fetchEmployeeDocumentContent(
  companyId: string,
  documentId: string
): Promise<FirestoreEmployeeDocumentContent | null> {
  const path = `companies/${companyId}/employee_documents/${documentId}/file_content/data`;
  try {
    const snap = await getDoc(
      doc(db, 'companies', companyId, 'employee_documents', documentId, 'file_content', 'data')
    );
    return snap.exists() ? (snap.data() as FirestoreEmployeeDocumentContent) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createEmployeeDocument(params: {
  companyId: string;
  values: EmployeeDocumentFormValues;
  target: TargetAttendanceEmployee;
  filePayload?: DocumentFilePayload | null;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, values, target, filePayload, actor } = params;
  const id = makeSlugId('doc', `${target.employeeCode}-${values.title}`);
  const path = `companies/${companyId}/employee_documents/${id}`;
  const isVaultUpload = values.storageType === 'in_app_vault' && Boolean(filePayload);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'employee_documents', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids: buildHrAdminList(actor),
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      employeeUid: target.employeeUid,
      departmentName: target.departmentName,
      title: values.title.slice(0, 120),
      category: values.category,
      fileName: values.fileName.slice(0, 160),
      fileMimeType: (values.fileMimeType || 'application/pdf').slice(0, 100),
      fileSizeKb: Number(values.fileSizeKb),
      documentUrl: values.storageType === 'cloud_link' ? values.documentUrl.slice(0, 512) : '',
      storageType: values.storageType,
      storageProvider:
        values.storageType === 'cloud_link'
          ? (values.storageProvider || 'Cloud URL').slice(0, 40)
          : values.storageType === 'in_app_vault'
          ? 'PeopleNest Vault'
          : 'Physical Archive',
      storageLocation:
        values.storageType === 'physical_archive' ? values.storageLocation.slice(0, 200) : '',
      hasStoredFile: isVaultUpload,
      issueDate: values.issueDate,
      expiryDate: values.expiryDate || '',
      notes: values.notes.slice(0, 240),
      status: values.status,
      uploadedByUid: actor.uid,
      uploadedByName: actor.displayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (isVaultUpload && filePayload) {
      batch.set(
        doc(db, 'companies', companyId, 'employee_documents', id, 'file_content', 'data'),
        {
          id: 'data',
          companyId,
          documentId: id,
          fileName: filePayload.fileName.slice(0, 160),
          fileMimeType: (filePayload.fileMimeType || 'application/octet-stream').slice(0, 100),
          fileSizeKb: Math.max(1, Math.min(650, Math.round(filePayload.fileSizeKb))),
          dataUrl: filePayload.dataUrl,
          uploadedByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );
    }

    await batch.commit();
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DOCUMENT_UPLOADED',
      targetCollection: 'employee_documents',
      targetId: id,
      summary: `Stored ${values.category} "${values.title}" (${values.storageType}) for ${target.fullName}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateEmployeeDocument(params: {
  companyId: string;
  document: FirestoreEmployeeDocument;
  values: EmployeeDocumentFormValues;
  filePayload?: DocumentFilePayload | null;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, document, values, filePayload, actor } = params;
  const path = `companies/${companyId}/employee_documents/${document.id}`;
  const keepExistingVaultFile =
    values.storageType === 'in_app_vault' && !filePayload && Boolean(document.hasStoredFile);
  const nextHasStoredFile =
    values.storageType === 'in_app_vault' && (Boolean(filePayload) || keepExistingVaultFile);

  try {
    await updateDoc(doc(db, 'companies', companyId, 'employee_documents', document.id), {
      title: values.title.slice(0, 120),
      category: values.category,
      fileName: values.fileName.slice(0, 160),
      fileMimeType: (values.fileMimeType || 'application/pdf').slice(0, 100),
      fileSizeKb: Number(values.fileSizeKb),
      documentUrl: values.storageType === 'cloud_link' ? values.documentUrl.slice(0, 512) : '',
      storageType: values.storageType,
      storageProvider:
        values.storageType === 'cloud_link'
          ? (values.storageProvider || 'Cloud URL').slice(0, 40)
          : values.storageType === 'in_app_vault'
          ? 'PeopleNest Vault'
          : 'Physical Archive',
      storageLocation:
        values.storageType === 'physical_archive' ? values.storageLocation.slice(0, 200) : '',
      hasStoredFile: nextHasStoredFile,
      issueDate: values.issueDate,
      expiryDate: values.expiryDate || '',
      notes: values.notes.slice(0, 240),
      status: values.status,
      hrAdminUids: buildHrAdminList(actor),
      updatedAt: serverTimestamp(),
    });

    const contentRef = doc(
      db,
      'companies',
      companyId,
      'employee_documents',
      document.id,
      'file_content',
      'data'
    );

    if (values.storageType === 'in_app_vault' && filePayload) {
      const existingContent = await getDoc(contentRef);
      if (existingContent.exists()) {
        await updateDoc(contentRef, {
          fileName: filePayload.fileName.slice(0, 160),
          fileMimeType: (filePayload.fileMimeType || 'application/octet-stream').slice(0, 100),
          fileSizeKb: Math.max(1, Math.min(650, Math.round(filePayload.fileSizeKb))),
          dataUrl: filePayload.dataUrl,
          uploadedByUid: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(contentRef, {
          id: 'data',
          companyId,
          documentId: document.id,
          fileName: filePayload.fileName.slice(0, 160),
          fileMimeType: (filePayload.fileMimeType || 'application/octet-stream').slice(0, 100),
          fileSizeKb: Math.max(1, Math.min(650, Math.round(filePayload.fileSizeKb))),
          dataUrl: filePayload.dataUrl,
          uploadedByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (values.storageType !== 'in_app_vault' && document.hasStoredFile) {
      await deleteDoc(contentRef).catch(() => {});
    }

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DOCUMENT_UPDATED',
      targetCollection: 'employee_documents',
      targetId: document.id,
      summary: `Updated document "${values.title}" (${values.storageType}, ${values.status}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteEmployeeDocument(
  companyId: string,
  document: FirestoreEmployeeDocument,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/employee_documents/${document.id}`;
  try {
    if (document.hasStoredFile) {
      await deleteDoc(
        doc(db, 'companies', companyId, 'employee_documents', document.id, 'file_content', 'data')
      ).catch(() => {});
    }
    await deleteDoc(doc(db, 'companies', companyId, 'employee_documents', document.id));
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'DOCUMENT_DELETED',
      targetCollection: 'employee_documents',
      targetId: document.id,
      summary: `Deleted document "${document.title}" for ${document.employeeName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------- Official HR Letters History ----------

function sanitizeMoney(val: number, max = 100000000): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.min(max, Math.max(0, Math.round(num)));
}

export async function saveHrLetterRecord(params: {
  companyId: string;
  letterId?: string;
  draft: HrLetterDraftPayload;
  actor: FirestoreUserProfile;
}): Promise<string> {
  const { companyId, letterId, draft, actor } = params;
  const hrAdminUids = buildHrAdminList(actor);

  const safeBasic = sanitizeMoney(draft.basicMonthly, 100000000);
  const safeHra = sanitizeMoney(draft.hraMonthly, 100000000);
  const safeAllow = sanitizeMoney(draft.allowancesMonthly, 100000000);
  const safeGross = sanitizeMoney(draft.grossMonthly, 200000000);
  const safeNet = sanitizeMoney(draft.netMonthly, 200000000);
  const safeAnnual = sanitizeMoney(draft.annualCtc, 2400000000);

  if (letterId) {
    const path = `companies/${companyId}/hr_letters/${letterId}`;
    try {
      await updateDoc(doc(db, 'companies', companyId, 'hr_letters', letterId), {
        letterType: draft.letterType,
        referenceNumber: draft.referenceNumber.trim().slice(0, 48) || 'HR/REF/001',
        issueDate: draft.issueDate,
        companyName: draft.companyName.trim().slice(0, 120) || 'PeopleNest',
        companyAddress: draft.companyAddress.trim().slice(0, 240),
        email: draft.email.trim().slice(0, 160),
        joiningDate: draft.joiningDate.trim().slice(0, 16),
        subject: draft.subject.trim().slice(0, 200) || draft.letterType,
        bodyText: draft.bodyText.trim().slice(0, 10000),
        includeSalaryTable: Boolean(draft.includeSalaryTable),
        salaryStructureName: draft.salaryStructureName.trim().slice(0, 80),
        currency: draft.currency,
        basicMonthly: safeBasic,
        hraMonthly: safeHra,
        allowancesMonthly: safeAllow,
        grossMonthly: safeGross,
        netMonthly: safeNet,
        annualCtc: safeAnnual,
        signatoryName: draft.signatoryName.trim().slice(0, 120) || actor.displayName.slice(0, 120),
        signatoryTitle: draft.signatoryTitle.trim().slice(0, 120) || 'Authorized Signatory',
        hrAdminUids,
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: 'HR_LETTER_UPDATED',
        targetCollection: 'hr_letters',
        targetId: letterId,
        summary: `Updated ${draft.letterType} (${draft.referenceNumber}) for ${draft.employeeName}.`,
      });
      return letterId;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  const id = makeSlugId('ltr', `${draft.employeeCode}-${draft.letterType}`);
  const path = `companies/${companyId}/hr_letters/${id}`;
  try {
    await setDoc(doc(db, 'companies', companyId, 'hr_letters', id), {
      id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      employeeId: draft.employeeId,
      employeeCode: draft.employeeCode.trim().slice(0, 32) || 'EMP',
      employeeName: draft.employeeName.trim().slice(0, 120) || 'Employee',
      employeeUid: (draft.employeeUid || '').slice(0, 128),
      departmentName: draft.departmentName.trim().slice(0, 80) || 'General',
      designationTitle: draft.designationTitle.trim().slice(0, 80) || 'Staff',
      email: draft.email.trim().slice(0, 160),
      joiningDate: draft.joiningDate.trim().slice(0, 16),
      letterType: draft.letterType,
      referenceNumber: draft.referenceNumber.trim().slice(0, 48) || 'HR/REF/001',
      issueDate: draft.issueDate,
      companyName: draft.companyName.trim().slice(0, 120) || 'PeopleNest',
      companyAddress: draft.companyAddress.trim().slice(0, 240),
      subject: draft.subject.trim().slice(0, 200) || draft.letterType,
      bodyText: draft.bodyText.trim().slice(0, 10000),
      includeSalaryTable: Boolean(draft.includeSalaryTable),
      salaryStructureName: draft.salaryStructureName.trim().slice(0, 80),
      currency: draft.currency,
      basicMonthly: safeBasic,
      hraMonthly: safeHra,
      allowancesMonthly: safeAllow,
      grossMonthly: safeGross,
      netMonthly: safeNet,
      annualCtc: safeAnnual,
      signatoryName: draft.signatoryName.trim().slice(0, 120) || actor.displayName.slice(0, 120),
      signatoryTitle: draft.signatoryTitle.trim().slice(0, 120) || 'Authorized Signatory',
      issuedByUid: actor.uid,
      issuedByName: actor.displayName.slice(0, 120) || 'HR Admin',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'HR_LETTER_GENERATED',
      targetCollection: 'hr_letters',
      targetId: id,
      summary: `Issued ${draft.letterType} (${draft.referenceNumber}) for ${draft.employeeName} (${draft.employeeCode}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteHrLetterRecord(
  companyId: string,
  letter: FirestoreHrLetterRecord,
  actor: FirestoreUserProfile
): Promise<void> {
  const path = `companies/${companyId}/hr_letters/${letter.id}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'hr_letters', letter.id));
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'HR_LETTER_DELETED',
      targetCollection: 'hr_letters',
      targetId: letter.id,
      summary: `Deleted ${letter.letterType} (${letter.referenceNumber}) for ${letter.employeeName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}



