import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BellOff, Coffee, MapPin, ScanFace, Vibrate, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { DEFAULT_COMPANY_ID } from '../../services/hrmsFirestore';
import { VerifiedAttendanceBiometricProof } from '../../services/faceVerificationFirestore';
import {
  BREAK_LABEL_OPTIONS,
  clockInEmployee,
  clockOutEmployee,
  endAttendanceBreak,
  FirestoreAttendanceRecord,
  FirestoreShiftAssignment,
  getCurrentHHMM,
  getEffectiveBreakLogs,
  getTodayIsoDate,
  MAX_DAILY_BREAKS,
  resolveEmployeeShiftSchedule,
  resolveSelfEmployeeIdentity,
  startAttendanceBreak,
} from '../../services/timeAttendanceFirestore';
import { FirestoreDepartment, FirestoreEmployee } from '../../services/workforceFirestore';
import {
  calculateDistanceMeters,
  DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS,
  formatDistanceMeters,
  isPhoneVibrationSupported,
  isProximityVibrationEnabled,
  playProximityChime,
  setProximityVibrationEnabled,
  triggerPhoneVibration,
} from '../../utils/geofence';
import { Button } from '../ui/Button';
import { FaceVerificationActionType, FaceVerificationModal } from './FaceVerificationModal';

interface OfficeProximityMonitorProps {
  employees: FirestoreEmployee[];
  departments: FirestoreDepartment[];
  attendanceRecords: FirestoreAttendanceRecord[];
  shiftAssignments: FirestoreShiftAssignment[];
}

export function OfficeProximityMonitor({
  employees,
  departments,
  attendanceRecords,
  shiftAssignments,
}: OfficeProximityMonitorProps) {
  const { userProfile, company, companySettings } = useAuth();
  const { showToast } = useToast();

  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [withinZone, setWithinZone] = useState(false);
  const [promptVisible, setPromptVisible] = useState(false);
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(() =>
    isProximityVibrationEnabled()
  );
  const [faceAction, setFaceAction] = useState<FaceVerificationActionType | null>(null);
  const [selectedBreakLabel, setSelectedBreakLabel] = useState<string>(BREAK_LABEL_OPTIONS[0]);
  const [busy, setBusy] = useState(false);

  const wasInsideZoneRef = useRef(false);
  const latestSelfStateRef = useRef<{
    hasRecord: boolean;
    clockedOut: boolean;
    onBreak: boolean;
  }>({ hasRecord: false, clockedOut: false, onBreak: false });

  const selfIdentity = useMemo(
    () =>
      userProfile
        ? resolveSelfEmployeeIdentity(userProfile, employees, departments)
        : null,
    [userProfile, employees, departments]
  );

  const todayIso = getTodayIsoDate();
  const todaySelfRecord = useMemo(() => {
    if (!selfIdentity) return undefined;
    return attendanceRecords.find(
      (r) => r.employeeId === selfIdentity.id && r.workDate === todayIso
    );
  }, [attendanceRecords, selfIdentity, todayIso]);

  useEffect(() => {
    latestSelfStateRef.current = {
      hasRecord: Boolean(todaySelfRecord),
      clockedOut: Boolean(todaySelfRecord?.clockOutTime),
      onBreak: todaySelfRecord?.status === 'on_break',
    };
  }, [todaySelfRecord]);

  useEffect(() => {
    const syncPreference = () => {
      setVibrationEnabled(isProximityVibrationEnabled());
    };
    window.addEventListener('peoplenest:proximity-preference-changed', syncPreference);
    return () => {
      window.removeEventListener('peoplenest:proximity-preference-changed', syncPreference);
    };
  }, []);

  const radiusMeters =
    typeof companySettings?.officeGeofenceRadiusMeters === 'number' &&
    companySettings.officeGeofenceRadiusMeters >= 50
      ? Math.round(companySettings.officeGeofenceRadiusMeters)
      : DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS;
  const officeLat = companySettings?.officeLatitude;
  const officeLng = companySettings?.officeLongitude;
  const geofenceActive =
    companySettings?.enforceOfficeGeofence !== false &&
    typeof officeLat === 'number' &&
    !Number.isNaN(officeLat) &&
    typeof officeLng === 'number' &&
    !Number.isNaN(officeLng);

  useEffect(() => {
    if (
      !userProfile ||
      !geofenceActive ||
      typeof officeLat !== 'number' ||
      typeof officeLng !== 'number' ||
      typeof navigator === 'undefined' ||
      !navigator.geolocation
    ) {
      wasInsideZoneRef.current = false;
      setWithinZone(false);
      setDistanceMeters(null);
      setPromptVisible(false);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const dist = Math.round(
          calculateDistanceMeters(
            pos.coords.latitude,
            pos.coords.longitude,
            officeLat,
            officeLng
          )
        );
        setDistanceMeters(dist);

        const isInside = dist <= radiusMeters;
        setWithinZone(isInside);

        if (isInside && !wasInsideZoneRef.current) {
          wasInsideZoneRef.current = true;
          const state = latestSelfStateRef.current;

          const vibrationEvent = !state.hasRecord
            ? 'clock_in'
            : state.clockedOut
            ? 'zone_enter'
            : state.onBreak
            ? 'break_out'
            : 'break_in';

          if (isProximityVibrationEnabled()) {
            triggerPhoneVibration(vibrationEvent);
            playProximityChime();
          }

          if (!state.clockedOut) {
            setPromptVisible(true);
          }

          const readyLabel = !state.hasRecord
            ? 'Ready for Face Clock-In.'
            : state.clockedOut
            ? 'Today’s shift is already completed.'
            : state.onBreak
            ? 'Ready for Face Break-Out or Clock-Out.'
            : 'Ready for Face Break-In or Clock-Out.';

          showToast({
            variant: 'info',
            title: `Entered ${radiusMeters}m office area (${formatDistanceMeters(dist)})`,
            description: `${readyLabel} Camera unlocked.`,
          });
        } else if (dist > radiusMeters + 25 && wasInsideZoneRef.current) {
          wasInsideZoneRef.current = false;
          setPromptVisible(false);
        }
      },
      () => {
        // Ignore silent watch errors; FaceVerificationModal shows explicit diagnostics on tap
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10_000,
        timeout: 15_000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [userProfile, geofenceActive, officeLat, officeLng, radiusMeters, showToast]);

  if (!userProfile || !selfIdentity) return null;

  const companyId = userProfile.companyId || DEFAULT_COMPANY_ID;
  const clockedOut = Boolean(todaySelfRecord?.clockOutTime);
  const onBreak = todaySelfRecord?.status === 'on_break';
  const todayBreaks = todaySelfRecord ? getEffectiveBreakLogs(todaySelfRecord) : [];

  const handleTriggerAction = (action: FaceVerificationActionType) => {
    if (action === 'clock_in' || action === 'clock_out' || action === 'break_in' || action === 'break_out') {
      triggerPhoneVibration(action);
    }
    setFaceAction(action);
  };

  const handleToggleVibration = () => {
    const next = !vibrationEnabled;
    setProximityVibrationEnabled(next);
    setVibrationEnabled(next);
    window.dispatchEvent(new Event('peoplenest:proximity-preference-changed'));
    if (next) {
      triggerPhoneVibration('zone_enter', true);
    }
    showToast({
      variant: 'info',
      title: next ? '200m arrival vibration enabled' : '200m arrival vibration muted',
      description: next
        ? isPhoneVibrationSupported()
          ? 'Your phone will vibrate when entering the office area for Clock-In, Break-In, Break-Out, or Clock-Out.'
          : 'Sound/visual proximity alert active (browser vibration hardware not exposed on this device).'
        : 'Proximity vibration alerts paused on this device.',
    });
  };

  const handleVerified = async (proof: VerifiedAttendanceBiometricProof) => {
    if (!faceAction) return;
    setBusy(true);
    try {
      if (faceAction === 'clock_in') {
        const schedule = resolveEmployeeShiftSchedule(
          selfIdentity,
          shiftAssignments,
          company
        );
        await clockInEmployee({
          companyId,
          target: selfIdentity,
          schedule,
          lateGraceMinutes: companySettings?.lateGraceMinutes ?? 15,
          actor: userProfile,
          faceVerification: proof,
        });
        showToast({
          variant: 'success',
          title: 'Clocked in · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match.`,
        });
      } else if (faceAction === 'break_in' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        const nextNum = getEffectiveBreakLogs(todaySelfRecord).length + 1;
        await startAttendanceBreak(
          companyId,
          todaySelfRecord,
          userProfile,
          proof,
          selectedBreakLabel
        );
        showToast({
          variant: 'info',
          title: `${selectedBreakLabel} (#${nextNum}) started · Face Verified`,
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match.`,
        });
      } else if (faceAction === 'break_out' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        await endAttendanceBreak(companyId, todaySelfRecord, userProfile, proof);
        showToast({
          variant: 'info',
          title: 'Break ended · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match.`,
        });
      } else if (faceAction === 'clock_out' && todaySelfRecord && !todaySelfRecord.clockOutTime) {
        await clockOutEmployee(
          companyId,
          todaySelfRecord,
          companySettings,
          userProfile,
          proof
        );
        showToast({
          variant: 'success',
          title: 'Clocked out · Face Verified',
          description: `${getCurrentHHMM()} · ${proof.confidence}% biometric match.`,
        });
      }
      setFaceAction(null);
      setPromptVisible(false);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Attendance action failed',
        description: err instanceof Error ? err.message : 'Unable to record attendance.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {promptVisible && withinZone && !clockedOut && !faceAction && (
        <aside
          aria-label="200m office proximity attendance prompt"
          className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-4 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                <Vibrate className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <span>Inside {radiusMeters}m Office Area</span>
                  {distanceMeters !== null && (
                    <span className="font-mono text-[11px] font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                      ({formatDistanceMeters(distanceMeters)})
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {!todaySelfRecord
                    ? 'Camera unlocked. Verify your face to Clock In.'
                    : onBreak
                    ? 'Break active. Verify your face to Break Out or Clock Out.'
                    : 'Shift active. Verify your face for Break In or Clock Out.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPromptVisible(false)}
              aria-label="Dismiss proximity prompt"
              className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!todaySelfRecord ? (
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                leftIcon={<ScanFace className="h-3.5 w-3.5" />}
                onClick={() => handleTriggerAction('clock_in')}
              >
                Face Clock In
              </Button>
            ) : (
              <>
                {!onBreak && todayBreaks.length < MAX_DAILY_BREAKS && (
                  <select
                    aria-label="Proximity break type"
                    value={selectedBreakLabel}
                    onChange={(e) => setSelectedBreakLabel(e.target.value)}
                    disabled={busy}
                    className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 text-[11px] font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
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
                  disabled={busy || (!onBreak && todayBreaks.length >= MAX_DAILY_BREAKS)}
                  leftIcon={<Coffee className="h-3.5 w-3.5" />}
                  onClick={() => handleTriggerAction(onBreak ? 'break_out' : 'break_in')}
                >
                  {onBreak
                    ? `Face Break Out${todayBreaks.length > 1 ? ` #${todayBreaks.length}` : ''}`
                    : todayBreaks.length >= MAX_DAILY_BREAKS
                    ? `Max ${MAX_DAILY_BREAKS} Breaks`
                    : todayBreaks.length > 0
                    ? `Face Break In #${todayBreaks.length + 1}`
                    : 'Face Break In'}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  leftIcon={<ScanFace className="h-3.5 w-3.5" />}
                  onClick={() => handleTriggerAction('clock_out')}
                >
                  Face Clock Out
                </Button>
              </>
            )}

            <button
              type="button"
              onClick={handleToggleVibration}
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              {vibrationEnabled ? (
                <>
                  <BellOff className="h-3 w-3" />
                  <span>Mute buzz</span>
                </>
              ) : (
                <>
                  <MapPin className="h-3 w-3" />
                  <span>Enable buzz</span>
                </>
              )}
            </button>
          </div>
        </aside>
      )}

      <FaceVerificationModal
        open={Boolean(faceAction)}
        actionType={faceAction ?? 'clock_in'}
        companyId={companyId}
        target={selfIdentity}
        actor={userProfile}
        activeSession={todaySelfRecord}
        onClose={() => setFaceAction(null)}
        onVerified={handleVerified}
        onOutOfZoneSubmitted={() => {
          setFaceAction(null);
          setPromptVisible(false);
        }}
      />
    </>
  );
}
