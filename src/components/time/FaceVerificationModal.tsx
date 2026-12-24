import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  LocateFixed,
  MapPin,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  FirestoreUserProfile,
  updateOfficeGeofenceLocation,
} from '../../services/hrmsFirestore';
import {
  fetchEmployeeFaceProfile,
  FirestoreFaceProfile,
  saveEmployeeFaceProfile,
  VerifiedAttendanceBiometricProof,
} from '../../services/faceVerificationFirestore';
import { verifySelfieClientSide } from '../../utils/clientFaceVerification';
import {
  FirestoreAttendanceRecord,
  getCurrentHHMM,
  submitOutOfZoneClockOutRequest,
  TargetAttendanceEmployee,
} from '../../services/timeAttendanceFirestore';
import { UserRole } from '../../types/hrms';
import {
  evaluateOfficeGeofence,
  formatDistanceMeters,
  GeofenceCheckResult,
  getCurrentGpsPosition,
  parseLatLngInput,
  triggerPhoneVibration,
} from '../../utils/geofence';
import {
  compressSelfieForFirestore,
  compressSelfieToStorageJpeg,
} from '../../utils/selfieCompression';
import { uploadAttendanceSelfie } from '../../services/supabaseSync';
import { Button } from '../ui/Button';

export type FaceVerificationActionType =
  | 'clock_in'
  | 'clock_out'
  | 'break_in'
  | 'break_out'
  | 'enroll';

interface FaceVerificationModalProps {
  open: boolean;
  actionType: FaceVerificationActionType;
  companyId: string;
  target: TargetAttendanceEmployee | null;
  actor: FirestoreUserProfile;
  preloadedProfile?: FirestoreFaceProfile | null;
  activeSession?: FirestoreAttendanceRecord | null;
  onClose: () => void;
  onVerified: (
    proof: VerifiedAttendanceBiometricProof,
    savedProfile?: FirestoreFaceProfile
  ) => Promise<void> | void;
  onOutOfZoneSubmitted?: () => void;
}

type ModalStage =
  | 'loading_profile'
  | 'checking_location'
  | 'location_blocked'
  | 'camera_ready'
  | 'camera_error'
  | 'verifying'
  | 'rejected'
  | 'verified_saving'
  | 'out_of_zone_form'
  | 'out_of_zone_submitting';

function assessCanvasBrightnessAndVariance(canvas: HTMLCanvasElement): {
  ok: boolean;
  message?: string;
} {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ok: true };
  const { width, height } = canvas;
  const sampleW = Math.min(width, 160);
  const sampleH = Math.min(height, 120);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  let sum = 0;
  let sumSq = 0;
  const count = sampleW * sampleH;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += luma;
    sumSq += luma * luma;
  }
  const mean = sum / Math.max(1, count);
  const variance = sumSq / Math.max(1, count) - mean * mean;

  if (mean < 18) {
    return {
      ok: false,
      message: 'Camera frame is too dark. Please turn on lighting or uncover the webcam.',
    };
  }
  if (variance < 35) {
    return {
      ok: false,
      message: 'Camera image appears blank or obstructed. Please position your face clearly.',
    };
  }
  return { ok: true };
}

function getActionTitle(actionType: FaceVerificationActionType): string {
  switch (actionType) {
    case 'enroll':
      return 'Enroll Biometric Face Profile';
    case 'clock_out':
      return 'Mandatory Facial Verification · Clock Out';
    case 'break_in':
      return 'Mandatory Facial Verification · Break In';
    case 'break_out':
      return 'Mandatory Facial Verification · Break Out';
    case 'clock_in':
    default:
      return 'Mandatory Facial Verification · Clock In';
  }
}

function getPrimaryCaptureLabel(
  actionType: FaceVerificationActionType,
  isEnrollmentFlow: boolean
): string {
  if (actionType === 'enroll') return 'Capture & Enroll';
  if (actionType === 'clock_out') {
    return isEnrollmentFlow ? 'Enroll & Clock Out' : 'Verify & Clock Out';
  }
  if (actionType === 'break_in') {
    return isEnrollmentFlow ? 'Enroll & Start Break' : 'Verify & Start Break';
  }
  if (actionType === 'break_out') {
    return isEnrollmentFlow ? 'Enroll & End Break' : 'Verify & End Break';
  }
  return isEnrollmentFlow ? 'Enroll & Clock In' : 'Verify & Clock In';
}

export function FaceVerificationModal({
  open,
  actionType,
  companyId,
  target,
  actor,
  preloadedProfile,
  activeSession,
  onClose,
  onVerified,
  onOutOfZoneSubmitted,
}: FaceVerificationModalProps) {
  const { companySettings, refreshWorkspace } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [stage, setStage] = useState<ModalStage>('loading_profile');
  const [faceProfile, setFaceProfile] = useState<FirestoreFaceProfile | null>(null);
  const [geofenceResult, setGeofenceResult] = useState<GeofenceCheckResult | null>(null);
  const [settingOfficeLocation, setSettingOfficeLocation] = useState(false);
  const [showManualCoordInput, setShowManualCoordInput] = useState(false);
  const [manualCoordValue, setManualCoordValue] = useState('');
  const [cameraError, setCameraError] = useState<string>('');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [confidenceScore, setConfidenceScore] = useState<number | null>(null);

  // Out-of-Zone Clock-Out Request State
  const [claimedClockOut, setClaimedClockOut] = useState<string>(() => getCurrentHHMM());
  const [outOfZoneReason, setOutOfZoneReason] = useState<string>('');
  const [outOfZoneSelfieUrl, setOutOfZoneSelfieUrl] = useState<string>('');
  const [outOfZoneFaceVerified, setOutOfZoneFaceVerified] = useState<boolean>(false);
  const [outOfZoneFaceConfidence, setOutOfZoneFaceConfidence] = useState<number>(0);
  const [outOfZoneCapturedAt, setOutOfZoneCapturedAt] = useState<string>('');
  const [outOfZoneCapturing, setOutOfZoneCapturing] = useState<boolean>(false);
  const [outOfZoneCamError, setOutOfZoneCamError] = useState<string>('');
  const [outOfZoneFormError, setOutOfZoneFormError] = useState<string>('');
  const [outOfZoneFaceNote, setOutOfZoneFaceNote] = useState<string>('');

  const isHrOrSuperAdmin =
    actor.role === UserRole.SUPER_ADMIN || actor.role === UserRole.HR_ADMIN;

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCameraStream = useCallback(async () => {
    stopCameraStream();
    setCameraError('');
    setCapturedPreviewUrl('');
    setConfidenceScore(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Camera capture is unavailable in this browser context. Facial verification is mandatory for attendance.'
      );
      setStage('camera_error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setStage('camera_ready');
      window.requestAnimationFrame(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Please allow camera access in your browser to clock in, take breaks, or clock out.'
          : err instanceof Error && err.name === 'NotFoundError'
          ? 'No webcam was detected on this device. A live selfie is mandatory to verify attendance.'
          : 'Unable to access webcam. Check camera permissions and ensure no other app is locking it.';
      setCameraError(msg);
      setStage('camera_error');
    }
  }, [stopCameraStream]);

  const checkGeofenceThenOpenCamera = useCallback(
    async (settingsOverride?: typeof companySettings) => {
      if (actionType === 'enroll') {
        setGeofenceResult(null);
        await startCameraStream();
        return;
      }

      stopCameraStream();
      setStage('checking_location');
      const result = await evaluateOfficeGeofence(settingsOverride ?? companySettings);
      setGeofenceResult(result);

      if (!result.allowedToOpenCamera) {
        setStage('location_blocked');
        return;
      }

      if (result.status === 'within_zone') {
        triggerPhoneVibration(actionType);
      }

      await startCameraStream();
    },
    [actionType, companySettings, startCameraStream, stopCameraStream]
  );

  useEffect(() => {
    if (!open || !target) {
      stopCameraStream();
      return;
    }

    let cancelled = false;
    setStage('loading_profile');
    setStatusMessage('');
    setCapturedPreviewUrl('');
    setConfidenceScore(null);
    setGeofenceResult(null);
    setClaimedClockOut(getCurrentHHMM());
    setOutOfZoneReason('');
    setOutOfZoneSelfieUrl('');
    setOutOfZoneFaceVerified(false);
    setOutOfZoneFaceConfidence(0);
    setOutOfZoneCapturedAt('');
    setOutOfZoneCamError('');
    setOutOfZoneFormError('');
    setOutOfZoneFaceNote('');

    const init = async () => {
      let activeProfile: FirestoreFaceProfile | null = preloadedProfile ?? null;
      if (activeProfile === undefined || activeProfile === null) {
        try {
          activeProfile = await fetchEmployeeFaceProfile(companyId, target.id);
        } catch {
          activeProfile = null;
        }
      }
      if (cancelled) return;
      setFaceProfile(activeProfile);
      await checkGeofenceThenOpenCamera();
    };

    void init();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [open, target, companyId, preloadedProfile, checkGeofenceThenOpenCamera, stopCameraStream]);

  useEffect(() => {
    const needsLiveVideo =
      stage === 'camera_ready' || (stage === 'out_of_zone_form' && !outOfZoneSelfieUrl);
    if (needsLiveVideo && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      void videoRef.current.play().catch(() => {});
    }
  }, [stage, outOfZoneSelfieUrl]);

  if (!open || !target) return null;

  const hasActiveEnrolledReference = Boolean(
    faceProfile && faceProfile.status === 'active' && faceProfile.referenceImageDataUrl
  );
  const isEnrollmentFlow = actionType === 'enroll' || !hasActiveEnrolledReference;
  const actionTitle = getActionTitle(actionType);
  const configuredRadius = companySettings?.officeGeofenceRadiusMeters ?? 200;

  const handleAdminConfigureOfficeHere = async () => {
    if (!isHrOrSuperAdmin) return;
    setSettingOfficeLocation(true);
    try {
      const gps = await getCurrentGpsPosition();
      await updateOfficeGeofenceLocation(
        companyId,
        {
          latitude: gps.latitude,
          longitude: gps.longitude,
          radiusMeters: configuredRadius,
          enforceOfficeGeofence: true,
        },
        actor
      );
      await refreshWorkspace();
      await checkGeofenceThenOpenCamera({
        ...(companySettings ?? {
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
          updatedBy: actor.uid,
        }),
        officeLatitude: gps.latitude,
        officeLongitude: gps.longitude,
        officeGeofenceRadiusMeters: configuredRadius,
        enforceOfficeGeofence: true,
      });
    } catch (err) {
      setShowManualCoordInput(true);
      setGeofenceResult({
        status: 'location_error',
        allowedToOpenCamera: false,
        radiusMeters: configuredRadius,
        message:
          err instanceof Error
            ? err.message
            : 'Unable to save current GPS location as the office center.',
      });
    } finally {
      setSettingOfficeLocation(false);
    }
  };

  const handleAdminSaveManualCoords = async () => {
    if (!isHrOrSuperAdmin) return;
    const parsed = parseLatLngInput(manualCoordValue);
    if (!parsed) {
      setGeofenceResult({
        status: 'location_error',
        allowedToOpenCamera: false,
        radiusMeters: configuredRadius,
        message: 'Enter valid coordinates like "28.613939, 77.209021" (right-click Google Maps to copy).',
      });
      return;
    }
    setSettingOfficeLocation(true);
    try {
      await updateOfficeGeofenceLocation(
        companyId,
        {
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          radiusMeters: configuredRadius,
          enforceOfficeGeofence: true,
        },
        actor
      );
      await refreshWorkspace();
      setShowManualCoordInput(false);
      await checkGeofenceThenOpenCamera({
        ...(companySettings ?? {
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
          updatedBy: actor.uid,
        }),
        officeLatitude: parsed.latitude,
        officeLongitude: parsed.longitude,
        officeGeofenceRadiusMeters: configuredRadius,
        enforceOfficeGeofence: true,
      });
    } catch (err) {
      setGeofenceResult({
        status: 'location_error',
        allowedToOpenCamera: false,
        radiusMeters: configuredRadius,
        message: err instanceof Error ? err.message : 'Unable to save office coordinates.',
      });
    } finally {
      setSettingOfficeLocation(false);
    }
  };

  const handleCaptureAndVerify = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setStatusMessage('Camera feed is still initializing. Wait a moment and try again.');
      return;
    }

    const storageCapture = compressSelfieToStorageJpeg(video);
    const selfieDataUrl = compressSelfieForFirestore(video) || storageCapture.dataUrl;

    const frameCheckCanvas = document.createElement('canvas');
    frameCheckCanvas.width = 160;
    frameCheckCanvas.height = 120;
    const frameCtx = frameCheckCanvas.getContext('2d');
    if (!frameCtx) return;
    frameCtx.drawImage(video, 0, 0, 160, 120);
    const frameCheck = assessCanvasBrightnessAndVariance(frameCheckCanvas);
    setCapturedPreviewUrl(selfieDataUrl);

    if (!frameCheck.ok) {
      stopCameraStream();
      setStage('rejected');
      setStatusMessage(frameCheck.message || 'Please retake a clear selfie.');
      setConfidenceScore(0);
      return;
    }

    stopCameraStream();
    setStage('verifying');
    setStatusMessage(
      isEnrollmentFlow
        ? 'Checking live face clarity for biometric enrollment...'
        : 'Matching live selfie against enrolled face profile...'
    );

    try {
      const apiResult = await verifySelfieClientSide({
        mode: isEnrollmentFlow ? 'enroll' : 'verify',
        actionType,
        employeeName: target.fullName,
        employeeCode: target.employeeCode,
        selfieDataUrl,
        referenceDataUrl:
          !isEnrollmentFlow && faceProfile ? faceProfile.referenceImageDataUrl : undefined,
      });

      setConfidenceScore(apiResult.confidence);

      if (!apiResult.verified) {
        setStage('rejected');
        setStatusMessage(apiResult.reason);
        return;
      }

      setStage('verified_saving');
      setStatusMessage(
        actionType !== 'enroll'
          ? 'Identity verified. Saving compressed selfie (auto-deletes in 24h)...'
          : apiResult.reason
      );
      triggerPhoneVibration('camera_unlocked');

      let savedProfile: FirestoreFaceProfile | undefined;
      if (isEnrollmentFlow) {
        savedProfile = await saveEmployeeFaceProfile({
          companyId,
          target,
          referenceImageDataUrl: selfieDataUrl,
          enrollmentConfidence: apiResult.confidence,
          existingProfile: faceProfile,
          actor,
        });
      }

      let uploadedSelfie: Awaited<ReturnType<typeof uploadAttendanceSelfie>> = null;
      if (
        actionType === 'clock_in' ||
        actionType === 'clock_out' ||
        actionType === 'break_in' ||
        actionType === 'break_out'
      ) {
        const workDate =
          activeSession?.workDate || new Date().toISOString().slice(0, 10);
        uploadedSelfie = await uploadAttendanceSelfie({
          companyId,
          employeeCode: target.employeeCode,
          workDate,
          actionType,
          selfieDataUrl: storageCapture.dataUrl || selfieDataUrl,
        });
      }

      const proof: VerifiedAttendanceBiometricProof = {
        verificationId: apiResult.verificationId,
        verified: true,
        confidence: apiResult.confidence,
        method: isEnrollmentFlow ? 'first_enrollment' : 'enrolled_match',
        reason: apiResult.reason,
        verifiedAtIso: apiResult.verifiedAtIso,
        selfieDataUrl,
        selfieUrl: uploadedSelfie?.selfieUrl,
        selfieStoragePath: uploadedSelfie?.storagePath,
        selfieUploadedAt: uploadedSelfie?.uploadedAtIso,
        selfieExpiresAt: uploadedSelfie?.expiresAtIso,
        distanceMeters: geofenceResult?.distanceMeters,
        geofenceRadiusMeters: geofenceResult?.radiusMeters,
        geofenceVerified:
          geofenceResult?.status === 'within_zone'
            ? true
            : geofenceResult?.status === 'disabled'
            ? false
            : undefined,
      };

      await onVerified(proof, savedProfile);
    } catch (err) {
      setStage('rejected');
      setConfidenceScore(null);
      setStatusMessage(
        err instanceof Error
          ? err.message
          : 'Facial verification failed. Please retry.'
      );
    }
  };

  const startOutOfZoneCamera = async () => {
    stopCameraStream();
    setOutOfZoneCamError('');
    setOutOfZoneSelfieUrl('');
    setOutOfZoneFaceVerified(false);
    setOutOfZoneFaceConfidence(0);
    setOutOfZoneCapturedAt('');
    setOutOfZoneFaceNote('');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setOutOfZoneCamError(
        'Camera capture is unavailable in this browser. Allow webcam access to attach your live selfie.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      window.requestAnimationFrame(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow browser camera access to capture your out-of-zone selfie.'
          : 'Unable to open webcam. Check camera permissions and retry.';
      setOutOfZoneCamError(msg);
    }
  };

  const handleEnterOutOfZoneRequest = async () => {
    setStage('out_of_zone_form');
    setClaimedClockOut(getCurrentHHMM());
    setOutOfZoneFormError('');
    await startOutOfZoneCamera();
  };

  const handleCaptureOutOfZoneSelfie = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setOutOfZoneFormError('Camera feed is still initializing. Wait a moment and capture again.');
      return;
    }

    setOutOfZoneCapturing(true);
    setOutOfZoneFormError('');
    setOutOfZoneFaceNote('');

    try {
      const targetWidth = 360;
      const aspect = video.videoHeight / Math.max(1, video.videoWidth);
      const targetHeight = Math.max(240, Math.round(targetWidth * aspect));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      const frameCheck = assessCanvasBrightnessAndVariance(canvas);
      if (!frameCheck.ok) {
        setOutOfZoneFormError(frameCheck.message || 'Please capture a clearer, well-lit selfie.');
        return;
      }

      const selfieDataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const capturedIso = new Date().toISOString();
      stopCameraStream();
      setOutOfZoneSelfieUrl(selfieDataUrl);
      setOutOfZoneCapturedAt(capturedIso);

      try {
        const apiResult = await verifySelfieClientSide({
          mode: hasActiveEnrolledReference ? 'verify' : 'enroll',
          actionType: 'clock_out',
          employeeName: target.fullName,
          employeeCode: target.employeeCode,
          selfieDataUrl,
          referenceDataUrl:
            hasActiveEnrolledReference && faceProfile ? faceProfile.referenceImageDataUrl : undefined,
        });
        setOutOfZoneFaceVerified(apiResult.verified);
        setOutOfZoneFaceConfidence(apiResult.confidence);
        setOutOfZoneFaceNote(apiResult.reason);
      } catch {
        setOutOfZoneFaceVerified(false);
        setOutOfZoneFaceConfidence(0);
        setOutOfZoneFaceNote('Selfie captured for HR review.');
      }
    } finally {
      setOutOfZoneCapturing(false);
    }
  };

  const handleSubmitOutOfZoneClockOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) {
      setOutOfZoneFormError('No open attendance session found to close.');
      return;
    }
    if (!outOfZoneSelfieUrl) {
      setOutOfZoneFormError('Please capture your live selfie before submitting.');
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(claimedClockOut)) {
      setOutOfZoneFormError('Enter a valid claimed departure time (HH:MM).');
      return;
    }
    if (outOfZoneReason.trim().length < 4) {
      setOutOfZoneFormError('Please enter a reason (at least 4 characters).');
      return;
    }

    setOutOfZoneFormError('');
    setStage('out_of_zone_submitting');
    try {
      await submitOutOfZoneClockOutRequest({
        companyId,
        record: activeSession,
        claimedClockOut,
        reason: outOfZoneReason,
        selfieDataUrl: outOfZoneSelfieUrl,
        faceVerified: outOfZoneFaceVerified,
        faceConfidence: outOfZoneFaceConfidence,
        capturedAtIso: outOfZoneCapturedAt || new Date().toISOString(),
        gps: {
          latitude: geofenceResult?.userLatitude,
          longitude: geofenceResult?.userLongitude,
          distanceMeters: geofenceResult?.distanceMeters,
          radiusMeters: geofenceResult?.radiusMeters ?? configuredRadius,
        },
        actor,
      });
      stopCameraStream();
      onOutOfZoneSubmitted?.();
      onClose();
    } catch (err) {
      setStage('out_of_zone_form');
      setOutOfZoneFormError(
        err instanceof Error ? err.message : 'Unable to submit out-of-zone clock-out request.'
      );
    }
  };

  const isOutOfZoneStage = stage === 'out_of_zone_form' || stage === 'out_of_zone_submitting';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="face-verify-title"
    >
      <div
        className={`w-full ${
          isOutOfZoneStage ? 'max-w-xl' : 'max-w-lg'
        } max-h-[92vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <ScanFace className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400" />
              <span>{target.fullName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{target.employeeCode}</span>
              <span aria-hidden="true">·</span>
              <span>{isEnrollmentFlow ? 'Face Enrollment' : 'Biometric Match'}</span>
            </div>
            <h3
              id="face-verify-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {isOutOfZoneStage ? 'Request Out-of-Zone Clock-Out' : actionTitle}
            </h3>
          </div>
          <button
            type="button"
            disabled={
              stage === 'verifying' ||
              stage === 'verified_saving' ||
              stage === 'out_of_zone_submitting'
            }
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            aria-label="Close facial verification"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Office 200m Proximity Indicator */}
          {geofenceResult &&
            stage !== 'location_blocked' &&
            !isOutOfZoneStage &&
            actionType !== 'enroll' && (
            <div
              className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs ${
                geofenceResult.status === 'within_zone'
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{geofenceResult.message}</span>
              </div>
              {typeof geofenceResult.distanceMeters === 'number' && (
                <span className="font-mono font-semibold tabular-nums shrink-0">
                  {formatDistanceMeters(geofenceResult.distanceMeters)} / {geofenceResult.radiusMeters}m
                </span>
              )}
            </div>
          )}

          {isEnrollmentFlow && stage !== 'location_blocked' && !isOutOfZoneStage && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200">
              {faceProfile?.status === 'reset'
                ? 'HR reset your facial profile. Capture a clear front-facing selfie to re-enroll and verify your attendance.'
                : actionType === 'enroll'
                ? 'Capture a clear front-facing portrait. This photo becomes the official facial recognition reference for attendance actions.'
                : 'First-time biometric setup: capture a clear live selfie to register your face profile and complete verification.'}
            </div>
          )}

          {isOutOfZoneStage ? (
            <form
              id="out-of-zone-clockout-form"
              onSubmit={(e) => void handleSubmitOutOfZoneClockOut(e)}
              className="space-y-4"
            >
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    Outside {geofenceResult?.radiusMeters ?? configuredRadius}m Office Geo-Fence
                  </span>
                  {typeof geofenceResult?.distanceMeters === 'number' && (
                    <span className="font-mono font-semibold tabular-nums">
                      {formatDistanceMeters(geofenceResult.distanceMeters)} from office
                    </span>
                  )}
                </div>
                <p className="font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
                  GPS:{' '}
                  {typeof geofenceResult?.userLatitude === 'number' &&
                  typeof geofenceResult?.userLongitude === 'number'
                    ? `${geofenceResult.userLatitude.toFixed(6)}, ${geofenceResult.userLongitude.toFixed(6)}`
                    : 'Coordinates unavailable'}
                  {typeof geofenceResult?.accuracyMeters === 'number'
                    ? ` (±${geofenceResult.accuracyMeters}m)`
                    : ''}
                  {activeSession
                    ? ` · Shift ${activeSession.scheduledStartTime}–${activeSession.scheduledEndTime}`
                    : ''}
                </p>
              </div>

              {/* Live Selfie Capture for Out-of-Zone Request */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Live Verification Selfie *
                  </span>
                  {outOfZoneSelfieUrl && (
                    <button
                      type="button"
                      disabled={outOfZoneCapturing || stage === 'out_of_zone_submitting'}
                      onClick={() => void startOutOfZoneCamera()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-navy-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retake Selfie
                    </button>
                  )}
                </div>

                <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950">
                  {outOfZoneCamError ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2.5 px-5 text-center text-slate-200">
                      <AlertTriangle className="h-7 w-7 text-amber-400" />
                      <p className="text-xs text-slate-300">{outOfZoneCamError}</p>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                        onClick={() => void startOutOfZoneCamera()}
                      >
                        Retry Camera
                      </Button>
                    </div>
                  ) : !outOfZoneSelfieUrl ? (
                    <>
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="h-full w-full object-cover scale-x-[-1]"
                      />
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="h-40 w-32 rounded-[999px] border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                      </div>
                      <div className="absolute inset-x-0 bottom-3 flex justify-center">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={outOfZoneCapturing}
                          leftIcon={<Camera className="h-3.5 w-3.5" />}
                          onClick={() => void handleCaptureOutOfZoneSelfie()}
                        >
                          {outOfZoneCapturing ? 'Checking Selfie...' : 'Capture Live Selfie'}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <img
                        src={outOfZoneSelfieUrl}
                        alt="Out-of-zone clock-out selfie"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-3 flex items-center justify-between gap-2 text-xs text-white">
                        <span
                          className={`font-medium ${
                            outOfZoneFaceVerified ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {outOfZoneFaceVerified
                            ? `Face Verified · ${outOfZoneFaceConfidence}% match`
                            : outOfZoneFaceConfidence > 0
                            ? `Selfie Captured · ${outOfZoneFaceConfidence}% (${outOfZoneFaceNote})`
                            : outOfZoneFaceNote || 'Selfie captured for Admin approval'}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="ooz-claimed-clockout"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Claimed Departure Time (24h) *
                  </label>
                  <input
                    id="ooz-claimed-clockout"
                    type="time"
                    required
                    value={claimedClockOut}
                    onChange={(e) => setClaimedClockOut(e.target.value)}
                    disabled={stage === 'out_of_zone_submitting'}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Clock-In / Session Date
                  </label>
                  <div className="h-9 flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {activeSession?.workDate || 'Today'} · In {activeSession?.clockInTime || '—'}
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="ooz-reason"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Reason for Out-of-Zone Clock-Out *
                </label>
                <textarea
                  id="ooz-reason"
                  rows={2}
                  required
                  value={outOfZoneReason}
                  onChange={(e) => setOutOfZoneReason(e.target.value)}
                  disabled={stage === 'out_of_zone_submitting'}
                  placeholder="e.g., Left office at 18:30 after client call and forgot to punch out inside the 200m area..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {outOfZoneFormError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {outOfZoneFormError}
                </p>
              )}
            </form>
          ) : (
            <>
              {/* Viewfinder / Geofence Lock / Captured Frame */}
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950">
            {(stage === 'loading_profile' || stage === 'checking_location') && (
              <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-slate-300">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-600 border-t-white" />
                <p className="text-xs font-medium">
                  {stage === 'checking_location'
                    ? `Checking GPS proximity within ${configuredRadius}m office area before opening camera...`
                    : 'Preparing biometric security check...'}
                </p>
              </div>
            )}

            {stage === 'location_blocked' && (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-slate-200">
                <div className="flex h-11 w-11 items-center justify-center rounded-full border border-amber-400/40 bg-amber-500/15 text-amber-300">
                  <MapPin className="h-5 w-5" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <p className="text-sm font-semibold text-white">
                    {geofenceResult?.status === 'office_not_configured'
                      ? 'Office Location Required to Unlock Camera'
                      : geofenceResult?.status === 'outside_zone'
                      ? `Camera Locked · Outside ${geofenceResult.radiusMeters}m Office Area`
                      : 'Location Check Required Before Camera Opens'}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-300">
                    {geofenceResult?.message}
                  </p>
                  {typeof geofenceResult?.distanceMeters === 'number' && (
                    <p className="pt-1 font-mono text-xs tabular-nums text-amber-300">
                      Current distance: {formatDistanceMeters(geofenceResult.distanceMeters)} · Max allowed:{' '}
                      {geofenceResult.radiusMeters} m
                      {typeof geofenceResult.accuracyMeters === 'number'
                        ? ` (±${geofenceResult.accuracyMeters}m GPS)`
                        : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => void checkGeofenceThenOpenCamera()}
                  >
                    Re-check Location
                  </Button>
                  {actionType === 'clock_out' &&
                    geofenceResult?.status === 'outside_zone' &&
                    activeSession && (
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<Camera className="h-3.5 w-3.5" />}
                        onClick={() => void handleEnterOutOfZoneRequest()}
                      >
                        Request Out-of-Zone Clock-Out
                      </Button>
                    )}
                  {geofenceResult?.status === 'office_not_configured' && isHrOrSuperAdmin && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={settingOfficeLocation}
                      leftIcon={<LocateFixed className="h-3.5 w-3.5" />}
                      onClick={() => void handleAdminConfigureOfficeHere()}
                    >
                      {settingOfficeLocation
                        ? 'Saving Office GPS...'
                        : 'Set My GPS as Office (200m)'}
                    </Button>
                  )}
                  {isHrOrSuperAdmin &&
                    (geofenceResult?.status === 'office_not_configured' ||
                      geofenceResult?.status === 'location_error') && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowManualCoordInput((prev) => !prev)}
                      >
                        {showManualCoordInput ? 'Hide Manual Entry' : 'Enter Lat, Lng'}
                      </Button>
                    )}
                </div>

                {showManualCoordInput && isHrOrSuperAdmin && (
                  <div className="flex w-full max-w-sm items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={manualCoordValue}
                      onChange={(e) => setManualCoordValue(e.target.value)}
                      placeholder="e.g. 28.613939, 77.209021"
                      aria-label="Office latitude and longitude"
                      className="h-8 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 text-xs font-mono text-white placeholder:text-slate-500"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={settingOfficeLocation}
                      onClick={() => void handleAdminSaveManualCoords()}
                    >
                      Save
                    </Button>
                  </div>
                )}
              </div>
            )}

            {stage === 'camera_error' && (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-slate-200">
                <AlertTriangle className="h-8 w-8 text-amber-400" />
                <p className="text-xs leading-relaxed text-slate-300">{cameraError}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void checkGeofenceThenOpenCamera()}
                >
                  Retry Camera
                </Button>
              </div>
            )}

            {stage === 'camera_ready' && (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-cover scale-x-[-1]"
                />
                {/* Alignment guide overlay */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-52 w-40 rounded-[999px] border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(15,23,42,0.38)]" />
                </div>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 py-3 text-center">
                  <p className="text-xs font-medium text-white">
                    Center your face inside the oval frame · Look directly at the camera
                  </p>
                </div>
              </>
            )}

            {(stage === 'verifying' || stage === 'rejected' || stage === 'verified_saving') &&
              capturedPreviewUrl && (
                <>
                  <img
                    src={capturedPreviewUrl}
                    alt="Captured attendance selfie"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent flex flex-col justify-end p-4">
                    {stage === 'verifying' && (
                      <div className="flex items-center gap-2.5 text-white">
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white shrink-0" />
                        <span className="text-xs font-medium">{statusMessage}</span>
                      </div>
                    )}
                    {stage === 'rejected' && (
                      <div className="flex items-start gap-2.5 text-white">
                        <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                        <div className="text-xs">
                          <p className="font-semibold text-red-300">
                            Verification Failed
                            {confidenceScore !== null ? ` · ${confidenceScore}% confidence` : ''}
                          </p>
                          <p className="mt-0.5 text-slate-200">{statusMessage}</p>
                        </div>
                      </div>
                    )}
                    {stage === 'verified_saving' && (
                      <div className="flex items-start gap-2.5 text-white">
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                        <div className="text-xs">
                          <p className="font-semibold text-emerald-300">
                            Identity Verified
                            {confidenceScore !== null ? ` · ${confidenceScore}% confidence` : ''}
                          </p>
                          <p className="mt-0.5 text-slate-200">{statusMessage}</p>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
          </div>

          {/* Reference Comparison Strip (when already enrolled) */}
          {hasActiveEnrolledReference && faceProfile && stage !== 'location_blocked' && (
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5">
              <img
                src={faceProfile.referenceImageDataUrl}
                alt={`Enrolled reference portrait for ${target.fullName}`}
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
              <div className="min-w-0 flex-1 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                  <UserCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Enrolled Face Reference Active</span>
                </div>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400 truncate">
                  Your live selfie is compared against this reference before attendance is recorded.
                </p>
              </div>
            </div>
          )}

              {statusMessage && stage === 'camera_ready' && (
                <p className="text-xs text-amber-700 dark:text-amber-400">{statusMessage}</p>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>
              {isOutOfZoneStage
                ? 'Sent to Admin & HR approval queue'
                : 'Selfie audit proof archived on attendance log'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOutOfZoneStage ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={stage === 'out_of_zone_submitting'}
                  onClick={() => {
                    stopCameraStream();
                    setStage('location_blocked');
                  }}
                >
                  Back
                </Button>
                <Button
                  type="submit"
                  form="out-of-zone-clockout-form"
                  variant="primary"
                  size="sm"
                  disabled={
                    stage === 'out_of_zone_submitting' ||
                    outOfZoneCapturing ||
                    !outOfZoneSelfieUrl ||
                    outOfZoneReason.trim().length < 4
                  }
                >
                  {stage === 'out_of_zone_submitting'
                    ? 'Submitting Request...'
                    : 'Submit Out-of-Zone Request'}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={stage === 'verifying' || stage === 'verified_saving'}
                  onClick={() => {
                    stopCameraStream();
                    onClose();
                  }}
                >
                  Cancel
                </Button>

                {stage === 'rejected' && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => void checkGeofenceThenOpenCamera()}
                  >
                    Retake Selfie
                  </Button>
                )}

                {stage === 'camera_ready' && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Camera className="h-3.5 w-3.5" />}
                    onClick={() => void handleCaptureAndVerify()}
                  >
                    {getPrimaryCaptureLabel(actionType, isEnrollmentFlow)}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
