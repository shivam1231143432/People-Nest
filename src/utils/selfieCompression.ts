export const SELFIE_RETENTION_MS = 24 * 60 * 60 * 1000;
const TARGET_MIN_BYTES = 100 * 1024;
const TARGET_MAX_BYTES = 200 * 1024;
const FIRESTORE_SAFE_MAX_DATA_URL_LEN = 110_000;

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = dataUrl.trim().match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  } catch {
    return null;
  }
}

/**
 * Compresses a live webcam video frame via HTML5 canvas into a JPEG data URL
 * targeting the 100 KB - 200 KB range for Supabase Storage archival.
 */
export function compressSelfieToStorageJpeg(
  video: HTMLVideoElement
): { dataUrl: string; sizeBytes: number; sizeKb: number } {
  const srcW = Math.max(1, video.videoWidth || 640);
  const srcH = Math.max(1, video.videoHeight || 480);
  const aspect = srcH / srcW;

  const candidateWidths = [1280, 1024, 860, 720, 640];
  let bestUrl = '';
  let bestBytes = 0;

  for (const rawW of candidateWidths) {
    const targetW = Math.min(rawW, Math.max(srcW, 640));
    const targetH = Math.max(360, Math.round(targetW * aspect));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.drawImage(video, 0, 0, targetW, targetH);

    // Search quality descending until <= 200 KB, preferring 100 KB - 200 KB
    for (let q = 0.92; q >= 0.46; q -= 0.06) {
      const url = canvas.toDataURL('image/jpeg', Math.round(q * 100) / 100);
      const bytes = estimateDataUrlBytes(url);
      if (bytes >= TARGET_MIN_BYTES && bytes <= TARGET_MAX_BYTES) {
        return {
          dataUrl: url,
          sizeBytes: bytes,
          sizeKb: Math.round((bytes / 1024) * 10) / 10,
        };
      }
      if (!bestUrl || (bytes <= TARGET_MAX_BYTES && bytes > bestBytes)) {
        bestUrl = url;
        bestBytes = bytes;
      } else if (bestBytes > TARGET_MAX_BYTES && bytes < bestBytes) {
        bestUrl = url;
        bestBytes = bytes;
      }
    }
    if (bestBytes >= TARGET_MIN_BYTES && bestBytes <= TARGET_MAX_BYTES) {
      break;
    }
  }

  return {
    dataUrl: bestUrl,
    sizeBytes: bestBytes,
    sizeKb: Math.round((bestBytes / 1024) * 10) / 10,
  };
}

/**
 * Produces a compact JPEG frame safe for Firestore selfie_proofs / face_profiles
 * documents (under the 120,000-character security rule limit).
 */
export function compressSelfieForFirestore(
  video: HTMLVideoElement
): string {
  const targetWidth = 360;
  const aspect = video.videoHeight / Math.max(1, video.videoWidth);
  const targetHeight = Math.max(240, Math.round(targetWidth * aspect));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

  let dataUrl = canvas.toDataURL('image/jpeg', 0.78);
  let quality = 0.72;
  while (dataUrl.length > FIRESTORE_SAFE_MAX_DATA_URL_LEN && quality >= 0.4) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    quality -= 0.08;
  }
  return dataUrl;
}

export function isSelfieExpiredByTimestamp(params: {
  uploadedAtIso?: string | null;
  expiresAtIso?: string | null;
  fallbackIso?: string | null;
  nowMs?: number;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  if (params.expiresAtIso) {
    const exp = Date.parse(params.expiresAtIso);
    if (!Number.isNaN(exp)) return nowMs >= exp;
  }
  const refIso = params.uploadedAtIso || params.fallbackIso;
  if (refIso) {
    const captured = Date.parse(refIso);
    if (!Number.isNaN(captured)) return nowMs - captured >= SELFIE_RETENTION_MS;
  }
  return false;
}

export function formatSelfieExpiryRemaining(params: {
  uploadedAtIso?: string | null;
  expiresAtIso?: string | null;
  fallbackIso?: string | null;
}): string | null {
  let expiryMs: number | null = null;
  if (params.expiresAtIso) {
    const parsed = Date.parse(params.expiresAtIso);
    if (!Number.isNaN(parsed)) expiryMs = parsed;
  } else {
    const refIso = params.uploadedAtIso || params.fallbackIso;
    if (refIso) {
      const parsed = Date.parse(refIso);
      if (!Number.isNaN(parsed)) expiryMs = parsed + SELFIE_RETENTION_MS;
    }
  }
  if (expiryMs === null) return null;
  const remainingMs = expiryMs - Date.now();
  if (remainingMs <= 0) return 'Expired';
  const totalMins = Math.ceil(remainingMs / 60000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hrs > 0 ? `Expires in ${hrs}h ${mins}m` : `Expires in ${mins}m`;
}
