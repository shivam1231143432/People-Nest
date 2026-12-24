import type { FirestoreCompanySettings } from '../services/hrmsFirestore';

export const DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS = 200;

export interface GpsCoordinates {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}

export type GeofenceEvaluationStatus =
  | 'within_zone'
  | 'outside_zone'
  | 'office_not_configured'
  | 'location_error'
  | 'disabled';

export interface GeofenceCheckResult {
  status: GeofenceEvaluationStatus;
  allowedToOpenCamera: boolean;
  radiusMeters: number;
  distanceMeters?: number;
  accuracyMeters?: number;
  userLatitude?: number;
  userLongitude?: number;
  officeLatitude?: number;
  officeLongitude?: number;
  message: string;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusMeters = 6_371_000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

export function formatDistanceMeters(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(2)} km`;
  }
  return `${safe} m`;
}

export function parseLatLngInput(
  raw: string
): { latitude: number; longitude: number } | null {
  const parts = raw
    .trim()
    .split(/[\s,;]+/)
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n));
  if (parts.length !== 2) return null;
  const [latitude, longitude] = parts;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return null;
  }
  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
  };
}

export function getCurrentGpsPosition(timeoutMs = 12_000): Promise<GpsCoordinates> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(
        new Error(
          'GPS geolocation is not supported in this browser. Enable location or enter Office coordinates manually.'
        )
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          const lower = (err.message || '').toLowerCase();
          if (lower.includes('permissions policy') || lower.includes('disabled in this document')) {
            reject(
              new Error(
                'Location is blocked by the preview frame Permissions Policy. Reload the page after enabling geolocation, open the app URL in a new tab, or enter Office Lat/Lng manually.'
              )
            );
            return;
          }
          reject(
            new Error(
              'Location permission was denied. Click the lock/tune icon in your browser address bar → Location → Allow (and ensure Windows/macOS Location Services is On), or enter Office Lat/Lng manually.'
            )
          );
          return;
        }
        if (err.code === err.POSITION_UNAVAILABLE) {
          reject(
            new Error(
              'GPS position is unavailable. Turn on device location services and retry, or enter Office Lat/Lng manually.'
            )
          );
          return;
        }
        if (err.code === err.TIMEOUT) {
          reject(
            new Error(
              'Location check timed out. Move near a window or retry GPS check.'
            )
          );
          return;
        }
        reject(new Error(err.message || 'Unable to verify GPS location.'));
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      }
    );
  });
}

export type GeofenceVibrationEvent =
  | 'zone_enter'
  | 'clock_in'
  | 'clock_out'
  | 'break_in'
  | 'break_out'
  | 'camera_unlocked';

export const GEOFENCE_VIBRATION_PATTERNS: Record<GeofenceVibrationEvent, number[]> = {
  zone_enter: [260, 110, 260, 110, 360],
  clock_in: [200, 90, 280],
  clock_out: [240, 100, 240, 100, 320],
  break_in: [180, 90, 180],
  break_out: [180, 90, 250],
  camera_unlocked: [120, 60, 160],
};

export const PROXIMITY_VIBRATION_STORAGE_KEY = 'peoplenest_geofence_vibration_enabled';

export function isPhoneVibrationSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function isProximityVibrationEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(PROXIMITY_VIBRATION_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setProximityVibrationEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROXIMITY_VIBRATION_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage restriction errors
  }
}

export function triggerPhoneVibration(
  event: GeofenceVibrationEvent = 'zone_enter',
  force = false
): boolean {
  if (!force && !isProximityVibrationEnabled()) return false;
  if (!isPhoneVibrationSupported()) return false;
  try {
    return Boolean(navigator.vibrate(GEOFENCE_VIBRATION_PATTERNS[event]));
  } catch {
    return false;
  }
}

export function playProximityChime(force = false): void {
  if (!force && !isProximityVibrationEnabled()) return;
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.14);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Browser autoplay policy may block audio before interaction
  }
}

export async function evaluateOfficeGeofence(
  settings: FirestoreCompanySettings | null
): Promise<GeofenceCheckResult> {
  const radiusMeters =
    typeof settings?.officeGeofenceRadiusMeters === 'number' &&
    settings.officeGeofenceRadiusMeters >= 50
      ? Math.round(settings.officeGeofenceRadiusMeters)
      : DEFAULT_OFFICE_GEOFENCE_RADIUS_METERS;

  if (settings && settings.enforceOfficeGeofence === false) {
    return {
      status: 'disabled',
      allowedToOpenCamera: true,
      radiusMeters,
      message: 'Office geofence restriction is disabled in HR policy settings.',
    };
  }

  const officeLat = settings?.officeLatitude;
  const officeLng = settings?.officeLongitude;
  const hasOfficeCoords =
    typeof officeLat === 'number' &&
    !Number.isNaN(officeLat) &&
    typeof officeLng === 'number' &&
    !Number.isNaN(officeLng);

  if (!hasOfficeCoords) {
    return {
      status: 'office_not_configured',
      allowedToOpenCamera: false,
      radiusMeters,
      message: `Office GPS coordinates are not set yet. Camera remains locked until an HR Admin or Super Admin configures the ${radiusMeters}m office area.`,
    };
  }

  try {
    const pos = await getCurrentGpsPosition();
    const distanceMeters = Math.round(
      calculateDistanceMeters(pos.latitude, pos.longitude, officeLat, officeLng)
    );

    if (distanceMeters <= radiusMeters) {
      return {
        status: 'within_zone',
        allowedToOpenCamera: true,
        radiusMeters,
        distanceMeters,
        accuracyMeters: pos.accuracyMeters,
        userLatitude: pos.latitude,
        userLongitude: pos.longitude,
        officeLatitude: officeLat,
        officeLongitude: officeLng,
        message: `Inside ${radiusMeters}m office area (${formatDistanceMeters(
          distanceMeters
        )} from office · ±${pos.accuracyMeters}m GPS). Camera unlocked.`,
      };
    }

    return {
      status: 'outside_zone',
      allowedToOpenCamera: false,
      radiusMeters,
      distanceMeters,
      accuracyMeters: pos.accuracyMeters,
      userLatitude: pos.latitude,
      userLongitude: pos.longitude,
      officeLatitude: officeLat,
      officeLongitude: officeLng,
      message: `You are ${formatDistanceMeters(
        distanceMeters
      )} from the office (limit: ${radiusMeters} m). Camera only opens inside the ${radiusMeters}m office area.`,
    };
  } catch (err) {
    return {
      status: 'location_error',
      allowedToOpenCamera: false,
      radiusMeters,
      officeLatitude: officeLat,
      officeLongitude: officeLng,
      message:
        err instanceof Error
          ? err.message
          : 'Unable to determine your GPS distance from the office.',
    };
  }
}
