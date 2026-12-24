import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { UserRole } from '../types/hrms';
import { FirestoreUserProfile, writeAuditLog } from './hrmsFirestore';
import { TargetAttendanceEmployee } from './timeAttendanceFirestore';

export interface FirestoreFaceProfile {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUid?: string;
  referenceImageDataUrl: string;
  enrollmentConfidence: number;
  enrolledByUid: string;
  enrolledByName: string;
  status: 'active' | 'reset';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type SelfieProofType = 'clock_in' | 'clock_out' | 'break_in' | 'break_out';

export interface FirestoreAttendanceSelfieProof {
  id: string;
  companyId: string;
  companyOwnerUid: string;
  hrAdminUids: string[];
  attendanceRecordId: string;
  employeeId: string;
  employeeUid: string;
  proofType: SelfieProofType;
  verified: boolean;
  confidence: number;
  method: string;
  reason: string;
  capturedAt: string;
  distanceMeters?: number;
  geofenceRadiusMeters?: number;
  geofenceVerified?: boolean;
  selfieDataUrl: string;
  createdAt?: Timestamp;
}

export interface VerifiedAttendanceBiometricProof {
  verificationId: string;
  verified: true;
  confidence: number;
  method: 'enrolled_match' | 'first_enrollment';
  reason: string;
  verifiedAtIso: string;
  selfieDataUrl: string;
  selfieUrl?: string;
  selfieStoragePath?: string;
  selfieUploadedAt?: string;
  selfieExpiresAt?: string;
  distanceMeters?: number;
  geofenceRadiusMeters?: number;
  geofenceVerified?: boolean;
}

export interface VerifyFaceApiResponse {
  verified: boolean;
  faceDetected: boolean;
  singlePerson: boolean;
  livenessOk: boolean;
  confidence: number;
  reason: string;
  verificationId: string;
  verifiedAtIso: string;
}

function buildHrAdminList(actor: FirestoreUserProfile): string[] {
  const ids = new Set<string>([actor.companyOwnerUid]);
  if (actor.role === UserRole.HR_ADMIN || actor.role === UserRole.SUPER_ADMIN) {
    ids.add(actor.uid);
  }
  return Array.from(ids).slice(0, 10);
}

export function subscribeFaceProfiles(
  companyId: string,
  actor: FirestoreUserProfile,
  onData: (items: FirestoreFaceProfile[]) => void,
  onError: (err: Error) => void
) {
  const path = `companies/${companyId}/face_profiles`;
  const col = collection(db, 'companies', companyId, 'face_profiles');
  const q =
    actor.role === UserRole.SUPER_ADMIN
      ? query(col, where('companyOwnerUid', '==', actor.uid))
      : actor.role === UserRole.HR_ADMIN
      ? query(col, where('hrAdminUids', 'array-contains', actor.uid))
      : query(col, where('employeeUid', '==', actor.uid));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as FirestoreFaceProfile)
        .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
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

export async function fetchEmployeeFaceProfile(
  companyId: string,
  employeeId: string
): Promise<FirestoreFaceProfile | null> {
  const path = `companies/${companyId}/face_profiles/${employeeId}`;
  try {
    const snap = await getDoc(doc(db, 'companies', companyId, 'face_profiles', employeeId));
    return snap.exists() ? (snap.data() as FirestoreFaceProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchAttendanceSelfieProof(
  companyId: string,
  recordId: string,
  proofId: string
): Promise<FirestoreAttendanceSelfieProof | null> {
  const path = `companies/${companyId}/attendance_records/${recordId}/selfie_proofs/${proofId}`;
  try {
    const snap = await getDoc(
      doc(db, 'companies', companyId, 'attendance_records', recordId, 'selfie_proofs', proofId)
    );
    return snap.exists() ? (snap.data() as FirestoreAttendanceSelfieProof) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function verifySelfieWithServer(params: {
  mode: 'enroll' | 'verify';
  actionType: 'clock_in' | 'clock_out' | 'break_in' | 'break_out' | 'enroll';
  employeeName: string;
  employeeCode: string;
  selfieDataUrl: string;
  referenceDataUrl?: string;
}): Promise<VerifyFaceApiResponse> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to verify facial identity.');
  }
  const idToken = await currentUser.getIdToken();

  const res = await fetch('/api/attendance/verify-face', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });

  const payload = (await res.json().catch(() => ({}))) as Partial<VerifyFaceApiResponse> & {
    error?: string;
  };

  if (!res.ok) {
    throw new Error(payload.error || `Facial verification request failed (${res.status}).`);
  }

  return {
    verified: Boolean(payload.verified),
    faceDetected: Boolean(payload.faceDetected),
    singlePerson: Boolean(payload.singlePerson),
    livenessOk: Boolean(payload.livenessOk),
    confidence: Number(payload.confidence ?? 0),
    reason: String(payload.reason || 'Verification completed.'),
    verificationId: String(payload.verificationId || ''),
    verifiedAtIso: String(payload.verifiedAtIso || new Date().toISOString()),
  };
}

export async function saveEmployeeFaceProfile(params: {
  companyId: string;
  target: TargetAttendanceEmployee;
  referenceImageDataUrl: string;
  enrollmentConfidence: number;
  existingProfile?: FirestoreFaceProfile | null;
  actor: FirestoreUserProfile;
}): Promise<FirestoreFaceProfile> {
  const {
    companyId,
    target,
    referenceImageDataUrl,
    enrollmentConfidence,
    existingProfile,
    actor,
  } = params;

  const path = `companies/${companyId}/face_profiles/${target.id}`;
  const docRef = doc(db, 'companies', companyId, 'face_profiles', target.id);
  const safeConfidence = Math.min(100, Math.max(0, Math.round(enrollmentConfidence)));
  const hrAdminUids = buildHrAdminList(actor);

  const isHrActor =
    actor.role === UserRole.SUPER_ADMIN || actor.role === UserRole.HR_ADMIN;

  try {
    if (existingProfile) {
      const updatePayload: Record<string, unknown> = {
        referenceImageDataUrl,
        enrollmentConfidence: safeConfidence,
        enrolledByUid: actor.uid,
        enrolledByName: actor.displayName.slice(0, 120),
        status: 'active',
        updatedAt: serverTimestamp(),
      };
      if (isHrActor) {
        updatePayload.employeeCode = target.employeeCode.slice(0, 32);
        updatePayload.employeeName = target.fullName.slice(0, 120);
        updatePayload.employeeUid = (target.employeeUid || actor.uid).slice(0, 128);
        updatePayload.hrAdminUids = hrAdminUids;
      }
      await updateDoc(docRef, updatePayload);
    } else {
      await setDoc(docRef, {
        id: target.id,
        companyId,
        companyOwnerUid: actor.companyOwnerUid,
        hrAdminUids,
        employeeId: target.id,
        employeeCode: target.employeeCode.slice(0, 32),
        employeeName: target.fullName.slice(0, 120),
        employeeUid: (target.employeeUid || actor.uid).slice(0, 128),
        referenceImageDataUrl,
        enrollmentConfidence: safeConfidence,
        enrolledByUid: actor.uid,
        enrolledByName: actor.displayName.slice(0, 120),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: existingProfile ? 'FACE_PROFILE_UPDATED' : 'FACE_PROFILE_ENROLLED',
      targetCollection: 'face_profiles',
      targetId: target.id,
      summary: `${existingProfile ? 'Updated' : 'Enrolled'} biometric face profile for ${target.fullName} (${safeConfidence}% clarity).`,
    });

    return {
      id: target.id,
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      hrAdminUids,
      employeeId: target.id,
      employeeCode: target.employeeCode.slice(0, 32),
      employeeName: target.fullName.slice(0, 120),
      employeeUid: (target.employeeUid || actor.uid).slice(0, 128),
      referenceImageDataUrl,
      enrollmentConfidence: safeConfidence,
      enrolledByUid: actor.uid,
      enrolledByName: actor.displayName.slice(0, 120),
      status: 'active',
    };
  } catch (err) {
    handleFirestoreError(err, existingProfile ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function resetEmployeeFaceProfile(params: {
  companyId: string;
  profile: FirestoreFaceProfile;
  actor: FirestoreUserProfile;
}): Promise<void> {
  const { companyId, profile, actor } = params;
  const path = `companies/${companyId}/face_profiles/${profile.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'face_profiles', profile.id), {
      status: 'reset',
      hrAdminUids: buildHrAdminList(actor),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      companyId,
      companyOwnerUid: actor.companyOwnerUid,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: 'FACE_PROFILE_RESET',
      targetCollection: 'face_profiles',
      targetId: profile.id,
      summary: `Reset biometric face profile for ${profile.employeeName} (re-enrollment required on next clock action).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
