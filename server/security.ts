import crypto from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { db, sqlNowUtc } from './db.ts';

const RAW_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
const TOKEN_SECRET = RAW_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_ISSUER = 'klyia-scan-connect';
const PARSED_TTL_HOURS = Number.parseInt(process.env.ADMIN_SESSION_TTL_HOURS || '12', 10);
const SESSION_TTL_HOURS =
  Number.isFinite(PARSED_TTL_HOURS) && PARSED_TTL_HOURS >= 1 && PARSED_TTL_HOURS <= 72
    ? PARSED_TTL_HOURS
    : 12;
const TOKEN_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;

export function getSessionPolicySummary(): {
  ttlHours: number;
  persistentSecretConfigured: boolean;
} {
  return {
    ttlHours: SESSION_TTL_HOURS,
    persistentSecretConfigured: Boolean(RAW_SESSION_SECRET),
  };
}

export interface AdminUserRecord {
  id: number;
  email: string;
  name: string;
  password_hash: string;
  is_active: number;
}

export interface AuthenticatedRequest extends Request {
  adminUser?: {
    id: number;
    email: string;
    name: string;
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function createSessionToken(admin: { id: number; email: string }): string {
  const payload = {
    iss: SESSION_ISSUER,
    sub: admin.id,
    email: admin.email,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): { sub: number; email: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      iss?: string;
      sub: number;
      email: string;
      exp: number;
    };
    if (
      !parsed ||
      parsed.iss !== SESSION_ISSUER ||
      typeof parsed.sub !== 'number' ||
      typeof parsed.email !== 'string' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }

  const admin = await db.queryOne<AdminUserRecord>(
    'SELECT id, email, name, is_active FROM admin_users WHERE id = ?',
    [payload.sub]
  );
  if (
    !admin ||
    Number(admin.is_active) !== 1 ||
    admin.email.toLowerCase() !== payload.email.toLowerCase()
  ) {
    res.status(401).json({ error: 'Admin account disabled or not found' });
    return;
  }

  req.adminUser = {
    id: Number(admin.id),
    email: admin.email,
    name: admin.name,
  };
  next();
}

/**
 * Computes current date string YYYY-MM-DD in Indian Standard Time (UTC+05:30).
 * Ensures campaigns running until 23 December 2026 remain active until 23:59:59 IST
 * and automatically show as expired from 24 December 2026 00:00:00 IST onward.
 */
export function getISTDateString(nowMs = Date.now()): string {
  const istMs = nowMs + (5 * 60 + 30) * 60 * 1000;
  const d = new Date(istMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getISTTimestampDisplay(nowMs = Date.now()): string {
  const istMs = nowMs + (5 * 60 + 30) * 60 * 1000;
  const d = new Date(istMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
    d.getUTCMinutes()
  ).padStart(2, '0')} IST`;
}

export function isCampaignExpiredIST(endDate: string, nowMs = Date.now()): boolean {
  const todayIST = getISTDateString(nowMs);
  const normalizedEnd = String(endDate || '2026-12-23').slice(0, 10);
  return todayIST > normalizedEnd;
}

export function getEffectiveCampaignStatus(params: {
  candidateActive: number | boolean;
  campaignStatus: string;
  startDate: string;
  endDate: string;
}): 'active' | 'paused' | 'scheduled' | 'expired' | 'ended' {
  if (isCampaignExpiredIST(params.endDate)) {
    return 'expired';
  }
  if (params.campaignStatus === 'ended') {
    return 'ended';
  }
  if (!Number(params.candidateActive) || params.campaignStatus === 'paused') {
    return 'paused';
  }
  const todayIST = getISTDateString();
  const normalizedStart = String(params.startDate).slice(0, 10);
  if (todayIST < normalizedStart) {
    return 'scheduled';
  }
  return 'active';
}

export function normalizeIndianMobile(raw: string): string | null {
  const digits = String(raw || '').replace(/[\s\-()+]/g, '');
  let normalized = digits;
  if (normalized.length === 12 && normalized.startsWith('91')) {
    normalized = normalized.slice(2);
  } else if (normalized.length === 11 && normalized.startsWith('0')) {
    normalized = normalized.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function maskMobileNumber(mobile: string): string {
  if (!mobile || mobile.length < 10) return '******';
  return `${mobile.slice(0, 2)}XXXX${mobile.slice(-4)}`;
}

export function parseForwardedForIp(header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[header.length - 1] : header;
  if (!raw || typeof raw !== 'string') return null;

  const entries = raw.split(',');
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const match = entries[i].match(/\bfor=("[^"]+"|[^;,\s]+)/i);
    if (!match) continue;
    let candidate = match[1].trim().replace(/^"|"$/g, '');
    if (!candidate || candidate.startsWith('_') || candidate.toLowerCase() === 'unknown') {
      continue;
    }
    if (candidate.startsWith('[')) {
      const endBracket = candidate.indexOf(']');
      if (endBracket !== -1) {
        candidate = candidate.slice(1, endBracket);
      }
    } else if (isIP(candidate) === 0 && /:\d+$/.test(candidate)) {
      candidate = candidate.replace(/:\d+$/, '');
    }
    if (isIP(candidate) !== 0) {
      return candidate;
    }
  }
  return null;
}

export function getClientIp(req: Request): string {
  const trustProxyEnabled = req.app?.get('trust proxy') !== false;
  const expressIp = req.ip && isIP(req.ip) !== 0 ? req.ip : null;
  const socketIp =
    req.socket?.remoteAddress && isIP(req.socket.remoteAddress) !== 0
      ? req.socket.remoteAddress
      : null;

  if (trustProxyEnabled) {
    if (expressIp && socketIp && expressIp !== socketIp) {
      return expressIp.slice(0, 64);
    }
    const forwardedIp = parseForwardedForIp(req.headers.forwarded);
    if (forwardedIp) {
      return forwardedIp.slice(0, 64);
    }
  }

  return (expressIp || socketIp || '127.0.0.1').slice(0, 64);
}

export function createVisitorHash(req: Request): string {
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] || 'unknown').slice(0, 200);
  const dayIST = getISTDateString();
  return crypto.createHash('sha256').update(`${ip}|${ua}|${dayIST}`).digest('hex');
}

export function detectDeviceType(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(ua)) return 'tablet';
  if (/mobile|android|iphone|ipod|opera mini|iemobile/.test(ua)) return 'mobile';
  return 'desktop';
}

export async function logAudit(params: {
  adminUserId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
  req?: Request;
}): Promise<void> {
  try {
    await db.execute(
      `INSERT INTO audit_logs (admin_user_id, action, entity_type, entity_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        params.adminUserId ?? null,
        params.action,
        params.entityType,
        params.entityId != null ? String(params.entityId) : null,
        params.details ? JSON.stringify(params.details) : null,
        params.req ? getClientIp(params.req) : null,
        sqlNowUtc(),
      ]
    );
  } catch (err) {
    console.error('[audit] Failed to write audit log:', err);
  }
}

export function slugifyCandidate(name: string, wardNumber: string): string {
  const cleanName = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cleanWard = wardNumber
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-');
  const combined = [cleanName || 'candidate', cleanWard ? `ward-${cleanWard}` : '']
    .filter(Boolean)
    .join('-');
  return combined.slice(0, 120);
}

export function generateQrUid(): string {
  return `KLY-QR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function generateCouponCode(wardNumber: string): string {
  const cleanWard = wardNumber.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || '00';
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `KLY-W${cleanWard}-${rand}`;
}
