import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  Camera,
  Check,
  Clock,
  Coffee,
  Download,
  FileEdit,
  LocateFixed,
  MapPin,
  ScanFace,
  Search,
  ShieldCheck,
  Timer,
  Vibrate,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  AttendanceCorrectionFormValues,
  attendanceCorrectionFormSchema,
} from '../../lib/validation';
import {
  fetchAttendanceSelfieProof,
  FirestoreAttendanceSelfieProof,
  FirestoreFaceProfile,
  VerifiedAttendanceBiometricProof,
} from '../../services/faceVerificationFirestore';
import { DEFAULT_COMPANY_ID, updateOfficeGeofenceLocation } from '../../services/hrmsFirestore';
import {
  BREAK_LABEL_OPTIONS,
  clockInEmployee,
  clockOutEmployee,
  endAttendanceBreak,
  FirestoreAttendanceCorrection,
  FirestoreAttendanceRecord,
  FirestoreShiftAssignment,
  formatBreakTimelineSummary,
  formatMinutesAsDuration,
  getCurrentHHMM,
  getEffectiveBreakLogs,
  getIsoWeekKey,
  getTodayIsoDate,
  markAutoClosedRecordReviewed,
  MAX_DAILY_BREAKS,
  resolveEmployeeShiftSchedule,
  resolveSelfEmployeeIdentity,
  reviewAttendanceCorrection,
  startAttendanceBreak,
  submitAttendanceCorrection,
  TargetAttendanceEmployee,
} from '../../services/timeAttendanceFirestore';
import {
  FirestoreSalaryStructure,
  formatCurrencyAmount,
} from '../../services/payrollFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import { UserRole } from '../../types/hrms';
import { exportAttendanceToExcel } from '../../utils/excelTimeAttendance';
import {
  DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS,
  formatDistanceMeters,
  getCurrentGpsPosition,
  isPhoneVibrationSupported,
  isProximityVibrationEnabled,
  parseLatLngInput,
  playProximityChime,
  setProximityVibrationEnabled,
  triggerPhoneVibration,
} from '../../utils/geofence';
import {
  formatSelfieExpiryRemaining,
  isSelfieExpiredByTimestamp,
} from '../../utils/selfieCompression';
import { Button } from '../ui/Button';
import { DataTable, TableColumn } from '../ui/DataTable';
import { StatCard } from '../ui/StatCard';
import { FaceVerificationActionType, FaceVerificationModal } from './FaceVerificationModal';
import { OvertimeApprovalsPanel } from './OvertimeApprovalsPanel';

interface AttendanceViewProps {
  records: FirestoreAttendanceRecord[];
  corrections: FirestoreAttendanceCorrection[];
  assignments: FirestoreShiftAssignment[];
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  faceProfiles?: FirestoreFaceProfile[];
  salaryStructures?: FirestoreSalaryStructure[];
  loading: boolean;
  effectiveRole: UserRole;
}

const STATUS_LABELS: Record<FirestoreAttendanceRecord['status'], string> = {
  clocked_in: 'Clocked In',
  on_break: 'On Break',
  present: 'Present',
  late: 'Late Arrival',
  half_day: 'Half-Day',
  absent: 'Absent',
};

const STATUS_COLORS: Record<FirestoreAttendanceRecord['status'], string> = {
  clocked_in: 'font-medium text-blue-700 dark:text-blue-400',
  on_break: 'font-medium text-amber-700 dark:text-amber-400',
  present: 'font-medium text-emerald-700 dark:text-emerald-400',
  late: 'font-medium text-amber-700 dark:text-amber-400',
  half_day: 'font-medium text-orange-700 dark:text-orange-400',
  absent: 'font-medium text-red-600 dark:text-red-400',
};

function isPendingHrReview(record: FirestoreAttendanceRecord): boolean {
  if (record.hrReviewRequired === true) return true;
  if (record.hrReviewRequired === false) return false;
  return Boolean(record.autoClosed);
}

export function AttendanceView({
  records,
  corrections,
  assignments,
  employees,
  departments,
  faceProfiles = [],
  salaryStructures = [],
  loading,
  effectiveRole,
}: AttendanceViewProps) {
  const { userProfile, company, companySettings, refreshWorkspace } = useAuth();
  const { showToast } = useToast();

  const [nowClock, setNowClock] = useState(getCurrentHHMM());
  const [activeTab, setActiveTab] = useState<'logs' | 'overtime' | 'corrections'>('logs');
  const [periodMode, setPeriodMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [selectedDate, setSelectedDate] = useState(getTodayIsoDate());
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [selectedTargetEmpId, setSelectedTargetEmpId] = useState<string>('self');
  const [actionBusy, setActionBusy] = useState(false);
  const [geofenceSetupBusy, setGeofenceSetupBusy] = useState(false);
  const [showManualOfficeForm, setShowManualOfficeForm] = useState(false);
  const [manualLatLngInput, setManualLatLngInput] = useState('');
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(() =>
    isProximityVibrationEnabled()
  );

  const [selectedBreakLabel, setSelectedBreakLabel] = useState<string>(BREAK_LABEL_OPTIONS[0]);

  // Mandatory Facial Recognition & Selfie Proof Audit Modals
  const [faceModalAction, setFaceModalAction] = useState<FaceVerificationActionType | null>(null);
  const [failedSelfieUrls, setFailedSelfieUrls] = useState<Record<string, true>>({});
  const [proofModalState, setProofModalState] = useState<{
    open: boolean;
    loading: boolean;
    record: FirestoreAttendanceRecord | null;
    clockInProof: FirestoreAttendanceSelfieProof | null;
    breakProofsById: Record<string, FirestoreAttendanceSelfieProof>;
    clockOutProof: FirestoreAttendanceSelfieProof | null;
    error: string;
  }>({
    open: false,
    loading: false,
    record: null,
    clockInProof: null,
    breakProofsById: {},
    clockOutProof: null,
    error: '',
  });

  // Correction Modal
  const [correctionModalOpen, setCorrectionModalOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{
    item: FirestoreAttendanceCorrection;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewApprovedClockOut, setReviewApprovedClockOut] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowClock(getCurrentHHMM()), 30000);
    const syncVibrate = () => setVibrationEnabled(isProximityVibrationEnabled());
    window.addEventListener('peoplenest:proximity-preference-changed', syncVibrate);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('peoplenest:proximity-preference-changed', syncVibrate);
    };
  }, []);

  const companyId = userProfile?.companyId || DEFAULT_COMPANY_ID;
  const isHRAdminReal =
    userProfile?.role === UserRole.SUPER_ADMIN || userProfile?.role === UserRole.HR_ADMIN;
  const canAuditAll =
    isHRAdminReal &&
    (effectiveRole === UserRole.SUPER_ADMIN || effectiveRole === UserRole.HR_ADMIN);
  const canReviewCorrections = canAuditAll;

  const geofenceRadiusMeters =
    typeof companySettings?.officeGeofenceRadiusMeters === 'number' &&
    companySettings.officeGeofenceRadiusMeters >= 50
      ? Math.round(companySettings.officeGeofenceRadiusMeters)
      : DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS;
  const geofenceEnforced = companySettings?.enforceOfficeGeofence !== false;
  const officeCoordsConfigured =
    typeof companySettings?.officeLatitude === 'number' &&
    !Number.isNaN(companySettings.officeLatitude) &&
    typeof companySettings?.officeLongitude === 'number' &&
    !Number.isNaN(companySettings.officeLongitude);

  const selfIdentity = useMemo(
    () =>
      userProfile
        ? resolveSelfEmployeeIdentity(userProfile, employees, departments)
        : null,
    [userProfile, employees, departments]
  );

  const canSelfClock =
    Boolean(userProfile) &&
    Boolean(selfIdentity) &&
    (isHRAdminReal ||
      (userProfile?.companyOwnerUid !== '' && userProfile?.companyOwnerUid !== 'bootstrap-pending') ||
      employees.some((e) => e.linkedUid === userProfile?.uid));

  const activeClockTarget: TargetAttendanceEmployee | null = useMemo(() => {
    if (!userProfile) return null;
    if (canAuditAll && selectedTargetEmpId !== 'self') {
      const found = employees.find((e) => e.id === selectedTargetEmpId);
      if (found) {
        return {
          id: found.id,
          employeeCode: found.employeeCode,
          fullName: found.fullName,
          employeeUid: found.linkedUid || userProfile.uid,
          managerUid: found.managerUid ?? '',
          departmentId: found.departmentId,
          departmentName: found.departmentName,
        };
      }
    }
    return selfIdentity;
  }, [canAuditAll, selectedTargetEmpId, employees, selfIdentity, userProfile]);

  const targetSchedule = useMemo(() => {
    if (!activeClockTarget) {
      return {
        shiftName: 'General Shift',
        scheduledStartTime: '09:30',
        scheduledEndTime: '18:30',
        scheduledMinutes: 480,
      };
    }
    return resolveEmployeeShiftSchedule(activeClockTarget, assignments, company);
  }, [activeClockTarget, assignments, company]);

  const todayIso = getTodayIsoDate();
  const todaySession = useMemo(() => {
    if (!activeClockTarget) return undefined;
    return records.find(
      (r) => r.employeeId === activeClockTarget.id && r.workDate === todayIso
    );
  }, [records, activeClockTarget, todayIso]);

  const todayBreakLogs = useMemo(
    () => (todaySession ? getEffectiveBreakLogs(todaySession) : []),
    [todaySession]
  );
  const activeBreakEntry = useMemo(
    () => todayBreakLogs.find((b) => !b.endTime) ?? null,
    [todayBreakLogs]
  );

  const targetFaceProfile = useMemo(() => {
    if (!activeClockTarget) return null;
    return faceProfiles.find((p) => p.id === activeClockTarget.id) ?? null;
  }, [faceProfiles, activeClockTarget]);

  const managerScopeDept = useMemo(() => {
    const managedDept = departments.find((d) => userProfile && d.managerUid === userProfile.uid);
    return managedDept?.name || userProfile?.department || departments[0]?.name || '';
  }, [departments, userProfile]);

  const scopedRecords = useMemo(() => {
    if (effectiveRole === UserRole.MANAGER && isHRAdminReal) {
      return managerScopeDept
        ? records.filter(
            (r) => r.departmentName === managerScopeDept || r.employeeUid === userProfile?.uid
          )
        : records;
    }
    if (effectiveRole === UserRole.EMPLOYEE && isHRAdminReal && selfIdentity) {
      return records.filter((r) => r.employeeId === selfIdentity.id);
    }
    return records;
  }, [records, effectiveRole, isHRAdminReal, managerScopeDept, userProfile?.uid, selfIdentity]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    const targetWeek = getIsoWeekKey(selectedDate);
    const targetMonth = selectedDate.slice(0, 7);

    return scopedRecords.filter((r) => {
      if (periodMode === 'daily' && r.workDate !== selectedDate) return false;
      if (periodMode === 'weekly' && getIsoWeekKey(r.workDate) !== targetWeek) return false;
      if (periodMode === 'monthly' && r.workDate.slice(0, 7) !== targetMonth) return false;
      if (deptFilter !== 'all' && r.departmentName !== deptFilter) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.shiftName.toLowerCase().includes(q)
      );
    });
  }, [scopedRecords, periodMode, selectedDate, deptFilter, search]);

  const scopedCorrections = useMemo(() => {
    if (effectiveRole === UserRole.MANAGER && isHRAdminReal) {
      return managerScopeDept
        ? corrections.filter(
            (c) => c.departmentName === managerScopeDept || c.employeeUid === userProfile?.uid
          )
        : corrections;
    }
    if (effectiveRole === UserRole.EMPLOYEE && isHRAdminReal && selfIdentity) {
      return corrections.filter((c) => c.employeeId === selfIdentity.id);
    }
    return corrections;
  }, [corrections, effectiveRole, isHRAdminReal, managerScopeDept, userProfile?.uid, selfIdentity]);

  const pendingCorrectionsCount = scopedCorrections.filter((c) => c.status === 'pending').length;

  const pendingOvertimeCount = useMemo(
    () =>
      scopedRecords.filter(
        (r) => r.otStatus === 'pending' || (!r.otStatus && (r.detectedOtMinutes ?? 0) > 0)
      ).length,
    [scopedRecords]
  );

  const hrReviewFlaggedRecords = useMemo(
    () => scopedRecords.filter((r) => isPendingHrReview(r)),
    [scopedRecords]
  );

  const todayStats = useMemo(() => {
    const todays = scopedRecords.filter((r) => r.workDate === todayIso);
    const present = todays.filter((r) =>
      ['clocked_in', 'on_break', 'present', 'late'].includes(r.status)
    ).length;
    const late = todays.filter((r) => r.lateMinutes > 0).length;
    const overtimeMins = filteredRecords.reduce(
      (sum, r) =>
        sum + (r.otStatus === 'approved' ? (r.approvedOtMinutes ?? r.overtimeMinutes ?? 0) : 0),
      0
    );
    return { present, late, overtimeMins };
  }, [scopedRecords, filteredRecords, todayIso]);

  const correctionForm = useForm<AttendanceCorrectionFormValues>({
    resolver: zodResolver(attendanceCorrectionFormSchema),
    defaultValues: {
      attendanceRecordId: '',
      employeeId: '',
      workDate: todayIso,
      requestedClockIn: '09:30',
      requestedClockOut: '18:30',
      requestedBreakMinutes: 60,
      reason: '',
    },
  });

  const openMandatoryFaceClockIn = () => {
    if (!userProfile || !activeClockTarget) return;
    setFaceModalAction('clock_in');
  };

  const openMandatoryFaceClockOut = () => {
    if (!userProfile || !todaySession) return;
    setFaceModalAction('clock_out');
  };

  const handleQuickSetOfficeLocation = async () => {
    if (!userProfile || !isHRAdminReal) return;
    setGeofenceSetupBusy(true);
    try {
      const pos = await getCurrentGpsPosition();
      await updateOfficeGeofenceLocation(
        companyId,
        {
          latitude: pos.latitude,
          longitude: pos.longitude,
          radiusMeters: geofenceRadiusMeters,
          enforceOfficeGeofence: true,
        },
        userProfile
      );
      await refreshWorkspace();
      showToast({
        variant: 'success',
        title: `Office GPS saved (${geofenceRadiusMeters}m lock)`,
        description: `Attendance camera unlocked within ${geofenceRadiusMeters}m of ${pos.latitude.toFixed(
          5
        )}, ${pos.longitude.toFixed(5)}.`,
      });
    } catch (err) {
      setShowManualOfficeForm(true);
      showToast({
        variant: 'error',
        title: 'Unable to detect browser GPS',
        description:
          err instanceof Error
            ? err.message
            : 'Enable browser location access or paste Office Latitude, Longitude below.',
      });
    } finally {
      setGeofenceSetupBusy(false);
    }
  };

  const handleSaveManualOfficeCoords = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || !isHRAdminReal) return;
    const parsed = parseLatLngInput(manualLatLngInput);
    if (!parsed) {
      showToast({
        variant: 'error',
        title: 'Invalid coordinates format',
        description: 'Paste "latitude, longitude" from Google Maps (example: 28.613939, 77.209021).',
      });
      return;
    }
    setGeofenceSetupBusy(true);
    try {
      await updateOfficeGeofenceLocation(
        companyId,
        {
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          radiusMeters: geofenceRadiusMeters,
          enforceOfficeGeofence: true,
        },
        userProfile
      );
      await refreshWorkspace();
      setShowManualOfficeForm(false);
      setManualLatLngInput('');
      showToast({
        variant: 'success',
        title: `Office coordinates saved (${geofenceRadiusMeters}m lock)`,
        description: `Camera geofence centered at ${parsed.latitude}, ${parsed.longitude}.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to save office coordinates',
        description: err instanceof Error ? err.message : 'Check permissions and try again.',
      });
    } finally {
      setGeofenceSetupBusy(false);
    }
  };

  const handleFaceVerifiedAction = async (proof: VerifiedAttendanceBiometricProof) => {
    if (!userProfile || !faceModalAction) return;
    const action = faceModalAction;
    setActionBusy(true);
    try {
      if (action === 'clock_in') {
        if (!activeClockTarget) throw new Error('Select an employee session first.');
        await clockInEmployee({
          companyId,
          target: activeClockTarget,
          schedule: targetSchedule,
          lateGraceMinutes: companySettings?.lateGraceMinutes ?? 15,
          actor: userProfile,
          faceVerification: proof,
        });
        showToast({
          variant: 'success',
          title: `Clocked in · ${activeClockTarget.fullName}`,
          description: `Face verified (${proof.confidence}%) at ${getCurrentHHMM()} on ${targetSchedule.shiftName}.`,
        });
      } else if (action === 'break_in') {
        if (!todaySession) throw new Error('Clock in before starting a break.');
        const breakNum = getEffectiveBreakLogs(todaySession).length + 1;
        await startAttendanceBreak(
          companyId,
          todaySession,
          userProfile,
          proof,
          selectedBreakLabel
        );
        showToast({
          variant: 'info',
          title: `${selectedBreakLabel} (#${breakNum}) started · ${todaySession.employeeName}`,
          description: `Face verified (${proof.confidence}%). Break timer running.`,
        });
      } else if (action === 'break_out') {
        if (!todaySession) throw new Error('No active session found to end break.');
        await endAttendanceBreak(companyId, todaySession, userProfile, proof);
        showToast({
          variant: 'info',
          title: `Break ended · ${todaySession.employeeName}`,
          description: `Face verified (${proof.confidence}%). Work timer resumed.`,
        });
      } else if (action === 'clock_out') {
        if (!todaySession) throw new Error('No active shift found to close.');
        await clockOutEmployee(companyId, todaySession, companySettings, userProfile, proof);
        showToast({
          variant: 'success',
          title: `Clocked out · ${todaySession.employeeName}`,
          description: `Face verified (${proof.confidence}%). Working hours, breaks, and overtime calculated.`,
        });
      }
      setFaceModalAction(null);
    } catch (err) {
      const errorTitle =
        action === 'clock_in'
          ? 'Clock-in blocked'
          : action === 'break_in'
          ? 'Break start failed'
          : action === 'break_out'
          ? 'Break end failed'
          : 'Clock-out failed';
      showToast({
        variant: 'error',
        title: errorTitle,
        description: err instanceof Error ? err.message : 'Unable to save attendance.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const openSelfieProofModal = async (record: FirestoreAttendanceRecord) => {
    setProofModalState({
      open: true,
      loading: true,
      record,
      clockInProof: null,
      breakProofsById: {},
      clockOutProof: null,
      error: '',
    });
    try {
      const effectiveBreaks = getEffectiveBreakLogs(record);
      const breakProofIds = new Set<string>();
      if (record.breakInProofId) breakProofIds.add(record.breakInProofId);
      if (record.breakOutProofId) breakProofIds.add(record.breakOutProofId);
      for (const b of effectiveBreaks) {
        if (b.breakInProofId) breakProofIds.add(b.breakInProofId);
        if (b.breakOutProofId) breakProofIds.add(b.breakOutProofId);
      }

      const breakProofEntries = await Promise.all(
        Array.from(breakProofIds).map(async (proofId) => {
          const proof = await fetchAttendanceSelfieProof(companyId, record.id, proofId);
          return [proofId, proof] as const;
        })
      );

      const breakProofsById: Record<string, FirestoreAttendanceSelfieProof> = {};
      for (const [proofId, proof] of breakProofEntries) {
        if (proof) breakProofsById[proofId] = proof;
      }

      const [inProof, outProof] = await Promise.all([
        record.clockInFaceVerified
          ? fetchAttendanceSelfieProof(companyId, record.id, 'clock_in')
          : Promise.resolve(null),
        record.clockOutFaceVerified
          ? fetchAttendanceSelfieProof(companyId, record.id, 'clock_out')
          : Promise.resolve(null),
      ]);
      setProofModalState({
        open: true,
        loading: false,
        record,
        clockInProof: inProof,
        breakProofsById,
        clockOutProof: outProof,
        error: '',
      });
    } catch (err) {
      setProofModalState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load biometric proof images.',
      }));
    }
  };

  const handleBreakToggle = () => {
    if (!userProfile || !todaySession || todaySession.clockOutTime) return;
    if (todaySession.status !== 'on_break' && todayBreakLogs.length >= MAX_DAILY_BREAKS) {
      showToast({
        variant: 'warning',
        title: 'Daily break limit reached',
        description: `Maximum of ${MAX_DAILY_BREAKS} breaks per daily attendance shift reached.`,
      });
      return;
    }
    setFaceModalAction(todaySession.status === 'on_break' ? 'break_out' : 'break_in');
  };

  const openCorrectionModal = (record?: FirestoreAttendanceRecord) => {
    const target = record
      ? {
          id: record.employeeId,
          code: record.employeeCode,
          workDate: record.workDate,
          clockIn: record.clockInTime || '09:30',
          clockOut: record.clockOutTime || '18:30',
          breakMins: record.breakDurationMinutes || 60,
          recordId: record.id,
        }
      : {
          id: activeClockTarget?.id || '',
          code: activeClockTarget?.employeeCode || '',
          workDate: selectedDate,
          clockIn: targetSchedule.scheduledStartTime,
          clockOut: targetSchedule.scheduledEndTime,
          breakMins: 60,
          recordId: activeClockTarget ? `${activeClockTarget.id}_${selectedDate}` : '',
        };

    correctionForm.reset({
      attendanceRecordId: target.recordId,
      employeeId: target.id,
      workDate: target.workDate,
      requestedClockIn: target.clockIn,
      requestedClockOut: target.clockOut,
      requestedBreakMinutes: target.breakMins,
      reason: '',
    });
    setCorrectionModalOpen(true);
  };

  const handleSubmitCorrection = async (values: AttendanceCorrectionFormValues) => {
    if (!userProfile) return;
    const empMatch = employees.find((e) => e.id === values.employeeId);
    const target: TargetAttendanceEmployee = empMatch
      ? {
          id: empMatch.id,
          employeeCode: empMatch.employeeCode,
          fullName: empMatch.fullName,
          employeeUid: empMatch.linkedUid || userProfile.uid,
          managerUid: empMatch.managerUid ?? '',
          departmentId: empMatch.departmentId,
          departmentName: empMatch.departmentName,
        }
      : activeClockTarget!;

    setActionBusy(true);
    try {
      await submitAttendanceCorrection(companyId, values, target, userProfile);
      showToast({
        variant: 'success',
        title: 'Correction request submitted',
        description: `Queued for Manager / HR review for ${values.workDate}.`,
      });
      setCorrectionModalOpen(false);
      setActiveTab('corrections');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Check input values.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmReview = async () => {
    if (!reviewTarget || !userProfile) return;
    if (
      reviewTarget.decision === 'approved' &&
      reviewApprovedClockOut &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(reviewApprovedClockOut)
    ) {
      showToast({
        variant: 'error',
        title: 'Invalid clock-out time',
        description: 'Enter a valid 24-hour final clock-out time (HH:MM).',
      });
      return;
    }
    setActionBusy(true);
    try {
      const existingRec = records.find((r) => r.id === reviewTarget.item.attendanceRecordId);
      const isOutOfZone = reviewTarget.item.requestType === 'out_of_zone_clock_out';
      await reviewAttendanceCorrection(
        companyId,
        reviewTarget.item,
        reviewTarget.decision,
        reviewNote,
        existingRec,
        employees,
        assignments,
        company,
        companySettings,
        userProfile,
        reviewTarget.decision === 'approved' ? reviewApprovedClockOut : undefined
      );
      showToast({
        variant: reviewTarget.decision === 'approved' ? 'success' : 'warning',
        title:
          reviewTarget.decision === 'approved'
            ? isOutOfZone
              ? 'Out-of-Zone Clock-Out approved & recorded'
              : 'Correction approved & attendance updated'
            : isOutOfZone
            ? 'Out-of-Zone Clock-Out rejected'
            : 'Correction rejected',
        description: `${reviewTarget.item.employeeName} · ${reviewTarget.item.workDate}`,
      });
      setReviewTarget(null);
      setReviewNote('');
      setReviewApprovedClockOut('');
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Review action failed',
        description: err instanceof Error ? err.message : 'Permission denied.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkAutoClosedReviewed = async (record: FirestoreAttendanceRecord) => {
    if (!userProfile || !canAuditAll) return;
    setActionBusy(true);
    try {
      await markAutoClosedRecordReviewed(companyId, record, userProfile);
      showToast({
        variant: 'success',
        title: 'Session marked reviewed',
        description: `${record.employeeName} (${record.workDate}) cleared from HR review queue.`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to clear review flag',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkAllAutoClosedReviewed = async () => {
    if (!userProfile || !canAuditAll || hrReviewFlaggedRecords.length === 0) return;
    setActionBusy(true);
    try {
      let cleared = 0;
      for (const rec of hrReviewFlaggedRecords) {
        await markAutoClosedRecordReviewed(companyId, rec, userProfile);
        cleared += 1;
      }
      showToast({
        variant: 'success',
        title: `${cleared} ${cleared === 1 ? 'session' : 'sessions'} marked reviewed`,
        description: 'All flagged auto-closed attendance records have been cleared.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Unable to clear review queue',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const attendanceColumns: TableColumn<FirestoreAttendanceRecord>[] = [
    {
      key: 'employeeCode',
      header: 'Employee ID',
      sortable: true,
      sortValue: (r) => r.employeeCode,
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-navy-800 dark:text-blue-400">
          {r.employeeCode}
        </span>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee Name',
      sortable: true,
      sortValue: (r) => r.employeeName,
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {r.departmentName} · {r.shiftName}
          </p>
        </div>
      ),
    },
    {
      key: 'workDate',
      header: 'Date',
      sortable: true,
      sortValue: (r) => r.workDate,
      render: (r) => <span className="font-mono text-xs tabular-nums">{r.workDate}</span>,
    },
    {
      key: 'clockInTime',
      header: 'Clock-In',
      render: (r) => (
        <div>
          <span className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
            {r.clockInTime || '—'}
          </span>
          {r.lateMinutes > 0 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400 tabular-nums">
              +{r.lateMinutes}m late
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'clockOutTime',
      header: 'Clock-Out',
      render: (r) => {
        const pendingReview = isPendingHrReview(r);
        return (
          <div>
            <span className="font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
              {r.clockOutTime || 'Active'}
            </span>
            {pendingReview && (
              <p
                title={
                  r.autoCloseReason ||
                  'Auto-closed at scheduled shift end; flagged for HR review.'
                }
                className="text-[11px] font-medium text-amber-700 dark:text-amber-400"
              >
                Auto-Closed · HR Review
              </p>
            )}
            {!pendingReview && r.autoClosed && (
              <p
                title={r.hrReviewedBy ? `Reviewed by ${r.hrReviewedBy}` : 'Auto-closed session reviewed'}
                className="text-[11px] text-slate-500 dark:text-slate-400"
              >
                Auto-Closed · Reviewed
              </p>
            )}
            {r.earlyDepartureMinutes > 0 && !r.autoClosed && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                -{r.earlyDepartureMinutes}m early
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'breakDurationMinutes',
      header: 'Break',
      align: 'right',
      render: (r) => {
        const logs = getEffectiveBreakLogs(r);
        const summary = formatBreakTimelineSummary(r);
        return (
          <div title={logs.length > 0 ? summary : undefined} className="text-right">
            <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
              {r.breakDurationMinutes}m
            </span>
            {logs.length > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {logs.length} {logs.length === 1 ? 'break' : 'breaks'}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'totalWorkingMinutes',
      header: 'Working Hours',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.totalWorkingMinutes,
      render: (r) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {r.clockOutTime ? formatMinutesAsDuration(r.totalWorkingMinutes) : 'In Progress'}
        </span>
      ),
    },
    {
      key: 'overtimeMinutes',
      header: 'Overtime',
      align: 'right',
      render: (r) => {
        const currency = company?.payrollCurrency ?? 'INR';
        const isPending =
          r.otStatus === 'pending' || (!r.otStatus && (r.detectedOtMinutes ?? 0) > 0);
        if (r.otStatus === 'approved') {
          const mins = r.approvedOtMinutes ?? r.overtimeMinutes ?? 0;
          return (
            <div className="text-right">
              <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                +{formatMinutesAsDuration(mins)}
              </span>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {formatCurrencyAmount(r.otPayAmount ?? 0, currency)}
                {r.otMultiplier ? ` (${r.otMultiplier}x)` : ''}
              </p>
            </div>
          );
        }
        if (isPending) {
          const detected = r.detectedOtMinutes ?? 0;
          return (
            <div className="text-right">
              <span className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                +{formatMinutesAsDuration(detected)}
              </span>
              <p className="text-[11px] text-amber-600 dark:text-amber-400">Pending approval</p>
            </div>
          );
        }
        if (r.otStatus === 'rejected') {
          return (
            <div className="text-right">
              <span className="font-mono text-xs tabular-nums text-slate-400">0h 00m</span>
              <p className="text-[11px] text-red-500 dark:text-red-400">OT rejected</p>
            </div>
          );
        }
        return <span className="font-mono text-xs tabular-nums text-slate-400">0h 00m</span>;
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <span className={STATUS_COLORS[r.status]}>{STATUS_LABELS[r.status]}</span>
      ),
    },
    {
      key: 'faceVerification',
      header: 'Face Check',
      render: (r) => {
        const logs = getEffectiveBreakLogs(r);
        const hasBreakProofs = logs.some((b) => Boolean(b.breakInProofId || b.breakOutProofId));
        const hasSelfieProof = Boolean(
          r.clockInFaceVerified ||
            r.breakInFaceVerified ||
            r.breakOutFaceVerified ||
            hasBreakProofs ||
            r.clockOutFaceVerified ||
            r.selfieUrl ||
            r.clockOutSelfieUrl
        );
        if (r.clockInFaceMethod === 'hr_correction' && !hasSelfieProof) {
          return (
            <span className="text-xs text-slate-500 dark:text-slate-400">HR Correction</span>
          );
        }
        if (!hasSelfieProof) {
          return <span className="text-xs text-slate-400">Unverified</span>;
        }

        const inExpired =
          r.selfieExpired === true ||
          isSelfieExpiredByTimestamp({
            uploadedAtIso: r.selfieUploadedAt,
            expiresAtIso: r.selfieExpiresAt,
            fallbackIso: r.clockInVerifiedAt,
          });
        const outExpired = isSelfieExpiredByTimestamp({
          uploadedAtIso: r.clockOutSelfieUploadedAt,
          expiresAtIso: r.clockOutSelfieExpiresAt,
          fallbackIso: r.clockOutVerifiedAt,
        });

        const activeInUrl =
          r.selfieUrl && !inExpired && !failedSelfieUrls[r.selfieUrl] ? r.selfieUrl : null;
        const activeOutUrl =
          r.clockOutSelfieUrl && !outExpired && !failedSelfieUrls[r.clockOutSelfieUrl]
            ? r.clockOutSelfieUrl
            : null;
        const activeThumbUrl = activeInUrl || activeOutUrl;
        const allExpired =
          (!activeInUrl && (inExpired || !r.selfieUrl)) &&
          (!activeOutUrl && (outExpired || !r.clockOutSelfieUrl));
        const expiryTip = formatSelfieExpiryRemaining({
          uploadedAtIso: activeInUrl ? r.selfieUploadedAt : r.clockOutSelfieUploadedAt,
          expiresAtIso: activeInUrl ? r.selfieExpiresAt : r.clockOutSelfieExpiresAt,
          fallbackIso: activeInUrl ? r.clockInVerifiedAt : r.clockOutVerifiedAt,
        });

        const parts: string[] = [];
        if (r.clockInFaceVerified) parts.push(`In ${r.clockInFaceConfidence ?? 0}%`);
        if (logs.length > 1) {
          parts.push(`Brks ×${logs.length}`);
        } else if (r.breakInFaceVerified || r.breakOutFaceVerified || hasBreakProofs) {
          const brkPct = r.breakOutFaceVerified
            ? r.breakOutFaceConfidence ?? 0
            : r.breakInFaceConfidence ?? 0;
          parts.push(`Brk ${brkPct}%`);
        }
        if (r.clockOutFaceVerified) parts.push(`Out ${r.clockOutFaceConfidence ?? 0}%`);
        const label = parts.join(' · ') || 'Verified';

        return (
          <div className="flex items-center gap-2">
            {activeThumbUrl ? (
              <button
                type="button"
                onClick={() => void openSelfieProofModal(r)}
                title={`${label}${expiryTip ? ` · ${expiryTip}` : ''} — click to preview`}
                className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md border border-emerald-300 dark:border-emerald-800 bg-slate-100 dark:bg-slate-800 cursor-pointer hover:ring-2 hover:ring-emerald-400/50 transition"
              >
                <img
                  src={activeThumbUrl}
                  alt={`Attendance selfie for ${r.employeeName}`}
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setFailedSelfieUrls((prev) => ({ ...prev, [activeThumbUrl]: true }))
                  }
                  className="h-full w-full object-cover"
                />
              </button>
            ) : allExpired && (inExpired || outExpired || r.selfieExpired) ? (
              <button
                type="button"
                onClick={() => void openSelfieProofModal(r)}
                title="Selfie automatically deleted after 24 hours; attendance, GPS & payroll data preserved."
                className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Verified · Expired</span>
              </button>
            ) : null}

            <div className="flex flex-col min-w-0">
              <span className="font-mono text-[11px] font-medium tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                {label}
              </span>
              {activeThumbUrl && expiryTip && (
                <span className="text-[10px] text-slate-400 whitespace-nowrap">{expiryTip}</span>
              )}
              {!activeThumbUrl && !(inExpired || outExpired || r.selfieExpired) && (
                <button
                  type="button"
                  onClick={() => void openSelfieProofModal(r)}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-navy-700 dark:text-slate-400 dark:hover:text-blue-400 cursor-pointer whitespace-nowrap"
                >
                  <Camera className="h-2.5 w-2.5" />
                  <span>View Proof</span>
                </button>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (r) => {
        const needsHrReview = isPendingHrReview(r);
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            {needsHrReview && canAuditAll && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleMarkAutoClosedReviewed(r)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 px-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Check className="h-3 w-3" />
                <span>Mark Reviewed</span>
              </button>
            )}
            {canAuditAll && (
              <button
                type="button"
                onClick={() => openCorrectionModal(r)}
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  needsHrReview
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FileEdit className="h-3 w-3" />
                <span>{needsHrReview ? 'Review & Correct' : 'Correct'}</span>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const correctionColumns: TableColumn<FirestoreAttendanceCorrection>[] = [
    {
      key: 'employeeCode',
      header: 'Employee ID',
      render: (c) => (
        <span className="font-mono text-xs font-semibold text-navy-800 dark:text-blue-400">
          {c.employeeCode}
        </span>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      render: (c) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{c.employeeName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{c.departmentName}</p>
        </div>
      ),
    },
    {
      key: 'workDate',
      header: 'Date',
      render: (c) => <span className="font-mono text-xs tabular-nums">{c.workDate}</span>,
    },
    {
      key: 'requestedTimes',
      header: 'Requested Timing',
      render: (c) => {
        const displayClockOut = c.approvedClockOut || c.requestedClockOut;
        const wasAdjusted =
          Boolean(c.approvedClockOut) && c.approvedClockOut !== c.requestedClockOut;
        return (
          <div>
            <span className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
              {c.requestedClockIn} – {displayClockOut} ({c.requestedBreakMinutes}m break)
            </span>
            {c.requestType === 'out_of_zone_clock_out' && (
              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Out-of-Zone Clock-Out
                {typeof c.outOfZoneDistanceMeters === 'number'
                  ? ` · ${formatDistanceMeters(c.outOfZoneDistanceMeters)} from office`
                  : ''}
                {wasAdjusted ? ` · Claimed ${c.requestedClockOut}` : ''}
              </p>
            )}
          </div>
        );
      },
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (c) => (
        <span className="text-xs text-slate-600 dark:text-slate-300 max-w-xs block truncate">
          {c.reason}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Decision',
      render: (c) => (
        <div>
          <span
            className={
              c.status === 'approved'
                ? 'font-medium text-emerald-700 dark:text-emerald-400 capitalize'
                : c.status === 'rejected'
                ? 'font-medium text-red-600 dark:text-red-400 capitalize'
                : 'font-medium text-amber-700 dark:text-amber-400 capitalize'
            }
          >
            {c.status}
          </span>
          {c.reviewedByName && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              by {c.reviewedByName}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Review',
      align: 'right',
      render: (c) =>
        c.status === 'pending' && canReviewCorrections ? (
          <div className="inline-flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setReviewNote('');
                setReviewApprovedClockOut(c.requestedClockOut);
                setReviewTarget({ item: c, decision: 'approved' });
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
            >
              <Check className="h-3 w-3" />
              <span>Approve</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReviewNote('');
                setReviewApprovedClockOut('');
                setReviewTarget({ item: c, decision: 'rejected' });
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>Reject</span>
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">{c.reviewNote || 'Closed'}</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Live Time Clock & Active Session Control Bar */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums font-medium text-navy-800 dark:text-blue-400 whitespace-nowrap">
                {todayIso} · {nowClock}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {targetSchedule.shiftName} ({targetSchedule.scheduledStartTime} –{' '}
                {targetSchedule.scheduledEndTime})
              </span>
            </div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {todaySession?.clockOutTime
                ? `Completed Today: ${formatMinutesAsDuration(todaySession.totalWorkingMinutes)}`
                : todaySession?.status === 'on_break'
                ? `On ${activeBreakEntry?.label || `Break #${todayBreakLogs.length}`} Since ${todaySession.activeBreakStart}`
                : todaySession
                ? `Clocked In Since ${todaySession.clockInTime}${
                    todayBreakLogs.length > 0
                      ? ` · ${todayBreakLogs.length} ${
                          todayBreakLogs.length === 1 ? 'break' : 'breaks'
                        } (${todaySession.breakDurationMinutes}m)`
                      : ''
                  }`
                : 'Ready to Clock In'}
            </h2>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {activeClockTarget
                ? `${activeClockTarget.fullName} (${activeClockTarget.employeeCode}) · Face selfie required for Clock-In, Multiple Break-In/Out & Clock-Out (${
                    targetFaceProfile?.status === 'active'
                      ? 'Face profile enrolled'
                      : 'First-time enrollment on Clock-In'
                  }) · Grace ${companySettings?.lateGraceMinutes ?? 15} min`
                : 'Loading session context...'}
            </p>
            {todayBreakLogs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
                  Today&apos;s Breaks ({todaySession?.breakDurationMinutes ?? 0}m):
                </span>
                {todayBreakLogs.map((brk, idx) => (
                  <span
                    key={`${brk.id}-${idx}`}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-mono tabular-nums ${
                      !brk.endTime
                        ? 'border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="font-sans font-medium">
                      #{idx + 1} {brk.label}
                    </span>
                    <span>
                      {brk.startTime}–{brk.endTime || 'Active'}
                    </span>
                    {brk.endTime && (
                      <span className="text-slate-500 dark:text-slate-400">
                        ({brk.durationMinutes}m)
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 xl:justify-end xl:max-w-[540px]">
            {canAuditAll && employees.length > 0 && (
              <select
                aria-label="Select employee for clock action"
                value={selectedTargetEmpId}
                onChange={(e) => setSelectedTargetEmpId(e.target.value)}
                className="h-9 max-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="self">My Session ({userProfile?.displayName})</option>
                {employees
                  .filter((e) => e.employmentStatus === 'active')
                  .map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
              </select>
            )}

            {(canAuditAll || canSelfClock) && !todaySession && (
              <Button
                variant="primary"
                size="sm"
                disabled={actionBusy}
                leftIcon={<ScanFace className="h-3.5 w-3.5" />}
                onClick={openMandatoryFaceClockIn}
              >
                Face Verify & Clock In
              </Button>
            )}

            {(canAuditAll || canSelfClock) && todaySession && !todaySession.clockOutTime && (
              <>
                {todaySession.status !== 'on_break' && todayBreakLogs.length < MAX_DAILY_BREAKS && (
                  <select
                    aria-label="Select break type"
                    value={selectedBreakLabel}
                    onChange={(e) => setSelectedBreakLabel(e.target.value)}
                    disabled={actionBusy}
                    className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    {BREAK_LABEL_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    actionBusy ||
                    (todaySession.status !== 'on_break' &&
                      todayBreakLogs.length >= MAX_DAILY_BREAKS)
                  }
                  leftIcon={<Coffee className="h-3.5 w-3.5" />}
                  onClick={handleBreakToggle}
                >
                  {todaySession.status === 'on_break'
                    ? `Face Verify & End ${activeBreakEntry?.label || `Break #${todayBreakLogs.length}`}`
                    : todayBreakLogs.length >= MAX_DAILY_BREAKS
                    ? `Max ${MAX_DAILY_BREAKS} Breaks Reached`
                    : todayBreakLogs.length > 0
                    ? `Face Verify & Start Break #${todayBreakLogs.length + 1}`
                    : 'Face Verify & Start Break'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={actionBusy}
                  leftIcon={<ScanFace className="h-3.5 w-3.5" />}
                  onClick={openMandatoryFaceClockOut}
                >
                  Face Verify & Clock Out
                </Button>
              </>
            )}

            {canAuditAll && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<FileEdit className="h-3.5 w-3.5" />}
                onClick={() => openCorrectionModal(todaySession)}
              >
                Request Correction
              </Button>
            )}
          </div>
        </div>

        {/* Dedicated GPS Geofence & 200m Proximity Bar */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <div className="inline-flex items-center gap-1.5 min-w-0">
              <MapPin
                className={`h-3.5 w-3.5 shrink-0 ${
                  !geofenceEnforced
                    ? 'text-slate-400'
                    : officeCoordsConfigured
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              />
              <span
                className={
                  !geofenceEnforced
                    ? 'text-slate-500 dark:text-slate-400'
                    : officeCoordsConfigured
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium tabular-nums'
                    : 'text-amber-700 dark:text-amber-400 font-medium'
                }
              >
                {!geofenceEnforced
                  ? 'Office geofence camera lock disabled in Settings'
                  : officeCoordsConfigured
                  ? `Camera locked to ${geofenceRadiusMeters}m office GPS area (${companySettings?.officeLatitude?.toFixed(
                      4
                    )}, ${companySettings?.officeLongitude?.toFixed(4)})`
                  : `Office GPS not configured yet — camera locked until ${geofenceRadiusMeters}m zone is set`}
              </span>
            </div>

            {geofenceEnforced && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const next = !vibrationEnabled;
                    setProximityVibrationEnabled(next);
                    setVibrationEnabled(next);
                    window.dispatchEvent(
                      new Event('peoplenest:proximity-preference-changed')
                    );
                    if (next) {
                      triggerPhoneVibration('zone_enter', true);
                      playProximityChime(true);
                    }
                    showToast({
                      variant: 'info',
                      title: next
                        ? '200m arrival phone vibration ON'
                        : '200m arrival phone vibration OFF',
                      description: next
                        ? isPhoneVibrationSupported()
                          ? 'Phone will vibrate inside the office area for Clock In, Break In, Break Out, and Clock Out.'
                          : 'Audio & toast alert enabled (browser vibration hardware is only active on supported mobile devices).'
                        : 'Proximity vibration alerts paused.',
                    });
                  }}
                  className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 underline underline-offset-2 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Vibrate className="h-3.5 w-3.5" />
                  <span>
                    {vibrationEnabled ? '200m Vibrate: ON' : '200m Vibrate: OFF'}
                  </span>
                </button>
                {vibrationEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      const buzzed = triggerPhoneVibration('zone_enter', true);
                      playProximityChime(true);
                      showToast({
                        variant: 'info',
                        title: buzzed
                          ? 'Vibration test sent'
                          : 'Proximity alert tone played',
                        description: buzzed
                          ? 'Your phone vibrated for Clock In / Break / Clock Out proximity.'
                          : 'Desktop/iOS browsers do not expose hardware vibration; chime + visual alert active.',
                      });
                    }}
                    className="font-medium text-slate-500 dark:text-slate-400 underline underline-offset-2 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    Test Buzz
                  </button>
                )}
              </div>
            )}

            {geofenceEnforced && canAuditAll && (
              <div className="flex flex-wrap items-center gap-3">
                {!officeCoordsConfigured && (
                  <button
                    type="button"
                    disabled={geofenceSetupBusy}
                    onClick={() => void handleQuickSetOfficeLocation()}
                    className="inline-flex items-center gap-1 font-medium text-navy-700 dark:text-blue-400 underline underline-offset-2 hover:text-navy-900 dark:hover:text-blue-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <LocateFixed className="h-3.5 w-3.5" />
                    <span>
                      {geofenceSetupBusy
                        ? 'Capturing GPS...'
                        : `Set Current GPS as Office (${geofenceRadiusMeters}m)`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!manualLatLngInput && officeCoordsConfigured) {
                      setManualLatLngInput(
                        `${companySettings?.officeLatitude}, ${companySettings?.officeLongitude}`
                      );
                    }
                    setShowManualOfficeForm((prev) => !prev);
                  }}
                  className="font-medium text-slate-600 dark:text-slate-300 underline underline-offset-2 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
                >
                  {showManualOfficeForm
                    ? 'Hide Coordinate Entry'
                    : officeCoordsConfigured
                    ? 'Edit Office Coordinates'
                    : 'Enter Lat, Lng Manually'}
                </button>
              </div>
            )}
          </div>

          {showManualOfficeForm && canAuditAll && (
            <form
              onSubmit={(e) => void handleSaveManualOfficeCoords(e)}
              className="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 sm:flex-row sm:items-center"
            >
              <input
                type="text"
                value={manualLatLngInput}
                onChange={(e) => setManualLatLngInput(e.target.value)}
                placeholder="Paste Google Maps coordinates (e.g. 28.613939, 77.209021)"
                aria-label="Office latitude and longitude"
                className="h-8 flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={geofenceSetupBusy}
                >
                  {geofenceSetupBusy ? 'Saving...' : 'Save Office Pin'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Present / Active Today"
          value={todayStats.present}
          secondaryLabel="Clocked-in & completed sessions"
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Late Arrivals Today"
          value={todayStats.late}
          secondaryLabel={`Beyond ${companySettings?.lateGraceMinutes ?? 15}m grace threshold`}
          icon={<AlertCircle className="h-4 w-4" />}
        />
        <StatCard
          label="Overtime in Period"
          value={formatMinutesAsDuration(todayStats.overtimeMins)}
          secondaryLabel={`${filteredRecords.length} attendance records shown`}
          icon={<Timer className="h-4 w-4" />}
        />
        <StatCard
          label="Pending Corrections"
          value={pendingCorrectionsCount}
          secondaryLabel="Awaiting Manager or HR sign-off"
          icon={<FileEdit className="h-4 w-4" />}
        />
      </div>

      {canAuditAll && hrReviewFlaggedRecords.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {hrReviewFlaggedRecords.length} Auto-Closed{' '}
                {hrReviewFlaggedRecords.length === 1 ? 'Session' : 'Sessions'} Flagged for HR Review
              </p>
              <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                Sessions open past 11:59 PM or 3+ hours after shift end are automatically closed at
                scheduled shift end with 0 OT until verified:{' '}
                <span className="font-mono">
                  {hrReviewFlaggedRecords
                    .slice(0, 3)
                    .map((r) => `${r.employeeName} (${r.workDate})`)
                    .join(', ')}
                  {hrReviewFlaggedRecords.length > 3
                    ? ` +${hrReviewFlaggedRecords.length - 3} more`
                    : ''}
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              onClick={() => openCorrectionModal(hrReviewFlaggedRecords[0])}
            >
              Review First Session
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              leftIcon={<Check className="h-3.5 w-3.5" />}
              onClick={() => void handleMarkAllAutoClosedReviewed()}
            >
              Mark All Reviewed
            </Button>
          </div>
        </div>
      )}

      {/* Filters & Period Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
            {(
              canAuditAll
                ? (['logs', 'overtime', 'corrections'] as const)
                : (['logs', 'corrections'] as const)
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`rounded-md px-3 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTab === tab
                    ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tab === 'logs'
                  ? 'Attendance Records'
                  : tab === 'overtime'
                  ? pendingOvertimeCount > 0
                    ? `Overtime Approvals (${pendingOvertimeCount} pending)`
                    : 'Overtime Approvals'
                  : `Corrections (${pendingCorrectionsCount} pending)`}
              </button>
            ))}
          </div>

          {activeTab === 'logs' && (
            <>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
                {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriodMode(p)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                      periodMode === p
                        ? 'bg-white dark:bg-slate-900 text-navy-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <input
                type="date"
                aria-label="Filter attendance date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          {activeTab === 'logs' && (
            <>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search employee or shift..."
                  aria-label="Search attendance logs"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <select
                aria-label="Filter by department"
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                disabled={filteredRecords.length === 0}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => {
                  exportAttendanceToExcel(filteredRecords);
                  showToast({
                    variant: 'success',
                    title: 'Attendance exported',
                    description: `Exported ${filteredRecords.length} attendance rows (.xlsx).`,
                  });
                }}
              >
                Export Excel
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Main Data Table */}
      {activeTab === 'logs' ? (
        <DataTable
          columns={attendanceColumns}
          data={filteredRecords}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No attendance logs in this period"
          emptyDescription="Use the Clock In bar above to start today's session with mandatory facial verification or switch between Daily, Weekly, and Monthly views."
          emptyActionLabel={!todaySession ? 'Face Verify & Clock In' : undefined}
          onEmptyAction={!todaySession ? openMandatoryFaceClockIn : undefined}
        />
      ) : activeTab === 'overtime' && canAuditAll ? (
        <OvertimeApprovalsPanel
          records={scopedRecords}
          salaryStructures={salaryStructures}
          loading={loading}
        />
      ) : (
        <DataTable
          columns={correctionColumns}
          data={scopedCorrections}
          rowKey={(c) => c.id}
          loading={loading}
          emptyTitle="No attendance correction requests"
          emptyDescription="Employees can request time corrections directly from any attendance row or the Request Correction button."
        />
      )}

      {/* Attendance Correction Request Modal */}
      {correctionModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Submit Attendance Correction
              </h3>
              <button
                type="button"
                onClick={() => setCorrectionModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={correctionForm.handleSubmit(handleSubmitCorrection)}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium mb-1">Work Date</label>
                  <input
                    type="date"
                    {...correctionForm.register('workDate')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Break Duration (mins)</label>
                  <input
                    type="number"
                    {...correctionForm.register('requestedBreakMinutes', { valueAsNumber: true })}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Requested Clock-In (24h)</label>
                  <input
                    type="time"
                    {...correctionForm.register('requestedClockIn')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Requested Clock-Out (24h)</label>
                  <input
                    type="time"
                    {...correctionForm.register('requestedClockOut')}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Reason for Correction</label>
                <textarea
                  rows={3}
                  {...correctionForm.register('reason')}
                  placeholder="Describe missed punch, system issue, or approved field visit..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
                />
                {correctionForm.formState.errors.reason && (
                  <p className="mt-1 text-[11px] text-red-600">
                    {correctionForm.formState.errors.reason.message}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setCorrectionModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={actionBusy}>
                  {actionBusy ? 'Submitting...' : 'Submit Correction'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manager / HR Review Decision Modal */}
      {reviewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className={`w-full ${
              reviewTarget.item.requestType === 'out_of_zone_clock_out' ? 'max-w-lg' : 'max-w-md'
            } max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4`}
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {reviewTarget.item.requestType === 'out_of_zone_clock_out'
                ? reviewTarget.decision === 'approved'
                  ? 'Approve Out-of-Zone Clock-Out'
                  : 'Reject Out-of-Zone Clock-Out'
                : reviewTarget.decision === 'approved'
                ? 'Approve Attendance Correction'
                : 'Reject Attendance Correction'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {reviewTarget.item.employeeName} ({reviewTarget.item.workDate}) ·{' '}
              <span className="font-mono">
                {reviewTarget.item.requestedClockIn} – {reviewTarget.item.requestedClockOut}
              </span>
            </p>

            {reviewTarget.item.requestType === 'out_of_zone_clock_out' && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 p-3 space-y-2.5 text-xs">
                {reviewTarget.item.outOfZoneSelfieDataUrl && (
                  <img
                    src={reviewTarget.item.outOfZoneSelfieDataUrl}
                    alt={`Out-of-zone selfie for ${reviewTarget.item.employeeName}`}
                    referrerPolicy="no-referrer"
                    className="aspect-[16/10] w-full rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                  />
                )}
                <div className="space-y-1 text-slate-700 dark:text-slate-300">
                  <p className="font-mono text-[11px] tabular-nums">
                    GPS Distance:{' '}
                    {typeof reviewTarget.item.outOfZoneDistanceMeters === 'number'
                      ? formatDistanceMeters(reviewTarget.item.outOfZoneDistanceMeters)
                      : 'Outside zone'}
                    {typeof reviewTarget.item.geofenceRadiusMeters === 'number'
                      ? ` (limit ${reviewTarget.item.geofenceRadiusMeters}m)`
                      : ''}
                    {typeof reviewTarget.item.outOfZoneGpsLat === 'number' &&
                    typeof reviewTarget.item.outOfZoneGpsLng === 'number'
                      ? ` · ${reviewTarget.item.outOfZoneGpsLat}, ${reviewTarget.item.outOfZoneGpsLng}`
                      : ''}
                  </p>
                  {typeof reviewTarget.item.outOfZoneFaceConfidence === 'number' &&
                    reviewTarget.item.outOfZoneFaceConfidence > 0 && (
                      <p className="font-mono text-[11px] tabular-nums">
                        Face Check: {reviewTarget.item.outOfZoneFaceVerified ? 'Verified' : 'Notice'} (
                        {reviewTarget.item.outOfZoneFaceConfidence}%)
                      </p>
                    )}
                  <p className="text-slate-600 dark:text-slate-400">
                    Reason: {reviewTarget.item.reason}
                  </p>
                </div>
              </div>
            )}

            {reviewTarget.decision === 'approved' && (
              <div>
                <label
                  htmlFor="review-approved-clockout"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Final Approved Clock-Out Time (24h)
                </label>
                <input
                  id="review-approved-clockout"
                  type="time"
                  value={reviewApprovedClockOut}
                  onChange={(e) => setReviewApprovedClockOut(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Pre-filled with employee claimed time ({reviewTarget.item.requestedClockOut}).
                  Adjust if needed before confirming.
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium mb-1">Review Note (Optional)</label>
              <textarea
                rows={2}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Add reviewer note or rejection reason..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setReviewTarget(null);
                  setReviewApprovedClockOut('');
                }}
              >
                Cancel
              </Button>
              <Button
                variant={reviewTarget.decision === 'rejected' ? 'danger' : 'primary'}
                size="sm"
                disabled={actionBusy}
                onClick={() => void handleConfirmReview()}
              >
                {actionBusy
                  ? 'Processing...'
                  : reviewTarget.decision === 'approved'
                  ? 'Confirm Approval'
                  : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Biometric Selfie Proof Audit Modal */}
      {proofModalState.open && proofModalState.record && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="selfie-proof-title"
        >
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4 shrink-0">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{proofModalState.record.employeeName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{proofModalState.record.workDate}</span>
                </div>
                <h3
                  id="selfie-proof-title"
                  className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Facial Recognition & Selfie Audit Proofs
                </h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  setProofModalState({
                    open: false,
                    loading: false,
                    record: null,
                    clockInProof: null,
                    breakProofsById: {},
                    clockOutProof: null,
                    error: '',
                  })
                }
                aria-label="Close selfie proof viewer"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {(() => {
                const modalBreaks = getEffectiveBreakLogs(proofModalState.record);
                if (modalBreaks.length === 0) return null;
                return (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Daily Break Timeline ({modalBreaks.length}{' '}
                        {modalBreaks.length === 1 ? 'break' : 'breaks'})
                      </span>
                      <span className="font-mono tabular-nums font-medium text-slate-600 dark:text-slate-300">
                        Total Break: {proofModalState.record.breakDurationMinutes}m
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {modalBreaks.map((brk, idx) => (
                        <div
                          key={`${brk.id}-${idx}`}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200"
                        >
                          <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
                            #{idx + 1} {brk.label}
                          </span>{' '}
                          · {brk.startTime}–{brk.endTime || 'Active'}
                          {brk.endTime ? ` (${brk.durationMinutes}m)` : ''}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {proofModalState.loading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="h-52 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                  <div className="h-52 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
                </div>
              ) : proofModalState.error ? (
                <p className="text-xs text-red-600 dark:text-red-400">{proofModalState.error}</p>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {(() => {
                    const rec = proofModalState.record;
                    const modalBreaks = getEffectiveBreakLogs(rec);
                    const slots: Array<{
                      key: string;
                      label: string;
                      time?: string;
                      proof: FirestoreAttendanceSelfieProof | null;
                      storageUrl?: string | null;
                      uploadedAtIso?: string | null;
                      expiresAtIso?: string | null;
                      fallbackIso?: string | null;
                      verifiedFlag?: boolean;
                    }> = [
                      {
                        key: 'clock_in',
                        label: 'Clock-In Selfie Proof',
                        time: rec.clockInTime,
                        proof: proofModalState.clockInProof,
                        storageUrl: rec.selfieUrl,
                        uploadedAtIso: rec.selfieUploadedAt,
                        expiresAtIso: rec.selfieExpiresAt,
                        fallbackIso: rec.clockInVerifiedAt,
                        verifiedFlag: rec.clockInFaceVerified,
                      },
                    ];

                    if (modalBreaks.length > 0) {
                      modalBreaks.forEach((brk, idx) => {
                        const brkInProof = brk.breakInProofId
                          ? proofModalState.breakProofsById[brk.breakInProofId] ?? null
                          : null;
                        const brkOutProof = brk.breakOutProofId
                          ? proofModalState.breakProofsById[brk.breakOutProofId] ?? null
                          : null;
                        slots.push({
                          key: `${brk.id}-in-${idx}`,
                          label: `Break #${idx + 1} Start · ${brk.label}`,
                          time: brk.startTime,
                          proof: brkInProof,
                          fallbackIso: brkInProof?.capturedAt,
                          verifiedFlag: Boolean(brkInProof?.verified),
                        });
                        slots.push({
                          key: `${brk.id}-out-${idx}`,
                          label: `Break #${idx + 1} End · ${brk.label}`,
                          time: brk.endTime || undefined,
                          proof: brkOutProof,
                          fallbackIso: brkOutProof?.capturedAt,
                          verifiedFlag: Boolean(brkOutProof?.verified),
                        });
                      });
                    } else {
                      slots.push(
                        {
                          key: 'break_in_legacy',
                          label: 'Break-In Selfie Proof',
                          time: rec.breakInVerifiedAt ? rec.breakInVerifiedAt.slice(11, 16) : undefined,
                          proof: rec.breakInProofId
                            ? proofModalState.breakProofsById[rec.breakInProofId] ?? null
                            : null,
                          fallbackIso: rec.breakInVerifiedAt,
                          verifiedFlag: rec.breakInFaceVerified,
                        },
                        {
                          key: 'break_out_legacy',
                          label: 'Break-Out Selfie Proof',
                          time: rec.breakOutVerifiedAt ? rec.breakOutVerifiedAt.slice(11, 16) : undefined,
                          proof: rec.breakOutProofId
                            ? proofModalState.breakProofsById[rec.breakOutProofId] ?? null
                            : null,
                          fallbackIso: rec.breakOutVerifiedAt,
                          verifiedFlag: rec.breakOutFaceVerified,
                        }
                      );
                    }

                    slots.push({
                      key: 'clock_out',
                      label: 'Clock-Out Selfie Proof',
                      time: rec.clockOutTime,
                      proof: proofModalState.clockOutProof,
                      storageUrl: rec.clockOutSelfieUrl,
                      uploadedAtIso: rec.clockOutSelfieUploadedAt,
                      expiresAtIso: rec.clockOutSelfieExpiresAt,
                      fallbackIso: rec.clockOutVerifiedAt,
                      verifiedFlag: rec.clockOutFaceVerified,
                    });

                    return slots.map((slot) => {
                      const slotExpired =
                        (slot.key === 'clock_in' && rec.selfieExpired === true) ||
                        isSelfieExpiredByTimestamp({
                          uploadedAtIso: slot.uploadedAtIso,
                          expiresAtIso: slot.expiresAtIso,
                          fallbackIso: slot.fallbackIso || slot.proof?.capturedAt,
                        });
                      const candidateUrl =
                        slot.storageUrl && !failedSelfieUrls[slot.storageUrl]
                          ? slot.storageUrl
                          : slot.proof?.selfieDataUrl || '';
                      const displayUrl = slotExpired ? '' : candidateUrl;
                      const slotExpiryText = formatSelfieExpiryRemaining({
                        uploadedAtIso: slot.uploadedAtIso,
                        expiresAtIso: slot.expiresAtIso,
                        fallbackIso: slot.fallbackIso || slot.proof?.capturedAt,
                      });
                      const isVerified = Boolean(slot.proof?.verified || slot.verifiedFlag);

                      return (
                        <div
                          key={slot.key}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {slot.label}
                            </span>
                            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                              {slot.time || 'Pending'}
                            </span>
                          </div>
                          {displayUrl ? (
                            <>
                              <img
                                src={displayUrl}
                                alt={slot.label}
                                referrerPolicy="no-referrer"
                                onError={() => {
                                  if (slot.storageUrl) {
                                    setFailedSelfieUrls((prev) => ({
                                      ...prev,
                                      [slot.storageUrl!]: true,
                                    }));
                                  }
                                }}
                                className="aspect-[4/3] w-full rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                              />
                              <div className="text-[11px] space-y-0.5 text-slate-600 dark:text-slate-300">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <p className="font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                                    Verified
                                    {slot.proof
                                      ? ` · ${slot.proof.confidence}% match · ${
                                          slot.proof.method === 'first_enrollment'
                                            ? 'First Enrollment'
                                            : 'Enrolled Match'
                                        }`
                                      : ''}
                                  </p>
                                  {slotExpiryText && (
                                    <span className="text-[10px] text-slate-400">
                                      {slotExpiryText}
                                    </span>
                                  )}
                                </div>
                                {slot.proof && typeof slot.proof.distanceMeters === 'number' && (
                                  <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    GPS: {formatDistanceMeters(slot.proof.distanceMeters)} from office
                                    {typeof slot.proof.geofenceRadiusMeters === 'number'
                                      ? ` (limit ${slot.proof.geofenceRadiusMeters}m)`
                                      : ''}
                                  </p>
                                )}
                                {slot.proof?.reason && (
                                  <p className="text-slate-500 dark:text-slate-400">
                                    {slot.proof.reason}
                                  </p>
                                )}
                              </div>
                            </>
                          ) : isVerified && slotExpired ? (
                            <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-center">
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200">
                                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                Verified · Expired
                              </span>
                              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                                Photo auto-deleted after 24 hours. Attendance timestamps, GPS status &amp; payroll hours remain permanently intact.
                              </p>
                              {slot.proof && typeof slot.proof.distanceMeters === 'number' && (
                                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  GPS: {formatDistanceMeters(slot.proof.distanceMeters)} from office
                                  {typeof slot.proof.geofenceRadiusMeters === 'number'
                                    ? ` (limit ${slot.proof.geofenceRadiusMeters}m)`
                                    : ''}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-400">
                              Not captured yet
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Live Facial Recognition Modal */}
      {userProfile && (
        <FaceVerificationModal
          open={Boolean(faceModalAction)}
          actionType={faceModalAction ?? 'clock_in'}
          companyId={companyId}
          target={activeClockTarget}
          actor={userProfile}
          preloadedProfile={targetFaceProfile}
          activeSession={todaySession}
          onClose={() => setFaceModalAction(null)}
          onVerified={handleFaceVerifiedAction}
          onOutOfZoneSubmitted={() => {
            showToast({
              variant: 'success',
              title: 'Out-of-Zone Clock-Out requested',
              description: 'Submitted with live selfie & GPS proof for Admin approval.',
            });
            setActiveTab('corrections');
          }}
        />
      )}
    </div>
  );
}
