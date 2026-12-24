import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): { projectId: string; databaseId: string } {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    return {
      projectId: String(parsed.projectId || '').trim(),
      databaseId: String(parsed.firestoreDatabaseId || '(default)').trim(),
    };
  } catch {
    return { projectId: '', databaseId: '(default)' };
  }
}

const { projectId: FIREBASE_PROJECT_ID, databaseId: FIREBASE_DATABASE_ID } = loadFirebaseConfig();
const BOOTSTRAP_OWNER_EMAIL = 'shivamsingh64616161@gmail.com';
const GOOGLE_SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const res = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase token certificates (${res.status}).`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  rawToken: string;
}

async function verifyFirebaseBearerToken(authHeader: string | undefined): Promise<VerifiedFirebaseUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Authentication required. Please sign in to verify your identity.');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new Error('Invalid authentication token format.');
  }

  const [headerB64, payloadB64, signatureB64] = segments;
  const headerJson = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (headerJson.alg !== 'RS256' || !headerJson.kid) {
    throw new Error('Unsupported authentication token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Your session token has expired. Please refresh and sign in again.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issue timestamp.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid user subject claim.');
  }
  if (FIREBASE_PROJECT_ID) {
    if (payload.aud !== FIREBASE_PROJECT_ID) {
      throw new Error('Token audience does not match this workspace.');
    }
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      throw new Error('Token issuer does not match Firebase Auth.');
    }
  }
  if (payload.email_verified !== true) {
    throw new Error('Verified email authentication is required.');
  }

  const certs = await fetchFirebasePublicCerts();
  const certPem = certs[headerJson.kid];
  if (!certPem) {
    throw new Error('Unable to match signing key for authentication token.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!signatureValid) {
    throw new Error('Authentication token signature verification failed.');
  }

  return {
    uid: payload.sub,
    email: String(payload.email || ''),
    emailVerified: Boolean(payload.email_verified),
    rawToken: token,
  };
}

async function assertAdminOrHrRole(
  user: VerifiedFirebaseUser
): Promise<{ role: string; companyId: string }> {
  if (user.email.toLowerCase() === BOOTSTRAP_OWNER_EMAIL) {
    return { role: 'SUPER_ADMIN', companyId: 'peoplenest-hq' };
  }
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration unavailable.');
  }
  const dbName = FIREBASE_DATABASE_ID || '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(dbName)}/documents/users/${encodeURIComponent(user.uid)}`;
  const res = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${user.rawToken}` },
  });
  if (!res.ok) {
    throw new Error('Only Super Admin or HR Admin users can manage database synchronization.');
  }
  const json = (await res.json()) as {
    fields?: {
      role?: { stringValue?: string };
      companyId?: { stringValue?: string };
      status?: { stringValue?: string };
    };
  };
  const role = json.fields?.role?.stringValue || '';
  const companyId = json.fields?.companyId?.stringValue || '';
  const status = json.fields?.status?.stringValue || 'active';
  if (status !== 'active' || (role !== 'SUPER_ADMIN' && role !== 'HR_ADMIN')) {
    throw new Error('Super Admin or HR Admin role is required for database synchronization.');
  }
  return { role, companyId };
}

async function assertSuperAdminRole(
  user: VerifiedFirebaseUser
): Promise<{ role: string; companyId: string; displayName: string }> {
  if (user.email.toLowerCase() === BOOTSTRAP_OWNER_EMAIL) {
    return { role: 'SUPER_ADMIN', companyId: 'peoplenest-hq', displayName: user.email };
  }
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration unavailable.');
  }
  const dbName = FIREBASE_DATABASE_ID || '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(dbName)}/documents/users/${encodeURIComponent(user.uid)}`;
  const res = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${user.rawToken}` },
  });
  if (!res.ok) {
    throw new Error('Only Super Admin users can manage pre-approved user access.');
  }
  const json = (await res.json()) as {
    fields?: {
      role?: { stringValue?: string };
      companyId?: { stringValue?: string };
      status?: { stringValue?: string };
      displayName?: { stringValue?: string };
    };
  };
  const role = json.fields?.role?.stringValue || '';
  const companyId = json.fields?.companyId?.stringValue || '';
  const status = json.fields?.status?.stringValue || 'active';
  const displayName = json.fields?.displayName?.stringValue || user.email;
  if (status !== 'active' || role !== 'SUPER_ADMIN') {
    throw new Error('Super Admin role is required to manage pre-approved user access.');
  }
  return { role, companyId, displayName };
}

const VALID_USER_ROLES = new Set(['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER', 'EMPLOYEE']);
const VALID_PREAPPROVED_STATUSES = new Set(['active', 'invited']);
const EMAIL_REGEX = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/i;

function isMissingPreapprovedTableError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return (
    lower.includes('pn_preapproved_users') &&
    (lower.includes('does not exist') ||
      lower.includes('could not find the table') ||
      lower.includes('schema cache'))
  );
}

function getSupabaseServerConfig(): {
  client: SupabaseClient | null;
  projectHost: string | null;
} {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const rawKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (
    !rawUrl ||
    !rawKey ||
    rawUrl === 'MY_SUPABASE_PROJECT_URL' ||
    rawKey === 'MY_SUPABASE_SERVICE_ROLE_KEY'
  ) {
    return { client: null, projectHost: null };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { client: null, projectHost: null };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { client: null, projectHost: null };
  }
  const client = createClient(parsedUrl.origin, rawKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { client, projectHost: parsedUrl.host };
}

const ATTENDANCE_SELFIE_BUCKET = 'attendance-selfies';
const SELFIE_RETENTION_MS = 24 * 60 * 60 * 1000;
const SELFIE_SIGNED_URL_TTL_SECONDS = 86400;
const MAX_SELFIE_UPLOAD_BYTES = 512 * 1024;
let ensuredSelfieBucketForHost: string | null = null;

function isSelfieTimestampExpired(isoValue: unknown, nowMs = Date.now()): boolean {
  if (typeof isoValue !== 'string' || !isoValue.trim()) return false;
  const parsed = Date.parse(isoValue);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed >= SELFIE_RETENTION_MS;
}

async function resolveAuthenticatedUserCompany(
  user: VerifiedFirebaseUser
): Promise<{ role: string; companyId: string }> {
  if (user.email.toLowerCase() === BOOTSTRAP_OWNER_EMAIL) {
    return { role: 'SUPER_ADMIN', companyId: 'peoplenest-hq' };
  }
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration unavailable.');
  }
  const dbName = FIREBASE_DATABASE_ID || '(default)';
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(dbName)}/documents/users/${encodeURIComponent(user.uid)}`;
  const res = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${user.rawToken}` },
  });
  if (!res.ok) {
    throw new Error('Unable to verify your workspace membership.');
  }
  const json = (await res.json()) as {
    fields?: {
      role?: { stringValue?: string };
      companyId?: { stringValue?: string };
      status?: { stringValue?: string };
    };
  };
  const status = json.fields?.status?.stringValue || 'active';
  if (status !== 'active') {
    throw new Error('Your workspace account is inactive.');
  }
  return {
    role: json.fields?.role?.stringValue || 'EMPLOYEE',
    companyId: json.fields?.companyId?.stringValue || '',
  };
}

async function ensureAttendanceSelfieBucket(
  supabase: SupabaseClient,
  projectHost: string | null
): Promise<void> {
  if (projectHost && ensuredSelfieBucketForHost === projectHost) return;
  const { data: existing, error: getErr } = await supabase.storage.getBucket(
    ATTENDANCE_SELFIE_BUCKET
  );
  if (!getErr && existing) {
    ensuredSelfieBucketForHost = projectHost;
    return;
  }
  const { error: createErr } = await supabase.storage.createBucket(ATTENDANCE_SELFIE_BUCKET, {
    public: false,
    fileSizeLimit: MAX_SELFIE_UPLOAD_BYTES,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  });
  if (
    createErr &&
    !createErr.message.toLowerCase().includes('already exists') &&
    !createErr.message.toLowerCase().includes('duplicate')
  ) {
    throw new Error(`Unable to initialize selfie storage bucket: ${createErr.message}`);
  }
  ensuredSelfieBucketForHost = projectHost;
}

async function cleanupExpiredAttendanceSelfies(
  supabase: SupabaseClient,
  companyId: string
): Promise<{ deletedFiles: number; clearedRows: number }> {
  const cutoffIso = new Date(Date.now() - SELFIE_RETENTION_MS).toISOString();
  let deletedFiles = 0;
  let clearedRows = 0;

  try {
    const { data: expiredInRows } = await supabase
      .from('pn_attendance_records')
      .select('id, selfie_storage_path, payload')
      .eq('company_id', companyId)
      .not('selfie_url', 'is', null)
      .lt('selfie_uploaded_at', cutoffIso)
      .limit(200);

    if (Array.isArray(expiredInRows) && expiredInRows.length > 0) {
      const pathsToDelete = expiredInRows
        .map((r) => (typeof r.selfie_storage_path === 'string' ? r.selfie_storage_path : ''))
        .filter((p) => p.length > 0);
      if (pathsToDelete.length > 0) {
        const { error: rmErr } = await supabase.storage
          .from(ATTENDANCE_SELFIE_BUCKET)
          .remove(pathsToDelete);
        if (!rmErr) deletedFiles += pathsToDelete.length;
      }
      for (const row of expiredInRows) {
        const nextPayload =
          row.payload && typeof row.payload === 'object'
            ? { ...(row.payload as Record<string, unknown>) }
            : {};
        delete nextPayload.selfieUrl;
        delete nextPayload.selfieStoragePath;
        await supabase
          .from('pn_attendance_records')
          .update({
            selfie_url: null,
            selfie_storage_path: null,
            payload: nextPayload,
          })
          .eq('id', row.id);
        clearedRows += 1;
      }
    }

    const { data: expiredOutRows } = await supabase
      .from('pn_attendance_records')
      .select('id, clock_out_selfie_storage_path, payload')
      .eq('company_id', companyId)
      .not('clock_out_selfie_url', 'is', null)
      .lt('clock_out_selfie_uploaded_at', cutoffIso)
      .limit(200);

    if (Array.isArray(expiredOutRows) && expiredOutRows.length > 0) {
      const pathsToDelete = expiredOutRows
        .map((r) =>
          typeof r.clock_out_selfie_storage_path === 'string' ? r.clock_out_selfie_storage_path : ''
        )
        .filter((p) => p.length > 0);
      if (pathsToDelete.length > 0) {
        const { error: rmErr } = await supabase.storage
          .from(ATTENDANCE_SELFIE_BUCKET)
          .remove(pathsToDelete);
        if (!rmErr) deletedFiles += pathsToDelete.length;
      }
      for (const row of expiredOutRows) {
        const nextPayload =
          row.payload && typeof row.payload === 'object'
            ? { ...(row.payload as Record<string, unknown>) }
            : {};
        delete nextPayload.clockOutSelfieUrl;
        delete nextPayload.clockOutSelfieStoragePath;
        await supabase
          .from('pn_attendance_records')
          .update({
            clock_out_selfie_url: null,
            clock_out_selfie_storage_path: null,
            payload: nextPayload,
          })
          .eq('id', row.id);
        clearedRows += 1;
      }
    }
  } catch {
    // Non-fatal fallback if selfie columns haven't been added via SQL migration yet.
  }

  return { deletedFiles, clearedRows };
}

const SUPABASE_SYNC_TABLES = [
  'pn_companies',
  'pn_departments',
  'pn_designations',
  'pn_employees',
  'pn_attendance_records',
  'pn_attendance_corrections',
  'pn_timesheets',
  'pn_leave_types',
  'pn_leave_requests',
  'pn_holidays',
  'pn_salary_structures',
  'pn_payroll_runs',
  'pn_payslips',
  'pn_salary_advances',
  'pn_expense_claims',
  'pn_performance_goals',
  'pn_performance_reviews',
  'pn_hr_letters',
] as const;

function safeNum(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function safeStr(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  return String(val);
}

function sanitizeSyncPayload(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > 2048) {
      return '[image-omitted-for-sql-sync]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSyncPayload(item));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number') {
      return new Date(obj.seconds * 1000).toISOString();
    }
    if (typeof obj._seconds === 'number' && typeof obj._nanoseconds === 'number') {
      return new Date(obj._seconds * 1000).toISOString();
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = sanitizeSyncPayload(v);
    }
    return clean;
  }
  return value;
}

async function upsertTableInChunks(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[]
): Promise<number> {
  const validRows = rows.filter((r) => typeof r.id === 'string' && r.id.trim().length > 0);
  if (validRows.length === 0) return 0;
  const chunkSize = 200;
  for (let i = 0; i < validRows.length; i += chunkSize) {
    const slice = validRows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).upsert(slice, { onConflict: 'id' });
    if (error) {
      throw new Error(`${table}: ${error.message}`);
    }
  }
  return validRows.length;
}

function parseImageDataUrl(dataUrl: unknown): { mimeType: string; data: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const base64Data = match[2];
  if (base64Data.length < 200 || base64Data.length > 3_000_000) {
    return null;
  }
  return { mimeType, data: base64Data };
}

interface FaceVerificationModelOutput {
  faceDetected: boolean;
  singlePerson: boolean;
  livenessOk: boolean;
  isMatch: boolean;
  confidence: number;
  reason: string;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/supabase/schema', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseBearerToken(req.headers.authorization);
      await assertAdminOrHrRole(user);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    try {
      const sqlPath = path.resolve(__dirname, 'supabase', 'schema.sql');
      const sql = fs.readFileSync(sqlPath, 'utf8');
      res.json({ sql });
    } catch {
      res.status(500).json({ error: 'Unable to read supabase/schema.sql on server.' });
    }
  });

  app.get('/api/supabase/status', async (req: Request, res: Response) => {
    try {
      const user = await verifyFirebaseBearerToken(req.headers.authorization);
      await assertAdminOrHrRole(user);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase, projectHost } = getSupabaseServerConfig();
    if (!supabase) {
      res.json({
        configured: false,
        projectHost: null,
        tablesReady: false,
        rowCounts: {},
        message:
          'Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets to connect your Supabase project.',
      });
      return;
    }

    const rowCounts: Record<string, number> = {};
    let tablesReady = true;
    let firstError = '';

    for (const table of SUPABASE_SYNC_TABLES) {
      const { count, error } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true });
      if (error) {
        tablesReady = false;
        if (!firstError) firstError = error.message;
        rowCounts[table] = 0;
      } else {
        rowCounts[table] = count ?? 0;
      }
    }

    const { count: empDocCount, error: empDocErr } = await supabase
      .from('pn_employee_documents')
      .select('id', { count: 'exact', head: true });
    if (!empDocErr) {
      rowCounts.pn_employee_documents = empDocCount ?? 0;
    }

    const { count: preapprovedCount, error: preapprovedErr } = await supabase
      .from('pn_preapproved_users')
      .select('id', { count: 'exact', head: true });
    if (!preapprovedErr) {
      rowCounts.pn_preapproved_users = preapprovedCount ?? 0;
    }

    res.json({
      configured: true,
      projectHost,
      tablesReady,
      rowCounts,
      ...(firstError
        ? {
            message: `Supabase connected (${projectHost}), but schema setup is incomplete: ${firstError}`,
          }
        : {}),
    });
  });

  app.post('/api/supabase/sync', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertAdminOrHrRole(userAuth);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({
        error:
          'Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets first.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const companyId = String(body.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      actorMeta.companyId &&
      actorMeta.companyId !== companyId
    ) {
      res.status(403).json({ error: 'Cross-tenant Supabase sync is not permitted.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const asArray = (val: unknown): Record<string, unknown>[] =>
      Array.isArray(val) ? (val.filter((item) => item && typeof item === 'object') as Record<string, unknown>[]) : [];

    try {
      const tables: Record<string, number> = {};

      const companyObj =
        body.company && typeof body.company === 'object'
          ? (body.company as Record<string, unknown>)
          : null;
      tables.pn_companies = await upsertTableInChunks(
        supabase,
        'pn_companies',
        companyObj
          ? [
              {
                id: String(companyObj.id || companyId),
                name: String(companyObj.name || 'PeopleNest'),
                address: String(companyObj.address || ''),
                payroll_currency: String(companyObj.payrollCurrency || 'INR'),
                office_start_time: String(companyObj.officeStartTime || '09:30'),
                office_end_time: String(companyObj.officeEndTime || '18:30'),
                payload: sanitizeSyncPayload(companyObj),
                updated_at: nowIso,
              },
            ]
          : []
      );

      tables.pn_departments = await upsertTableInChunks(
        supabase,
        'pn_departments',
        asArray(body.departments).map((d) => ({
          id: String(d.id || ''),
          company_id: companyId,
          code: String(d.code || ''),
          name: String(d.name || ''),
          manager_name: String(d.managerName || ''),
          status: String(d.status || 'active'),
          payload: sanitizeSyncPayload(d),
          updated_at: nowIso,
        }))
      );

      tables.pn_designations = await upsertTableInChunks(
        supabase,
        'pn_designations',
        asArray(body.designations).map((d) => ({
          id: String(d.id || ''),
          company_id: companyId,
          code: String(d.code || ''),
          title: String(d.title || ''),
          department_id: String(d.departmentId || ''),
          level: String(d.level || ''),
          status: String(d.status || 'active'),
          payload: sanitizeSyncPayload(d),
          updated_at: nowIso,
        }))
      );

      tables.pn_employees = await upsertTableInChunks(
        supabase,
        'pn_employees',
        asArray(body.employees).map((e) => ({
          id: String(e.id || ''),
          company_id: companyId,
          employee_code: String(e.employeeCode || ''),
          full_name: String(e.fullName || ''),
          department_id: String(e.departmentId || ''),
          department_name: String(e.departmentName || ''),
          designation_id: String(e.designationId || ''),
          designation_title: String(e.designationTitle || ''),
          employment_type: String(e.employmentType || ''),
          employment_status: String(e.employmentStatus || 'active'),
          joining_date: String(e.joiningDate || ''),
          work_location: String(e.workLocation || ''),
          linked_uid: String(e.linkedUid || ''),
          payload: sanitizeSyncPayload(e),
          updated_at: nowIso,
        }))
      );

      const selfieCleanup = await cleanupExpiredAttendanceSelfies(supabase, companyId);

      const attendanceSyncRows = asArray(body.attendanceRecords).map((r) => {
        const inUploadedIso = safeStr(r.selfieUploadedAt) || safeStr(r.clockInVerifiedAt);
        const outUploadedIso = safeStr(r.clockOutSelfieUploadedAt) || safeStr(r.clockOutVerifiedAt);
        const inExpired = isSelfieTimestampExpired(inUploadedIso);
        const outExpired = isSelfieTimestampExpired(outUploadedIso);
        const cleanInUrl = inExpired ? null : safeStr(r.selfieUrl) || null;
        const cleanInPath = inExpired ? null : safeStr(r.selfieStoragePath) || null;
        const cleanOutUrl = outExpired ? null : safeStr(r.clockOutSelfieUrl) || null;
        const cleanOutPath = outExpired ? null : safeStr(r.clockOutSelfieStoragePath) || null;

        const cleanRecord = { ...(sanitizeSyncPayload(r) as Record<string, unknown>) };
        if (inExpired) {
          delete cleanRecord.selfieUrl;
          delete cleanRecord.selfieStoragePath;
          cleanRecord.selfieExpired = true;
        }
        if (outExpired) {
          delete cleanRecord.clockOutSelfieUrl;
          delete cleanRecord.clockOutSelfieStoragePath;
        }

        return {
          id: safeStr(r.id),
          company_id: companyId,
          employee_id: safeStr(r.employeeId),
          employee_code: safeStr(r.employeeCode),
          employee_name: safeStr(r.employeeName),
          department_name: safeStr(r.departmentName),
          work_date: safeStr(r.workDate),
          clock_in_time: safeStr(r.clockInTime),
          clock_out_time: safeStr(r.clockOutTime),
          break_duration_minutes: Math.round(safeNum(r.breakDurationMinutes)),
          total_working_minutes: Math.round(safeNum(r.totalWorkingMinutes)),
          overtime_minutes: Math.round(safeNum(r.overtimeMinutes)),
          late_minutes: Math.round(safeNum(r.lateMinutes)),
          status: safeStr(r.status, 'present'),
          auto_closed: Boolean(r.autoClosed),
          hr_review_required: Boolean(r.hrReviewRequired),
          selfie_url: cleanInUrl,
          clock_out_selfie_url: cleanOutUrl,
          selfie_storage_path: cleanInPath,
          clock_out_selfie_storage_path: cleanOutPath,
          selfie_uploaded_at: safeStr(r.selfieUploadedAt) || null,
          clock_out_selfie_uploaded_at: safeStr(r.clockOutSelfieUploadedAt) || null,
          payload: cleanRecord,
          updated_at: nowIso,
        };
      });

      try {
        tables.pn_attendance_records = await upsertTableInChunks(
          supabase,
          'pn_attendance_records',
          attendanceSyncRows
        );
      } catch (attErr) {
        const attMsg = attErr instanceof Error ? attErr.message : String(attErr);
        const missingSelfieCols =
          attMsg.includes('selfie_url') ||
          attMsg.includes('selfie_storage_path') ||
          attMsg.includes('selfie_uploaded_at') ||
          attMsg.includes('column') && attMsg.includes('selfie');
        if (!missingSelfieCols) throw attErr;
        const legacyRows = attendanceSyncRows.map((row) => {
          const rest: Record<string, unknown> = { ...row };
          delete rest.selfie_url;
          delete rest.clock_out_selfie_url;
          delete rest.selfie_storage_path;
          delete rest.clock_out_selfie_storage_path;
          delete rest.selfie_uploaded_at;
          delete rest.clock_out_selfie_uploaded_at;
          return rest;
        });
        tables.pn_attendance_records = await upsertTableInChunks(
          supabase,
          'pn_attendance_records',
          legacyRows
        );
      }
      void selfieCleanup;

      tables.pn_attendance_corrections = await upsertTableInChunks(
        supabase,
        'pn_attendance_corrections',
        asArray(body.attendanceCorrections).map((c) => ({
          id: safeStr(c.id),
          company_id: companyId,
          attendance_record_id: safeStr(c.attendanceRecordId),
          employee_id: safeStr(c.employeeId),
          employee_name: safeStr(c.employeeName),
          work_date: safeStr(c.workDate),
          request_type: safeStr(c.requestType, 'standard'),
          requested_clock_in: safeStr(c.requestedClockIn),
          requested_clock_out: safeStr(c.requestedClockOut),
          approved_clock_out: safeStr(c.approvedClockOut),
          status: safeStr(c.status, 'pending'),
          reason: safeStr(c.reason),
          payload: sanitizeSyncPayload(c),
          updated_at: nowIso,
        }))
      );

      tables.pn_timesheets = await upsertTableInChunks(
        supabase,
        'pn_timesheets',
        asArray(body.timesheets).map((t) => ({
          id: safeStr(t.id),
          company_id: companyId,
          employee_id: safeStr(t.employeeId),
          employee_name: safeStr(t.employeeName),
          work_date: safeStr(t.workDate),
          project_name: safeStr(t.projectName),
          task_title: safeStr(t.taskTitle),
          hours_worked: safeNum(t.hoursWorked),
          billable: Boolean(t.billable),
          status: safeStr(t.status, 'draft'),
          payload: sanitizeSyncPayload(t),
          updated_at: nowIso,
        }))
      );

      tables.pn_leave_types = await upsertTableInChunks(
        supabase,
        'pn_leave_types',
        asArray(body.leaveTypes).map((lt) => ({
          id: safeStr(lt.id),
          company_id: companyId,
          code: safeStr(lt.code),
          name: safeStr(lt.name),
          annual_quota: safeNum(lt.annualQuota),
          paid: Boolean(lt.paid),
          status: safeStr(lt.status, 'active'),
          payload: sanitizeSyncPayload(lt),
          updated_at: nowIso,
        }))
      );

      tables.pn_leave_requests = await upsertTableInChunks(
        supabase,
        'pn_leave_requests',
        asArray(body.leaveRequests).map((lr) => ({
          id: safeStr(lr.id),
          company_id: companyId,
          employee_id: safeStr(lr.employeeId),
          employee_name: safeStr(lr.employeeName),
          department_name: safeStr(lr.departmentName),
          leave_type_name: safeStr(lr.leaveTypeName),
          start_date: safeStr(lr.startDate),
          end_date: safeStr(lr.endDate),
          total_days: safeNum(lr.totalDays),
          status: safeStr(lr.status, 'pending_manager'),
          payload: sanitizeSyncPayload(lr),
          updated_at: nowIso,
        }))
      );

      tables.pn_holidays = await upsertTableInChunks(
        supabase,
        'pn_holidays',
        asArray(body.holidays).map((h) => ({
          id: safeStr(h.id),
          company_id: companyId,
          name: safeStr(h.name),
          holiday_date: safeStr(h.date),
          type: safeStr(h.type, 'public'),
          location: safeStr(h.location),
          payload: sanitizeSyncPayload(h),
          updated_at: nowIso,
        }))
      );

      tables.pn_salary_structures = await upsertTableInChunks(
        supabase,
        'pn_salary_structures',
        asArray(body.salaryStructures).map((s) => ({
          id: safeStr(s.id),
          company_id: companyId,
          code: safeStr(s.code),
          name: safeStr(s.name),
          status: safeStr(s.status, 'active'),
          payload: sanitizeSyncPayload(s),
          updated_at: nowIso,
        }))
      );

      tables.pn_payroll_runs = await upsertTableInChunks(
        supabase,
        'pn_payroll_runs',
        asArray(body.payrollRuns).map((pr) => ({
          id: safeStr(pr.id),
          company_id: companyId,
          month_key: safeStr(pr.monthKey),
          pay_period_label: safeStr(pr.payPeriodLabel),
          status: safeStr(pr.status, 'draft'),
          employee_count: Math.round(safeNum(pr.employeeCount)),
          total_gross: safeNum(pr.totalGross),
          total_deductions: safeNum(pr.totalDeductions),
          total_net_pay: safeNum(pr.totalNetPay),
          payload: sanitizeSyncPayload(pr),
          updated_at: nowIso,
        }))
      );

      tables.pn_payslips = await upsertTableInChunks(
        supabase,
        'pn_payslips',
        asArray(body.payslips).map((ps) => ({
          id: safeStr(ps.id),
          company_id: companyId,
          payroll_run_id: safeStr(ps.payrollRunId),
          month_key: safeStr(ps.monthKey),
          employee_id: safeStr(ps.employeeId),
          employee_code: safeStr(ps.employeeCode),
          employee_name: safeStr(ps.employeeName),
          currency: safeStr(ps.currency, 'INR'),
          gross_pay: safeNum(ps.grossPay),
          total_deductions: safeNum(ps.totalDeductions),
          net_pay: safeNum(ps.netPay),
          status: safeStr(ps.status, 'finalized'),
          payload: sanitizeSyncPayload(ps),
          updated_at: nowIso,
        }))
      );

      tables.pn_salary_advances = await upsertTableInChunks(
        supabase,
        'pn_salary_advances',
        asArray(body.salaryAdvances).map((sa) => ({
          id: safeStr(sa.id),
          company_id: companyId,
          employee_id: safeStr(sa.employeeId),
          employee_name: safeStr(sa.employeeName),
          amount: safeNum(sa.amount),
          advance_date: safeStr(sa.advanceDate),
          repayment_month_key: safeStr(sa.repaymentMonthKey),
          status: safeStr(sa.status, 'pending'),
          payload: sanitizeSyncPayload(sa),
          updated_at: nowIso,
        }))
      );

      tables.pn_expense_claims = await upsertTableInChunks(
        supabase,
        'pn_expense_claims',
        asArray(body.expenseClaims).map((ec) => ({
          id: safeStr(ec.id),
          company_id: companyId,
          employee_id: safeStr(ec.employeeId),
          employee_name: safeStr(ec.employeeName),
          title: safeStr(ec.title),
          category: safeStr(ec.category),
          amount: safeNum(ec.amount),
          currency: safeStr(ec.currency, 'INR'),
          expense_date: safeStr(ec.expenseDate),
          status: safeStr(ec.status, 'pending_manager'),
          payload: sanitizeSyncPayload(ec),
          updated_at: nowIso,
        }))
      );

      tables.pn_performance_goals = await upsertTableInChunks(
        supabase,
        'pn_performance_goals',
        asArray(body.performanceGoals).map((pg) => ({
          id: safeStr(pg.id),
          company_id: companyId,
          employee_id: safeStr(pg.employeeId),
          employee_name: safeStr(pg.employeeName),
          title: safeStr(pg.title),
          cycle_label: safeStr(pg.cycleLabel),
          progress_pct: safeNum(pg.progressPct),
          status: safeStr(pg.status, 'on_track'),
          payload: sanitizeSyncPayload(pg),
          updated_at: nowIso,
        }))
      );

      tables.pn_performance_reviews = await upsertTableInChunks(
        supabase,
        'pn_performance_reviews',
        asArray(body.performanceReviews).map((pr) => ({
          id: safeStr(pr.id),
          company_id: companyId,
          employee_id: safeStr(pr.employeeId),
          employee_name: safeStr(pr.employeeName),
          cycle_label: safeStr(pr.cycleLabel),
          final_rating: safeNum(pr.finalRating),
          status: safeStr(pr.status, 'draft'),
          payload: sanitizeSyncPayload(pr),
          updated_at: nowIso,
        }))
      );

      tables.pn_hr_letters = await upsertTableInChunks(
        supabase,
        'pn_hr_letters',
        asArray(body.hrLetters).map((hl) => ({
          id: safeStr(hl.id),
          company_id: companyId,
          employee_id: safeStr(hl.employeeId),
          employee_name: safeStr(hl.employeeName),
          letter_type: safeStr(hl.letterType),
          reference_number: safeStr(hl.referenceNumber),
          issue_date: safeStr(hl.issueDate),
          payload: sanitizeSyncPayload(hl),
          updated_at: nowIso,
        }))
      );

      try {
        tables.pn_employee_documents = await upsertTableInChunks(
          supabase,
          'pn_employee_documents',
          asArray(body.employeeDocuments).map((ed) => ({
            id: safeStr(ed.id),
            company_id: companyId,
            employee_id: safeStr(ed.employeeId),
            employee_code: safeStr(ed.employeeCode),
            employee_name: safeStr(ed.employeeName),
            department_name: safeStr(ed.departmentName),
            title: safeStr(ed.title),
            category: safeStr(ed.category),
            file_name: safeStr(ed.fileName),
            file_mime_type: safeStr(ed.fileMimeType),
            file_size_kb: safeNum(ed.fileSizeKb),
            storage_type: safeStr(ed.storageType),
            storage_provider: safeStr(ed.storageProvider),
            document_url: safeStr(ed.documentUrl),
            issue_date: safeStr(ed.issueDate),
            expiry_date: safeStr(ed.expiryDate),
            status: safeStr(ed.status, 'active'),
            payload: sanitizeSyncPayload(ed),
            updated_at: nowIso,
          }))
        );
      } catch (docSyncErr) {
        const docMsg = docSyncErr instanceof Error ? docSyncErr.message : String(docSyncErr);
        const missingDocTable =
          docMsg.includes('does not exist') ||
          docMsg.includes('Could not find the table') ||
          docMsg.includes('42P01');
        if (!missingDocTable) {
          throw docSyncErr;
        }
      }

      const totalRows = Object.values(tables).reduce((sum, count) => sum + count, 0);
      res.json({
        syncedAtIso: nowIso,
        totalRows,
        tables,
      });
    } catch (syncErr) {
      const msg = syncErr instanceof Error ? syncErr.message : String(syncErr);
      const isMissingTable =
        msg.includes('does not exist') || msg.includes('Could not find the table') || msg.includes('42P01');
      res.status(isMissingTable ? 422 : 502).json({
        error: isMissingTable
          ? `Supabase tables are not initialized yet (${msg}). Download and run supabase/schema.sql in your Supabase SQL Editor first.`
          : `Supabase synchronization failed: ${msg}`,
      });
    }
  });

  app.post('/api/attendance/upload-selfie', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let memberMeta: { role: string; companyId: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      memberMeta = await resolveAuthenticatedUserCompany(userAuth);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase, projectHost } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({
        error:
          'Supabase Storage is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as {
      companyId?: unknown;
      employeeCode?: unknown;
      workDate?: unknown;
      actionType?: unknown;
      selfieDataUrl?: unknown;
    };

    const requestedCompanyId = String(body.companyId || memberMeta.companyId || 'peoplenest-hq')
      .replace(/[^A-Za-z0-9\-_]/g, '')
      .slice(0, 64);
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      memberMeta.companyId &&
      requestedCompanyId &&
      memberMeta.companyId !== requestedCompanyId
    ) {
      res.status(403).json({ error: 'Cross-tenant selfie upload is not permitted.' });
      return;
    }

    const actionType =
      body.actionType === 'clock_in' ||
      body.actionType === 'clock_out' ||
      body.actionType === 'break_in' ||
      body.actionType === 'break_out'
        ? body.actionType
        : null;
    if (!actionType) {
      res.status(400).json({ error: 'Invalid attendance selfie action type.' });
      return;
    }

    const parsedImage = parseImageDataUrl(body.selfieDataUrl);
    if (!parsedImage) {
      res.status(400).json({ error: 'A valid JPEG/PNG/WEBP selfie image is required.' });
      return;
    }

    const buffer = Buffer.from(parsedImage.data, 'base64');
    if (buffer.length < 1024 || buffer.length > MAX_SELFIE_UPLOAD_BYTES) {
      res.status(400).json({
        error: `Selfie image size (${Math.round(buffer.length / 1024)} KB) must be between 1 KB and 512 KB.`,
      });
      return;
    }

    const safeEmployeeCode =
      String(body.employeeCode || 'EMP')
        .replace(/[^A-Za-z0-9\-_]/g, '')
        .slice(0, 32) || 'EMP';
    const rawDate = String(body.workDate || '');
    const workDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : new Date().toISOString().slice(0, 10);
    const ext =
      parsedImage.mimeType === 'image/png'
        ? 'png'
        : parsedImage.mimeType === 'image/webp'
        ? 'webp'
        : 'jpg';
    const storagePath = `${requestedCompanyId}/${workDate}/${safeEmployeeCode}_${actionType}_${crypto
      .randomBytes(6)
      .toString('hex')}.${ext}`;

    try {
      await ensureAttendanceSelfieBucket(supabase, projectHost);
      const { error: uploadErr } = await supabase.storage
        .from(ATTENDANCE_SELFIE_BUCKET)
        .upload(storagePath, buffer, {
          contentType: parsedImage.mimeType,
          upsert: false,
          cacheControl: '86400',
        });
      if (uploadErr) {
        throw new Error(uploadErr.message);
      }

      const { data: signedData, error: signErr } = await supabase.storage
        .from(ATTENDANCE_SELFIE_BUCKET)
        .createSignedUrl(storagePath, SELFIE_SIGNED_URL_TTL_SECONDS);
      if (signErr || !signedData?.signedUrl) {
        throw new Error(signErr?.message || 'Unable to generate expiring selfie URL.');
      }

      const uploadedAtMs = Date.now();
      const uploadedAtIso = new Date(uploadedAtMs).toISOString();
      const expiresAtIso = new Date(uploadedAtMs + SELFIE_RETENTION_MS).toISOString();

      res.json({
        selfieUrl: signedData.signedUrl,
        storagePath,
        bucket: ATTENDANCE_SELFIE_BUCKET,
        uploadedAtIso,
        expiresAtIso,
        sizeKb: Math.round((buffer.length / 1024) * 10) / 10,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Failed to store attendance selfie: ${msg.slice(0, 180)}` });
    }
  });

  app.post('/api/attendance/cleanup-selfies', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertAdminOrHrRole(userAuth);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase is not configured yet.' });
      return;
    }

    const body = (req.body || {}) as { companyId?: unknown };
    const companyId = String(body.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      actorMeta.companyId &&
      actorMeta.companyId !== companyId
    ) {
      res.status(403).json({ error: 'Cross-tenant selfie cleanup is not permitted.' });
      return;
    }

    const result = await cleanupExpiredAttendanceSelfies(supabase, companyId);
    res.json({
      ok: true,
      ...result,
      cutoffIso: new Date(Date.now() - SELFIE_RETENTION_MS).toISOString(),
    });
  });

  app.get('/api/users/preapproved', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertAdminOrHrRole(userAuth);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({
        error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Secrets.',
      });
      return;
    }

    const requestedCompanyId = String(req.query.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      actorMeta.companyId &&
      actorMeta.companyId !== requestedCompanyId
    ) {
      res.status(403).json({ error: 'Cross-tenant access is not permitted.' });
      return;
    }

    const { data, error } = await supabase
      .from('pn_preapproved_users')
      .select('*')
      .eq('company_id', requestedCompanyId)
      .order('updated_at', { ascending: false });

    if (error) {
      if (isMissingPreapprovedTableError(error.message)) {
        res.status(422).json({
          code: 'TABLE_MISSING',
          error:
            'The pn_preapproved_users table is not created in Supabase yet. Run supabase/preapproved_users.sql in Supabase SQL Editor.',
        });
        return;
      }
      res.status(502).json({ error: `Failed to load pre-approved users: ${error.message}` });
      return;
    }

    res.json({ users: data ?? [] });
  });

  app.post('/api/users/preapproved', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string; displayName: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertSuperAdminRole(userAuth);
    } catch (authErr) {
      res.status(403).json({
        error: authErr instanceof Error ? authErr.message : 'Super Admin access required.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({
        error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Secrets.',
      });
      return;
    }

    const body = (req.body || {}) as {
      companyId?: unknown;
      email?: unknown;
      assignedRole?: unknown;
      linkedEmployeeId?: unknown;
      linkedEmployeeCode?: unknown;
      linkedEmployeeName?: unknown;
      linkedDepartmentName?: unknown;
      status?: unknown;
    };

    const companyId = String(body.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      actorMeta.companyId &&
      actorMeta.companyId !== companyId
    ) {
      res.status(403).json({ error: 'Cross-tenant user pre-approval is not permitted.' });
      return;
    }

    const email = String(body.email || '').trim().toLowerCase();
    if (!email || email.length > 160 || !EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const assignedRole = String(body.assignedRole || '').trim().toUpperCase();
    if (!VALID_USER_ROLES.has(assignedRole)) {
      res.status(400).json({ error: 'Assigned role must be SUPER_ADMIN, HR_ADMIN, MANAGER, or EMPLOYEE.' });
      return;
    }

    const status = String(body.status || 'invited').trim().toLowerCase();
    if (!VALID_PREAPPROVED_STATUSES.has(status)) {
      res.status(400).json({ error: 'Status must be active or invited.' });
      return;
    }

    const linkedEmployeeId = String(body.linkedEmployeeId || '').trim().slice(0, 128) || null;
    const linkedEmployeeCode = String(body.linkedEmployeeCode || '').trim().slice(0, 64) || null;
    const linkedEmployeeName = String(body.linkedEmployeeName || '').trim().slice(0, 120) || null;
    const linkedDepartmentName = String(body.linkedDepartmentName || '').trim().slice(0, 80) || null;

    const nowIso = new Date().toISOString();
    const { data: existingRows, error: lookupErr } = await supabase
      .from('pn_preapproved_users')
      .select('id, claimed_uid, claimed_at, created_at')
      .eq('company_id', companyId)
      .ilike('email', email)
      .limit(1);

    if (lookupErr) {
      if (isMissingPreapprovedTableError(lookupErr.message)) {
        res.status(422).json({
          code: 'TABLE_MISSING',
          error:
            'The pn_preapproved_users table is not created in Supabase yet. Run supabase/preapproved_users.sql in Supabase SQL Editor.',
        });
        return;
      }
      res.status(502).json({ error: `Failed to check existing email: ${lookupErr.message}` });
      return;
    }

    const existing = existingRows?.[0] as
      | { id: string; claimed_uid: string | null; claimed_at: string | null; created_at: string }
      | undefined;

    const rowPayload = {
      id: existing?.id || `pre-${crypto.randomBytes(6).toString('hex')}`,
      company_id: companyId,
      email,
      assigned_role: assignedRole,
      linked_employee_id: linkedEmployeeId,
      linked_employee_code: linkedEmployeeCode,
      linked_employee_name: linkedEmployeeName,
      linked_department_name: linkedDepartmentName,
      status,
      claimed_uid: existing?.claimed_uid ?? null,
      claimed_at: existing?.claimed_at ?? null,
      created_by_uid: userAuth.uid,
      created_by_name: actorMeta.displayName.slice(0, 120),
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    const { data: savedRow, error: saveErr } = await supabase
      .from('pn_preapproved_users')
      .upsert(rowPayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (saveErr) {
      res.status(502).json({ error: `Failed to save pre-approved user: ${saveErr.message}` });
      return;
    }

    res.json({ user: savedRow, updated: Boolean(existing) });
  });

  app.patch('/api/users/preapproved/:id', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string; displayName: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertSuperAdminRole(userAuth);
    } catch (authErr) {
      res.status(403).json({
        error: authErr instanceof Error ? authErr.message : 'Super Admin access required.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase is not configured.' });
      return;
    }

    const recordId = String(req.params.id || '').trim();
    if (!recordId || !/^[a-zA-Z0-9_\-]+$/.test(recordId)) {
      res.status(400).json({ error: 'Invalid pre-approved user ID.' });
      return;
    }

    const body = (req.body || {}) as {
      companyId?: unknown;
      assignedRole?: unknown;
      linkedEmployeeId?: unknown;
      linkedEmployeeCode?: unknown;
      linkedEmployeeName?: unknown;
      linkedDepartmentName?: unknown;
      status?: unknown;
    };

    const companyId = String(body.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (body.assignedRole !== undefined) {
      const assignedRole = String(body.assignedRole || '').trim().toUpperCase();
      if (!VALID_USER_ROLES.has(assignedRole)) {
        res.status(400).json({ error: 'Invalid role value.' });
        return;
      }
      updates.assigned_role = assignedRole;
    }
    if (body.status !== undefined) {
      const status = String(body.status || '').trim().toLowerCase();
      if (!VALID_PREAPPROVED_STATUSES.has(status)) {
        res.status(400).json({ error: 'Status must be active or invited.' });
        return;
      }
      updates.status = status;
    }
    if (body.linkedEmployeeId !== undefined) {
      updates.linked_employee_id = String(body.linkedEmployeeId || '').trim().slice(0, 128) || null;
      updates.linked_employee_code = String(body.linkedEmployeeCode || '').trim().slice(0, 64) || null;
      updates.linked_employee_name = String(body.linkedEmployeeName || '').trim().slice(0, 120) || null;
      updates.linked_department_name = String(body.linkedDepartmentName || '').trim().slice(0, 80) || null;
    }

    const { data: updatedRow, error: updateErr } = await supabase
      .from('pn_preapproved_users')
      .update(updates)
      .eq('id', recordId)
      .eq('company_id', companyId)
      .select('*')
      .single();

    if (updateErr) {
      res.status(502).json({ error: `Failed to update pre-approved user: ${updateErr.message}` });
      return;
    }

    res.json({ user: updatedRow });
  });

  app.delete('/api/users/preapproved/:id', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    let actorMeta: { role: string; companyId: string };
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
      actorMeta = await assertSuperAdminRole(userAuth);
    } catch (authErr) {
      res.status(403).json({
        error: authErr instanceof Error ? authErr.message : 'Super Admin access required.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase is not configured.' });
      return;
    }

    const recordId = String(req.params.id || '').trim();
    if (!recordId || !/^[a-zA-Z0-9_\-]+$/.test(recordId)) {
      res.status(400).json({ error: 'Invalid pre-approved user ID.' });
      return;
    }

    const companyId = String(req.query.companyId || actorMeta.companyId || 'peoplenest-hq').trim();
    if (
      userAuth.email.toLowerCase() !== BOOTSTRAP_OWNER_EMAIL &&
      actorMeta.companyId &&
      actorMeta.companyId !== companyId
    ) {
      res.status(403).json({ error: 'Cross-tenant deletion is not permitted.' });
      return;
    }

    const { data: deletedRows, error: delErr } = await supabase
      .from('pn_preapproved_users')
      .delete()
      .eq('id', recordId)
      .eq('company_id', companyId)
      .select('id, email');

    if (delErr) {
      res.status(502).json({ error: `Failed to delete pre-approved user: ${delErr.message}` });
      return;
    }

    res.json({ ok: true, deleted: deletedRows?.[0] ?? null });
  });

  app.post('/api/auth/claim-preapproved', async (req: Request, res: Response) => {
    let userAuth: VerifiedFirebaseUser;
    try {
      userAuth = await verifyFirebaseBearerToken(req.headers.authorization);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const { client: supabase } = getSupabaseServerConfig();
    if (!supabase) {
      res.json({ matched: false, entry: null, supabaseConfigured: false });
      return;
    }

    const emailLower = userAuth.email.trim().toLowerCase();
    if (!emailLower) {
      res.json({ matched: false, entry: null, supabaseConfigured: true });
      return;
    }

    const { data: rows, error: findErr } = await supabase
      .from('pn_preapproved_users')
      .select('*')
      .ilike('email', emailLower)
      .order('updated_at', { ascending: false })
      .limit(1);

    if (findErr) {
      if (isMissingPreapprovedTableError(findErr.message)) {
        res.json({ matched: false, entry: null, tableMissing: true });
        return;
      }
      res.status(502).json({ error: `Pre-approval lookup failed: ${findErr.message}` });
      return;
    }

    const entry = rows?.[0] as
      | {
          id: string;
          company_id: string;
          email: string;
          assigned_role: string;
          linked_employee_id: string | null;
          linked_employee_code: string | null;
          linked_employee_name: string | null;
          linked_department_name: string | null;
          status: string;
          claimed_uid: string | null;
          claimed_at: string | null;
        }
      | undefined;

    if (!entry) {
      res.json({ matched: false, entry: null });
      return;
    }

    // Prevent another UID from claiming an entry already bound to a different Firebase user
    if (entry.claimed_uid && entry.claimed_uid !== userAuth.uid) {
      res.status(409).json({
        error: 'This pre-approved email is already linked to a different account.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    let finalEntry = entry;
    if (entry.status !== 'active' || !entry.claimed_uid) {
      const { data: claimed, error: claimErr } = await supabase
        .from('pn_preapproved_users')
        .update({
          status: 'active',
          claimed_uid: userAuth.uid,
          claimed_at: entry.claimed_at || nowIso,
          updated_at: nowIso,
        })
        .eq('id', entry.id)
        .select('*')
        .single();
      if (!claimErr && claimed) {
        finalEntry = claimed;
      }
    }

    res.json({ matched: true, entry: finalEntry });
  });

  app.post('/api/attendance/verify-face', async (req: Request, res: Response) => {
    try {
      await verifyFirebaseBearerToken(req.headers.authorization);
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Unauthorized request.',
      });
      return;
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error:
          'Facial recognition requires GEMINI_API_KEY to be configured in Settings > Secrets on the server.',
      });
      return;
    }

    const body = (req.body || {}) as {
      mode?: unknown;
      actionType?: unknown;
      employeeName?: unknown;
      employeeCode?: unknown;
      selfieDataUrl?: unknown;
      referenceDataUrl?: unknown;
    };

    const mode = body.mode === 'enroll' ? 'enroll' : body.mode === 'verify' ? 'verify' : null;
    const actionType =
      body.actionType === 'clock_in' ||
      body.actionType === 'clock_out' ||
      body.actionType === 'break_in' ||
      body.actionType === 'break_out' ||
      body.actionType === 'enroll'
        ? body.actionType
        : null;

    if (!mode || !actionType) {
      res.status(400).json({ error: 'Invalid facial verification mode or action type.' });
      return;
    }

    const selfieImage = parseImageDataUrl(body.selfieDataUrl);
    if (!selfieImage) {
      res.status(400).json({
        error: 'A valid live camera selfie image (JPEG/PNG/WEBP) is required.',
      });
      return;
    }

    const referenceImage = body.referenceDataUrl
      ? parseImageDataUrl(body.referenceDataUrl)
      : null;

    if (mode === 'verify' && !referenceImage) {
      res.status(400).json({
        error: 'Enrolled reference facial image is missing for biometric comparison.',
      });
      return;
    }

    const safeEmployeeName = String(body.employeeName || 'Employee')
      .replace(/[^\w\s.\-']/g, '')
      .trim()
      .slice(0, 80);
    const safeEmployeeCode = String(body.employeeCode || 'EMP')
      .replace(/[^A-Za-z0-9\-_]/g, '')
      .trim()
      .slice(0, 32);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction =
      mode === 'enroll'
        ? [
            'You are a strict enterprise attendance biometric enrollment verifier.',
            'Inspect the single submitted webcam photo carefully.',
            'Requirements to pass enrollment (isMatch = true):',
            '1. faceDetected: There must be a clear, well-lit, front-facing real human face.',
            '2. singlePerson: Exactly ONE person is visible in the frame (no extra faces/bystanders).',
            '3. livenessOk: The image must look like a real live person facing a webcam, NOT a photo of a phone/laptop screen, printed paper photo, dark/blank frame, hand covering the face, mask covering facial identity, or cartoon/avatar.',
            'Set isMatch = (faceDetected && singlePerson && livenessOk).',
            'Return confidence from 0 to 100 and a short, clear user-facing reason.',
          ].join(' ')
        : [
            'You are a strict enterprise biometric facial recognition verifier for employee time clock attendance.',
            'Image 1 is the ENROLLED REFERENCE PHOTO of the employee. Image 2 is the LIVE CLOCK-IN/CLOCK-OUT SELFIE.',
            'Inspect Image 2 and compare facial structure, eyes, nose, jawline, eyebrows, and proportions against Image 1.',
            'Account gracefully for normal lighting/hair/glasses/angle variations, but REJECT if Image 2 is clearly a different person.',
            'Requirements to pass verification (isMatch = true):',
            '1. faceDetected: Image 2 clearly shows an unobstructed human face.',
            '2. singlePerson: Image 2 contains exactly ONE face (not empty and not multiple people).',
            '3. livenessOk: Image 2 looks like a live webcam capture of a real person in front of the camera, NOT a photo of another phone/monitor screen, printed picture, dark/covered camera, or mask hiding identity.',
            '4. isMatch: True ONLY if faceDetected, singlePerson, livenessOk are all true AND Image 2 depicts the SAME human individual as Image 1 with high confidence (>= 72).',
            'Return confidence from 0 to 100 and a short, polite, clear reason explaining why verification passed or failed.',
          ].join(' ');

    const parts =
      mode === 'verify' && referenceImage
        ? [
            { text: `Reference Image 1 (Enrolled employee ${safeEmployeeName} / ${safeEmployeeCode}):` },
            { inlineData: { mimeType: referenceImage.mimeType, data: referenceImage.data } },
            { text: `Live Image 2 (${actionType.replace('_', ' ')} selfie):` },
            { inlineData: { mimeType: selfieImage.mimeType, data: selfieImage.data } },
          ]
        : [
            { text: `Enrollment Selfie for employee ${safeEmployeeName} (${safeEmployeeCode}):` },
            { inlineData: { mimeType: selfieImage.mimeType, data: selfieImage.data } },
          ];

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              faceDetected: { type: Type.BOOLEAN },
              singlePerson: { type: Type.BOOLEAN },
              livenessOk: { type: Type.BOOLEAN },
              isMatch: { type: Type.BOOLEAN },
              confidence: { type: Type.INTEGER },
              reason: { type: Type.STRING },
            },
            required: [
              'faceDetected',
              'singlePerson',
              'livenessOk',
              'isMatch',
              'confidence',
              'reason',
            ],
          },
        },
      });

      const rawText = (response.text || '{}').trim();
      const parsed = JSON.parse(rawText) as Partial<FaceVerificationModelOutput>;

      const faceDetected = Boolean(parsed.faceDetected);
      const singlePerson = Boolean(parsed.singlePerson);
      const livenessOk = Boolean(parsed.livenessOk);
      const confidence = Math.min(100, Math.max(0, Math.round(Number(parsed.confidence ?? 0))));
      const minThreshold = mode === 'verify' ? 72 : 70;
      const verified =
        faceDetected &&
        singlePerson &&
        livenessOk &&
        Boolean(parsed.isMatch) &&
        confidence >= minThreshold;

      const reason =
        String(parsed.reason || '').trim().slice(0, 160) ||
        (verified
          ? mode === 'enroll'
            ? `Face profile enrolled (${confidence}% clarity)`
            : `Facial identity matched (${confidence}% confidence)`
          : !faceDetected
          ? 'No clear face detected in camera frame. Please center your face in good lighting.'
          : !singlePerson
          ? 'Multiple faces detected. Only the clocking employee may appear in frame.'
          : !livenessOk
          ? 'Live camera face check failed. Present your face directly without screens or obstructions.'
          : `Facial match below threshold (${confidence}%). Please retake your selfie.`);

      res.json({
        verified,
        faceDetected,
        singlePerson,
        livenessOk,
        confidence,
        reason,
        verificationId: `fver-${crypto.randomBytes(6).toString('hex')}`,
        verifiedAtIso: new Date().toISOString(),
      });
    } catch (aiErr: unknown) {
      const msg = aiErr instanceof Error ? aiErr.message : String(aiErr);
      console.error('Gemini facial verification error:', msg);
      const statusCode =
        msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')
          ? 403
          : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 502;
      res.status(statusCode).json({
        error:
          statusCode === 403
            ? 'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.'
            : statusCode === 429
            ? 'Facial verification service rate limit reached. Please wait a moment and retry.'
            : `Facial verification failed: ${msg.slice(0, 180)}`,
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      if (_req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PeopleNest server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
