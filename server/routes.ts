import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import QRCode from 'qrcode';
import { db, exportDatabaseBackup, getDialect, sqlNowUtc, testDatabaseConnection, withTransaction } from './db.ts';
import {
  inspectVideoFile,
  optimizeVideoToMp4,
  removeUploadedFileSafe,
  uploadCandidateMedia,
} from './media.ts';
import {
  type AuthenticatedRequest,
  createSessionToken,
  createVisitorHash,
  detectDeviceType,
  generateCouponCode,
  generateQrUid,
  getClientIp,
  getEffectiveCampaignStatus,
  getISTDateString,
  getISTTimestampDisplay,
  hashPassword,
  isCampaignExpiredIST,
  logAudit,
  maskMobileNumber,
  normalizeIndianMobile,
  requireAdmin,
  slugifyCandidate,
  verifyPassword,
} from './security.ts';

function resolvePublicBaseUrl(req: express.Request): string {
  const configured = process.env.PUBLIC_BASE_URL || process.env.APP_URL;
  if (configured && configured.trim() && !configured.includes('MY_APP_URL')) {
    return configured.trim().replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

function getEnvAdminCredentials(): { email: string; password: string } | null {
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const email = (process.env.ADMIN_EMAIL || 'admin@klyiatechnology.com').trim().toLowerCase();
  return { email, password };
}

function constantTimeStringMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

const PRESET_PARTIES = new Set([
  'BJP – Bharatiya Janata Party',
  'Congress – Indian National Congress',
  'Independent',
]);

function resolvePoliticalParty(body: Record<string, unknown> | undefined):
  | { ok: true; value: string | null }
  | { ok: false; error: string } {
  const option = String(body?.political_party_option || '').trim();
  const custom = String(body?.custom_party_name || '').trim();
  const direct = String(body?.political_party || '').trim();

  if (option) {
    if (option === 'Other Party') {
      if (!custom) {
        return { ok: false, error: 'Please enter the Political Party name when Other Party is selected.' };
      }
      return { ok: true, value: custom.slice(0, 160) };
    }
    if (PRESET_PARTIES.has(option)) {
      return { ok: true, value: option };
    }
    return { ok: false, error: 'Invalid Political Party selection.' };
  }

  if (direct) {
    if (direct === 'Other Party') {
      return { ok: false, error: 'Please enter the Political Party name when Other Party is selected.' };
    }
    return { ok: true, value: direct.slice(0, 160) };
  }

  return { ok: true, value: null };
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  const rateLimitKey = (req: express.Request): string => ipKeyGenerator(getClientIp(req));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' },
  });

  const scanLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    message: { error: 'Too many scan requests.' },
  });

  const claimLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKey,
    message: { error: 'Too many coupon claim attempts. Please try again shortly.' },
  });

  // =========================================================================
  // HEALTH CHECK & DATABASE CONNECTIVITY
  // =========================================================================

  router.get('/health', async (_req, res) => {
    const check = await testDatabaseConnection();
    res.status(check.ok ? 200 : 503).json({
      status: check.ok ? 'ok' : 'degraded',
      service: 'Klyia Scan & Connect',
      database: {
        connected: check.ok,
        dialect: check.dialect,
        latencyMs: check.latencyMs,
      },
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/health/db', async (_req, res) => {
    const check = await testDatabaseConnection();
    res.status(check.ok ? 200 : 503).json({
      status: check.ok ? 'connected' : 'disconnected',
      dialect: check.dialect,
      connected: check.ok,
      latencyMs: check.latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  // =========================================================================
  // ADMIN AUTHENTICATION & BOOTSTRAP
  // =========================================================================

  router.get('/admin/auth-status', async (_req, res) => {
    try {
      const envCreds = getEnvAdminCredentials();
      const countRow = await db.queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM admin_users');
      const adminCount = Number(countRow?.total || 0);
      res.json({
        envManaged: Boolean(envCreds),
        needsBootstrap: !envCreds && adminCount === 0,
        istDate: getISTDateString(),
        istTime: getISTTimestampDisplay(),
        dialect: getDialect(),
      });
    } catch (err) {
      console.error('[auth-status]', err);
      res.status(500).json({ error: 'Unable to check authentication status' });
    }
  });

  router.post('/admin/bootstrap', authLimiter, async (req, res) => {
    try {
      const envCreds = getEnvAdminCredentials();
      if (envCreds) {
        res.status(403).json({ error: 'Super Admin credentials are managed via environment secrets.' });
        return;
      }

      const email = String(req.body?.email || '').trim().toLowerCase();
      const name = String(req.body?.name || 'Klyia Super Admin').trim().slice(0, 120);
      const password = String(req.body?.password || '');

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid admin email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const created = await withTransaction(async (tx) => {
        const countRow = await tx.queryOne<{ total: number }>('SELECT COUNT(*) AS total FROM admin_users');
        if (Number(countRow?.total || 0) > 0) {
          return null;
        }
        const now = sqlNowUtc();
        const passwordHash = hashPassword(password);
        const result = await tx.execute(
          `INSERT INTO admin_users (email, name, password_hash, is_active, last_login_at, created_at, updated_at)
           VALUES (?, ?, ?, 1, ?, ?, ?)`,
          [email, name || 'Klyia Super Admin', passwordHash, now, now, now]
        );
        return { id: result.insertId, email, name: name || 'Klyia Super Admin' };
      });

      if (!created) {
        res.status(409).json({ error: 'Super Admin account already exists. Please sign in.' });
        return;
      }

      await logAudit({
        adminUserId: created.id,
        action: 'ADMIN_BOOTSTRAP',
        entityType: 'admin_users',
        entityId: created.id,
        details: { email: created.email },
        req,
      });

      const token = createSessionToken({ id: created.id, email: created.email });
      res.status(201).json({ token, admin: created });
    } catch (err) {
      console.error('[bootstrap]', err);
      res.status(500).json({ error: 'Failed to set up Super Admin account.' });
    }
  });

  router.post('/admin/login', authLimiter, async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const envCreds = getEnvAdminCredentials();
      const now = sqlNowUtc();

      // If envCreds match this email, ensure admin record exists in DB
      if (envCreds && constantTimeStringMatch(email, envCreds.email)) {
        let existing = await db.queryOne<{ id: number; password_hash: string }>(
          'SELECT id, password_hash FROM admin_users WHERE email = ?',
          [envCreds.email]
        );
        if (!existing) {
          const passwordHash = hashPassword(envCreds.password);
          await db.execute(
            `INSERT INTO admin_users (email, name, password_hash, is_active, last_login_at, created_at, updated_at)
             VALUES (?, 'Klyia Super Admin', ?, 1, ?, ?, ?)`,
            [envCreds.email, passwordHash, now, now, now]
          );
        }
      }

      const admin = await db.queryOne<{
        id: number;
        email: string;
        name: string;
        password_hash: string;
        is_active: number;
      }>('SELECT id, email, name, password_hash, is_active FROM admin_users WHERE email = ?', [email]);

      let passwordValid = false;
      if (admin && Number(admin.is_active) === 1 && admin.password_hash) {
        passwordValid = verifyPassword(password, admin.password_hash);
      }

      // Fallback check against envCreds if database password hash verification failed but envCreds match
      if (!passwordValid && envCreds && constantTimeStringMatch(email, envCreds.email) && constantTimeStringMatch(password, envCreds.password)) {
        passwordValid = true;
      }

      if (!admin || Number(admin.is_active) !== 1 || !passwordValid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      await db.execute('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?', [
        now,
        now,
        admin.id,
      ]);

      await logAudit({
        adminUserId: Number(admin.id),
        action: 'ADMIN_LOGIN',
        entityType: 'admin_users',
        entityId: admin.id,
        req,
      });

      const token = createSessionToken({ id: Number(admin.id), email: admin.email });
      res.json({
        token,
        admin: { id: Number(admin.id), email: admin.email, name: admin.name },
      });
    } catch (err) {
      console.error('[login]', err);
      res.status(500).json({ error: 'Login failed due to a server error.' });
    }
  });

  router.post('/admin/reset-password', authLimiter, async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const newPassword = String(req.body?.newPassword || '');
      const resetSecret = String(req.body?.resetSecret || req.body?.adminPassword || '').trim();

      const envCreds = getEnvAdminCredentials();
      const isEnvAuthorized = envCreds && constantTimeStringMatch(email, envCreds.email) && constantTimeStringMatch(resetSecret, envCreds.password);

      if (!isEnvAuthorized) {
        res.status(403).json({ error: 'Unauthorized password reset request. Provide valid admin credentials.' });
        return;
      }

      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters long.' });
        return;
      }

      const admin = await db.queryOne<{ id: number }>('SELECT id FROM admin_users WHERE email = ?', [email]);
      const newHash = hashPassword(newPassword);
      const now = sqlNowUtc();

      if (!admin) {
        await db.execute(
          `INSERT INTO admin_users (email, name, password_hash, is_active, last_login_at, created_at, updated_at)
           VALUES (?, 'Klyia Super Admin', ?, 1, ?, ?, ?)`,
          [email, newHash, now, now, now]
        );
      } else {
        await db.execute('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?', [
          newHash,
          now,
          admin.id,
        ]);
      }

      await logAudit({
        action: 'ADMIN_PASSWORD_RESET',
        entityType: 'admin_users',
        details: { email },
        req,
      });

      res.json({ ok: true, message: 'Super Admin password updated successfully.' });
    } catch (err) {
      console.error('[reset-password]', err);
      res.status(500).json({ error: 'Failed to reset admin password.' });
    }
  });

  router.get('/admin/me', requireAdmin, async (req: AuthenticatedRequest, res) => {
    res.json({
      admin: req.adminUser,
      istDate: getISTDateString(),
      istTime: getISTTimestampDisplay(),
      dialect: getDialect(),
      envManaged: Boolean(getEnvAdminCredentials()),
    });
  });

  router.post('/admin/change-password', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      if (getEnvAdminCredentials()) {
        res.status(400).json({
          error: 'Password is managed by ADMIN_PASSWORD environment variable on this server.',
        });
        return;
      }
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      const admin = await db.queryOne<{ id: number; password_hash: string }>(
        'SELECT id, password_hash FROM admin_users WHERE id = ?',
        [req.adminUser!.id]
      );
      if (!admin || !verifyPassword(currentPassword, admin.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      const newHash = hashPassword(newPassword);
      await db.execute('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        newHash,
        sqlNowUtc(),
        admin.id,
      ]);
      await logAudit({
        adminUserId: admin.id,
        action: 'ADMIN_PASSWORD_CHANGED',
        entityType: 'admin_users',
        entityId: admin.id,
        req,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[change-password]', err);
      res.status(500).json({ error: 'Failed to update password.' });
    }
  });

  // =========================================================================
  // ADMIN OVERVIEW & REPORTS
  // =========================================================================

  router.get('/admin/overview', requireAdmin, async (_req: AuthenticatedRequest, res) => {
    try {
      const candidateCount = await db.queryOne<{ total: number }>(
        'SELECT COUNT(*) AS total FROM candidates'
      );
      const campaigns = await db.query<{
        id: number;
        candidate_id: number;
        candidate_active: number;
        status: string;
        start_date: string;
        end_date: string;
      }>(
        `SELECT camp.id, camp.candidate_id, c.is_active AS candidate_active, camp.status, camp.start_date, camp.end_date
         FROM campaigns camp
         JOIN candidates c ON c.id = camp.candidate_id`
      );

      let activeCampaigns = 0;
      let expiredCampaigns = 0;
      for (const camp of campaigns) {
        const eff = getEffectiveCampaignStatus({
          candidateActive: camp.candidate_active,
          campaignStatus: camp.status,
          startDate: camp.start_date,
          endDate: camp.end_date,
        });
        if (eff === 'active') activeCampaigns += 1;
        if (eff === 'expired' || eff === 'ended') expiredCampaigns += 1;
      }

      const scanStats = await db.queryOne<{ total_scans: number; unique_visits: number }>(
        `SELECT COUNT(*) AS total_scans, COUNT(DISTINCT visitor_hash) AS unique_visits FROM scan_events`
      );
      const claimStats = await db.queryOne<{ total_claims: number }>(
        `SELECT COUNT(*) AS total_claims FROM coupon_claims`
      );
      const redeemStats = await db.queryOne<{ total_redeemed: number }>(
        `SELECT COUNT(*) AS total_redeemed FROM coupons WHERE status = 'redeemed'`
      );

      const recentScans = await db.query<{
        id: number;
        candidate_name: string;
        ward_number: string;
        nagar_nigam_name: string;
        city_name: string;
        device_type: string;
        scanned_at: string;
      }>(
        `SELECT s.id, c.full_name AS candidate_name, s.ward_number, c.nagar_nigam_name, c.city_name, s.device_type, s.scanned_at
         FROM scan_events s
         JOIN candidates c ON c.id = s.candidate_id
         ORDER BY s.id DESC
         LIMIT 8`
      );

      const recentClaims = await db.query<{
        id: number;
        coupon_code: string;
        status: string;
        candidate_name: string;
        ward_number: string;
        shop_name: string;
        mobile_number: string;
        claimed_at: string;
      }>(
        `SELECT cp.id, cp.coupon_code, cp.status, c.full_name AS candidate_name, cl.ward_number,
                ms.shop_name, cl.mobile_number, cl.claimed_at
         FROM coupons cp
         JOIN coupon_claims cl ON cl.id = cp.claim_id
         JOIN candidates c ON c.id = cp.candidate_id
         JOIN offers o ON o.id = cp.offer_id
         JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
         ORDER BY cp.id DESC
         LIMIT 8`
      );

      res.json({
        metrics: {
          totalCandidates: Number(candidateCount?.total || 0),
          activeCampaigns,
          totalScans: Number(scanStats?.total_scans || 0),
          uniqueVisits: Number(scanStats?.unique_visits || 0),
          totalClaims: Number(claimStats?.total_claims || 0),
          totalRedeemed: Number(redeemStats?.total_redeemed || 0),
          expiredCampaigns,
        },
        recentScans,
        recentClaims: recentClaims.map((r) => ({
          ...r,
          masked_mobile: maskMobileNumber(r.mobile_number),
        })),
        istDate: getISTDateString(),
        istTime: getISTTimestampDisplay(),
      });
    } catch (err) {
      console.error('[overview]', err);
      res.status(500).json({ error: 'Failed to load dashboard overview.' });
    }
  });

  // =========================================================================
  // CANDIDATE MANAGEMENT (PROFILES, VIDEOS, PERMANENT QR)
  // =========================================================================

  router.get('/admin/candidates', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const rows = await db.query<{
        id: number;
        full_name: string;
        slug: string;
        ward_number: string;
        nagar_nigam_name: string;
        political_party: string | null;
        city_name: string;
        description: string;
        photo_path: string | null;
        video_path: string | null;
        video_duration_sec: number | null;
        video_size_bytes: number | null;
        video_mime: string | null;
        public_phone: string | null;
        is_active: number;
        created_at: string;
        campaign_id: number;
        campaign_title: string;
        start_date: string;
        end_date: string;
        campaign_status: string;
        qr_id: number;
        qr_uid: string;
        public_url: string;
      }>(
        `SELECT c.id, c.full_name, c.slug, c.ward_number, c.nagar_nigam_name, c.political_party, c.city_name, c.description,
                c.photo_path, c.video_path, c.video_duration_sec, c.video_size_bytes, c.video_mime,
                c.public_phone, c.is_active, c.created_at,
                camp.id AS campaign_id, camp.title AS campaign_title, camp.start_date, camp.end_date,
                camp.status AS campaign_status,
                qr.id AS qr_id, qr.qr_uid, qr.public_url
         FROM candidates c
         JOIN campaigns camp ON camp.candidate_id = c.id
         JOIN qr_codes qr ON qr.candidate_id = c.id
         ORDER BY c.id DESC`
      );

      const scanCounts = await db.query<{
        candidate_id: number;
        scan_count: number;
        unique_visits: number;
      }>(
        `SELECT candidate_id, COUNT(*) AS scan_count, COUNT(DISTINCT visitor_hash) AS unique_visits
         FROM scan_events GROUP BY candidate_id`
      );
      const claimCounts = await db.query<{
        candidate_id: number;
        claim_count: number;
      }>(`SELECT candidate_id, COUNT(*) AS claim_count FROM coupon_claims GROUP BY candidate_id`);
      const redeemCounts = await db.query<{
        candidate_id: number;
        redeem_count: number;
      }>(
        `SELECT candidate_id, COUNT(*) AS redeem_count FROM coupons WHERE status = 'redeemed' GROUP BY candidate_id`
      );
      const offerCounts = await db.query<{
        candidate_id: number;
        active_offers: number;
        total_offers: number;
      }>(
        `SELECT candidate_id,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_offers,
                COUNT(*) AS total_offers
         FROM offers GROUP BY candidate_id`
      );

      const scanMap = new Map(scanCounts.map((s) => [Number(s.candidate_id), s]));
      const claimMap = new Map(claimCounts.map((s) => [Number(s.candidate_id), Number(s.claim_count)]));
      const redeemMap = new Map(redeemCounts.map((s) => [Number(s.candidate_id), Number(s.redeem_count)]));
      const offerMap = new Map(offerCounts.map((s) => [Number(s.candidate_id), s]));

      const enriched = rows.map((row) => {
        const sc = scanMap.get(Number(row.id));
        const of = offerMap.get(Number(row.id));
        const effectiveStatus = getEffectiveCampaignStatus({
          candidateActive: row.is_active,
          campaignStatus: row.campaign_status,
          startDate: row.start_date,
          endDate: row.end_date,
        });
        const stablePath = `/p/${row.slug}`;
        const resolvedUrl = `${baseUrl}${stablePath}`;
        return {
          ...row,
          nagar_nigam_name: row.nagar_nigam_name || row.city_name,
          political_party: row.political_party || null,
          id: Number(row.id),
          campaign_id: Number(row.campaign_id),
          qr_id: Number(row.qr_id),
          is_active: Number(row.is_active) === 1,
          effective_status: effectiveStatus,
          is_expired: isCampaignExpiredIST(row.end_date),
          stable_path: stablePath,
          resolved_public_url: resolvedUrl,
          scan_count: Number(sc?.scan_count || 0),
          unique_visits: Number(sc?.unique_visits || 0),
          claim_count: claimMap.get(Number(row.id)) || 0,
          redeem_count: redeemMap.get(Number(row.id)) || 0,
          active_offers: Number(of?.active_offers || 0),
          total_offers: Number(of?.total_offers || 0),
        };
      });

      res.json({ candidates: enriched });
    } catch (err) {
      console.error('[get candidates]', err);
      res.status(500).json({ error: 'Failed to load candidates.' });
    }
  });

  router.post(
    '/admin/candidates',
    requireAdmin,
    (req, res, next) => {
      uploadCandidateMedia.fields([
        { name: 'photo', maxCount: 1 },
        { name: 'video', maxCount: 1 },
      ])(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'File upload failed.' });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res) => {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const photoFile = files.photo?.[0];
      const videoFile = files.video?.[0];

      const cleanupUploaded = () => {
        if (photoFile && fs.existsSync(photoFile.path)) fs.unlinkSync(photoFile.path);
        if (videoFile && fs.existsSync(videoFile.path)) fs.unlinkSync(videoFile.path);
      };

      try {
        const fullName = String(req.body?.full_name || '').trim();
        const wardNumber = String(req.body?.ward_number || '').trim();
        const nagarNigamName = String(req.body?.nagar_nigam_name || '').trim();
        const cityName = String(req.body?.city_name || nagarNigamName).trim();
        const partyResolved = resolvePoliticalParty(req.body);
        const description = String(req.body?.description || '').trim();
        const publicPhone = String(req.body?.public_phone || '').trim() || null;
        const startDate = String(req.body?.start_date || getISTDateString()).slice(0, 10);
        const endDate = String(req.body?.end_date || '2026-12-23').slice(0, 10);
        const clientVideoDuration = req.body?.video_duration_sec
          ? Number(req.body.video_duration_sec)
          : null;

        if (!partyResolved.ok) {
          cleanupUploaded();
          res.status(400).json({ error: partyResolved.error });
          return;
        }
        const politicalParty = partyResolved.value;

        if (!fullName || !wardNumber || !nagarNigamName || !description) {
          cleanupUploaded();
          res.status(400).json({
            error: 'Candidate name, ward number, Nagar Nigam name, and description are required.',
          });
          return;
        }

        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
          cleanupUploaded();
          res.status(400).json({ error: 'Start date and end date must be valid YYYY-MM-DD dates.' });
          return;
        }
        if (endDate < startDate) {
          cleanupUploaded();
          res.status(400).json({ error: 'Campaign end date cannot be earlier than start date.' });
          return;
        }

        if (photoFile && photoFile.size > 5 * 1024 * 1024) {
          cleanupUploaded();
          res.status(400).json({ error: 'Candidate photograph must be 5 MB or smaller.' });
          return;
        }

        let videoDurationSec: number | null = clientVideoDuration;
        let videoSizeBytes: number | null = null;
        let videoMime: string | null = null;
        let videoPublicPath: string | null = null;

        if (videoFile) {
          const inspected = await inspectVideoFile(videoFile.path, videoFile.mimetype);
          const actualDuration = inspected.durationSec ?? clientVideoDuration;
          if (actualDuration !== null && actualDuration > 60.5) {
            cleanupUploaded();
            res.status(400).json({
              error: `Introduction video duration (${actualDuration.toFixed(1)}s) exceeds the 60-second maximum.`,
            });
            return;
          }
          videoDurationSec = actualDuration;
          videoSizeBytes = inspected.sizeBytes;
          videoMime = inspected.mime;
          videoPublicPath = `/uploads/videos/${path.basename(videoFile.path)}`;
        }

        const photoPublicPath = photoFile ? `/uploads/photos/${path.basename(photoFile.path)}` : null;

        const baseSlug = slugifyCandidate(fullName, wardNumber);
        let finalSlug = baseSlug;
        let suffix = 2;
        while (
          await db.queryOne('SELECT id FROM candidates WHERE slug = ?', [finalSlug])
        ) {
          finalSlug = `${baseSlug}-${suffix}`;
          suffix += 1;
        }

        const qrUid = generateQrUid();
        const baseUrl = resolvePublicBaseUrl(req);
        const publicUrl = `${baseUrl}/p/${finalSlug}`;
        const now = sqlNowUtc();

        const created = await withTransaction(async (tx) => {
          const candRes = await tx.execute(
            `INSERT INTO candidates (
              full_name, slug, ward_number, nagar_nigam_name, political_party, city_name, description,
              photo_path, video_path, video_duration_sec, video_size_bytes, video_mime,
              public_phone, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
            [
              fullName,
              finalSlug,
              wardNumber,
              nagarNigamName,
              politicalParty,
              cityName,
              description,
              photoPublicPath,
              videoPublicPath,
              videoDurationSec,
              videoSizeBytes,
              videoMime,
              publicPhone,
              now,
              now,
            ]
          );
          const candidateId = candRes.insertId;

          const campaignTitle = `${fullName} — Ward ${wardNumber}, ${nagarNigamName}`;
          const campRes = await tx.execute(
            `INSERT INTO campaigns (candidate_id, title, start_date, end_date, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?)`,
            [candidateId, campaignTitle, startDate, endDate, now, now]
          );
          const campaignId = campRes.insertId;

          const qrRes = await tx.execute(
            `INSERT INTO qr_codes (qr_uid, candidate_id, campaign_id, target_slug, public_url, is_active, created_at)
             VALUES (?, ?, ?, ?, ?, 1, ?)`,
            [qrUid, candidateId, campaignId, finalSlug, publicUrl, now]
          );

          return {
            candidateId,
            campaignId,
            qrId: qrRes.insertId,
            qrUid,
            slug: finalSlug,
            publicUrl,
          };
        });

        await logAudit({
          adminUserId: req.adminUser!.id,
          action: 'CANDIDATE_CREATED',
          entityType: 'candidates',
          entityId: created.candidateId,
          details: { fullName, wardNumber, nagarNigamName, politicalParty, qrUid: created.qrUid, slug: created.slug },
          req,
        });

        res.status(201).json({ ok: true, ...created });
      } catch (err) {
        cleanupUploaded();
        console.error('[create candidate]', err);
        res.status(500).json({ error: 'Failed to create candidate profile.' });
      }
    }
  );

  router.put(
    '/admin/candidates/:id',
    requireAdmin,
    (req, res, next) => {
      uploadCandidateMedia.fields([
        { name: 'photo', maxCount: 1 },
        { name: 'video', maxCount: 1 },
      ])(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'File upload failed.' });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res) => {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const photoFile = files.photo?.[0];
      const videoFile = files.video?.[0];
      const cleanupUploaded = () => {
        if (photoFile && fs.existsSync(photoFile.path)) fs.unlinkSync(photoFile.path);
        if (videoFile && fs.existsSync(videoFile.path)) fs.unlinkSync(videoFile.path);
      };

      try {
        const candidateId = Number(req.params.id);
        const existing = await db.queryOne<{
          id: number;
          photo_path: string | null;
          video_path: string | null;
          video_duration_sec: number | null;
          video_size_bytes: number | null;
          video_mime: string | null;
        }>('SELECT id, photo_path, video_path, video_duration_sec, video_size_bytes, video_mime FROM candidates WHERE id = ?', [
          candidateId,
        ]);

        if (!existing) {
          cleanupUploaded();
          res.status(404).json({ error: 'Candidate not found.' });
          return;
        }

        const fullName = String(req.body?.full_name || '').trim();
        const wardNumber = String(req.body?.ward_number || '').trim();
        const nagarNigamName = String(req.body?.nagar_nigam_name || '').trim();
        const cityName = String(req.body?.city_name || nagarNigamName).trim();
        const partyResolved = resolvePoliticalParty(req.body);
        const description = String(req.body?.description || '').trim();
        const publicPhone = String(req.body?.public_phone || '').trim() || null;
        const startDate = String(req.body?.start_date || '').slice(0, 10);
        const endDate = String(req.body?.end_date || '2026-12-23').slice(0, 10);
        const isActive = req.body?.is_active === 'false' || req.body?.is_active === '0' ? 0 : 1;
        const clientVideoDuration = req.body?.video_duration_sec
          ? Number(req.body.video_duration_sec)
          : null;

        if (!partyResolved.ok) {
          cleanupUploaded();
          res.status(400).json({ error: partyResolved.error });
          return;
        }
        const politicalParty = partyResolved.value;

        if (!fullName || !wardNumber || !nagarNigamName || !description) {
          cleanupUploaded();
          res.status(400).json({ error: 'Candidate name, ward number, Nagar Nigam name, and description are required.' });
          return;
        }
        if (endDate < startDate) {
          cleanupUploaded();
          res.status(400).json({ error: 'Campaign end date cannot be earlier than start date.' });
          return;
        }
        if (photoFile && photoFile.size > 5 * 1024 * 1024) {
          cleanupUploaded();
          res.status(400).json({ error: 'Candidate photograph must be 5 MB or smaller.' });
          return;
        }

        let newPhotoPath = existing.photo_path;
        if (photoFile) {
          newPhotoPath = `/uploads/photos/${path.basename(photoFile.path)}`;
        }

        let newVideoPath = existing.video_path;
        let newVideoDur = existing.video_duration_sec;
        let newVideoSize = existing.video_size_bytes;
        let newVideoMime = existing.video_mime;

        if (videoFile) {
          const inspected = await inspectVideoFile(videoFile.path, videoFile.mimetype);
          const actualDuration = inspected.durationSec ?? clientVideoDuration;
          if (actualDuration !== null && actualDuration > 60.5) {
            cleanupUploaded();
            res.status(400).json({
              error: `Introduction video duration (${actualDuration.toFixed(1)}s) exceeds 60 seconds.`,
            });
            return;
          }
          newVideoPath = `/uploads/videos/${path.basename(videoFile.path)}`;
          newVideoDur = actualDuration;
          newVideoSize = inspected.sizeBytes;
          newVideoMime = inspected.mime;
        }

        const now = sqlNowUtc();
        await withTransaction(async (tx) => {
          // NOTE: slug and qr_codes remain permanently unchanged!
          await tx.execute(
            `UPDATE candidates SET
              full_name = ?, ward_number = ?, nagar_nigam_name = ?, political_party = ?, city_name = ?, description = ?,
              photo_path = ?, video_path = ?, video_duration_sec = ?, video_size_bytes = ?, video_mime = ?,
              public_phone = ?, is_active = ?, updated_at = ?
             WHERE id = ?`,
            [
              fullName,
              wardNumber,
              nagarNigamName,
              politicalParty,
              cityName,
              description,
              newPhotoPath,
              newVideoPath,
              newVideoDur,
              newVideoSize,
              newVideoMime,
              publicPhone,
              isActive,
              now,
              candidateId,
            ]
          );

          await tx.execute(
            `UPDATE campaigns SET
              title = ?, start_date = ?, end_date = ?, status = ?, updated_at = ?
             WHERE candidate_id = ?`,
            [
              `${fullName} — Ward ${wardNumber}, ${nagarNigamName}`,
              startDate,
              endDate,
              isActive ? 'active' : 'paused',
              now,
              candidateId,
            ]
          );
        });

        if (photoFile && existing.photo_path) removeUploadedFileSafe(existing.photo_path);
        if (videoFile && existing.video_path) removeUploadedFileSafe(existing.video_path);

        await logAudit({
          adminUserId: req.adminUser!.id,
          action: 'CANDIDATE_UPDATED',
          entityType: 'candidates',
          entityId: candidateId,
          details: { fullName, wardNumber, nagarNigamName, politicalParty, endDate, isActive },
          req,
        });

        res.json({ ok: true });
      } catch (err) {
        cleanupUploaded();
        console.error('[update candidate]', err);
        res.status(500).json({ error: 'Failed to update candidate profile.' });
      }
    }
  );

  router.patch('/admin/candidates/:id/status', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = Number(req.params.id);
      const actionStatus = String(req.body?.status || '').toLowerCase();
      if (!['active', 'paused', 'ended'].includes(actionStatus)) {
        res.status(400).json({ error: 'Invalid status. Must be active, paused, or ended.' });
        return;
      }
      const isActive = actionStatus === 'active' ? 1 : 0;
      const now = sqlNowUtc();

      await withTransaction(async (tx) => {
        await tx.execute('UPDATE candidates SET is_active = ?, updated_at = ? WHERE id = ?', [
          isActive,
          now,
          candidateId,
        ]);
        await tx.execute('UPDATE campaigns SET status = ?, updated_at = ? WHERE candidate_id = ?', [
          actionStatus,
          now,
          candidateId,
        ]);
      });

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'CAMPAIGN_STATUS_CHANGED',
        entityType: 'campaigns',
        entityId: candidateId,
        details: { status: actionStatus },
        req,
      });

      res.json({ ok: true, status: actionStatus });
    } catch (err) {
      console.error('[candidate status]', err);
      res.status(500).json({ error: 'Failed to update status.' });
    }
  });

  router.post('/admin/videos/:candidateId/optimize', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = Number(req.params.candidateId);
      const candidate = await db.queryOne<{ id: number; video_path: string | null }>(
        'SELECT id, video_path FROM candidates WHERE id = ?',
        [candidateId]
      );
      if (!candidate || !candidate.video_path) {
        res.status(404).json({ error: 'No video uploaded for this candidate.' });
        return;
      }

      const rel = candidate.video_path.replace(/^\/uploads\//, '');
      const uploadRoot = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads');
      const absPath = path.resolve(uploadRoot, rel);
      if (!absPath.startsWith(uploadRoot + path.sep) || !fs.existsSync(absPath)) {
        res.status(404).json({ error: 'Source video file not found on server.' });
        return;
      }

      const optimized = await optimizeVideoToMp4(absPath);
      await db.execute(
        `UPDATE candidates SET video_path = ?, video_duration_sec = ?, video_size_bytes = ?, video_mime = 'video/mp4', updated_at = ?
         WHERE id = ?`,
        [optimized.newPublicPath, optimized.durationSec, optimized.newSizeBytes, sqlNowUtc(), candidateId]
      );

      if (candidate.video_path !== optimized.newPublicPath) {
        removeUploadedFileSafe(candidate.video_path);
      }

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'VIDEO_OPTIMIZED_MP4',
        entityType: 'candidates',
        entityId: candidateId,
        details: { newSizeBytes: optimized.newSizeBytes },
        req,
      });

      res.json({
        ok: true,
        video_path: optimized.newPublicPath,
        video_size_bytes: optimized.newSizeBytes,
        video_duration_sec: optimized.durationSec,
      });
    } catch (err) {
      console.error('[optimize video]', err);
      res.status(500).json({
        error: 'Video optimization failed (ffmpeg may not be available or file is incompatible).',
      });
    }
  });

  // =========================================================================
  // PERMANENT QR CODE GENERATION (LOCAL OPEN-SOURCE)
  // =========================================================================

  router.get('/admin/qr/:candidateId/data-url', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = Number(req.params.candidateId);
      const row = await db.queryOne<{ qr_uid: string; target_slug: string }>(
        'SELECT qr_uid, target_slug FROM qr_codes WHERE candidate_id = ?',
        [candidateId]
      );
      if (!row) {
        res.status(404).json({ error: 'QR record not found.' });
        return;
      }
      const baseUrl = resolvePublicBaseUrl(req);
      const publicUrl = `${baseUrl}/p/${row.target_slug}`;
      const dataUrl = await QRCode.toDataURL(publicUrl, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ qrUid: row.qr_uid, publicUrl, dataUrl });
    } catch (err) {
      console.error('[qr data-url]', err);
      res.status(500).json({ error: 'Failed to generate QR preview.' });
    }
  });

  router.get('/admin/qr/:candidateId/download', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = Number(req.params.candidateId);
      const row = await db.queryOne<{ qr_uid: string; target_slug: string }>(
        'SELECT qr_uid, target_slug FROM qr_codes WHERE candidate_id = ?',
        [candidateId]
      );
      if (!row) {
        res.status(404).json({ error: 'QR code not found.' });
        return;
      }
      const baseUrl = resolvePublicBaseUrl(req);
      const publicUrl = `${baseUrl}/p/${row.target_slug}`;
      const pngBuffer = await QRCode.toBuffer(publicUrl, {
        type: 'png',
        width: 1024,
        margin: 3,
        errorCorrectionLevel: 'H',
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename="klyia-qr-${row.target_slug}.png"`);
      res.send(pngBuffer);
    } catch (err) {
      console.error('[qr download]', err);
      res.status(500).json({ error: 'Failed to download QR PNG.' });
    }
  });

  // =========================================================================
  // MERCHANT & COUPON OFFERS
  // =========================================================================

  router.get('/admin/offers', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = req.query.candidateId ? Number(req.query.candidateId) : null;
      const params: unknown[] = [];
      let whereClause = '';
      if (candidateId) {
        whereClause = 'WHERE o.candidate_id = ?';
        params.push(candidateId);
      }

      const offers = await db.query<{
        id: number;
        campaign_id: number;
        candidate_id: number;
        merchant_shop_id: number;
        product_name: string | null;
        discount_type: string;
        discount_value: number;
        is_direct_shop_visit: number;
        terms: string | null;
        validity_text: string | null;
        max_claims: number;
        terms_confirmed: number;
        is_active: number;
        created_at: string;
        shop_name: string;
        shop_address: string;
        contact_phone: string | null;
        candidate_name: string;
        ward_number: string;
        nagar_nigam_name: string;
        city_name: string;
        end_date: string;
      }>(
        `SELECT o.id, o.campaign_id, o.candidate_id, o.merchant_shop_id, o.product_name,
                o.discount_type, o.discount_value, o.is_direct_shop_visit, o.terms, o.validity_text,
                o.max_claims, o.terms_confirmed, o.is_active, o.created_at,
                ms.shop_name, ms.shop_address, ms.contact_phone,
                c.full_name AS candidate_name, c.ward_number, c.nagar_nigam_name, c.city_name, camp.end_date
         FROM offers o
         JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
         JOIN candidates c ON c.id = o.candidate_id
         JOIN campaigns camp ON camp.id = o.campaign_id
         ${whereClause}
         ORDER BY o.id DESC`,
        params
      );

      const claimCounts = await db.query<{ offer_id: number; total: number }>(
        'SELECT offer_id, COUNT(*) AS total FROM coupon_claims GROUP BY offer_id'
      );
      const claimMap = new Map(claimCounts.map((c) => [Number(c.offer_id), Number(c.total)]));

      res.json({
        offers: offers.map((o) => ({
          ...o,
          id: Number(o.id),
          candidate_id: Number(o.candidate_id),
          campaign_id: Number(o.campaign_id),
          discount_value: Number(o.discount_value),
          is_direct_shop_visit: Number(o.is_direct_shop_visit) === 1,
          terms_confirmed: Number(o.terms_confirmed) === 1,
          is_active: Number(o.is_active) === 1,
          claimed_count: claimMap.get(Number(o.id)) || 0,
        })),
      });
    } catch (err) {
      console.error('[get offers]', err);
      res.status(500).json({ error: 'Failed to load merchant offers.' });
    }
  });

  router.post('/admin/offers', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = Number(req.body?.candidate_id);
      const shopName = String(req.body?.shop_name || '').trim();
      const shopAddress = String(req.body?.shop_address || '').trim();
      const shopPhone = String(req.body?.contact_phone || '').trim() || null;
      const productName = String(req.body?.product_name || '').trim() || null;
      const discountType = req.body?.discount_type === 'fixed' ? 'fixed' : 'percentage';
      const discountValue = Number(req.body?.discount_value);
      const isDirectShopVisit = Boolean(req.body?.is_direct_shop_visit) ? 1 : 0;
      const terms = String(req.body?.terms || '').trim() || null;
      const validityText = String(req.body?.validity_text || '').trim() || null;
      const maxClaims = Math.max(1, Math.min(1000000, Number(req.body?.max_claims || 500)));
      const termsConfirmed = req.body?.terms_confirmed === true ? 1 : 0;
      const isActive = req.body?.is_active === false ? 0 : 1;

      if (!candidateId || !shopName || !shopAddress || !Number.isFinite(discountValue) || discountValue <= 0) {
        res.status(400).json({
          error: 'Attached candidate, shop name, shop address, and a positive discount value are required.',
        });
        return;
      }
      if (!termsConfirmed) {
        res.status(400).json({
          error: 'Confirm that the merchant discount is authorized and its terms are verified before publishing.',
        });
        return;
      }
      if (discountType === 'percentage' && discountValue > 100) {
        res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
        return;
      }

      const campaign = await db.queryOne<{ id: number; candidate_id: number }>(
        'SELECT id, candidate_id FROM campaigns WHERE candidate_id = ? ORDER BY id DESC LIMIT 1',
        [candidateId]
      );
      if (!campaign) {
        res.status(404).json({ error: 'Selected candidate campaign not found.' });
        return;
      }

      const now = sqlNowUtc();
      const offerId = await withTransaction(async (tx) => {
        let shop = await tx.queryOne<{ id: number }>(
          'SELECT id FROM merchant_shops WHERE shop_name = ? AND shop_address = ? LIMIT 1',
          [shopName, shopAddress]
        );
        let shopId = shop ? Number(shop.id) : 0;
        if (!shopId) {
          const shopRes = await tx.execute(
            `INSERT INTO merchant_shops (shop_name, shop_address, contact_phone, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`,
            [shopName, shopAddress, shopPhone, now, now]
          );
          shopId = shopRes.insertId;
        }

        const offRes = await tx.execute(
          `INSERT INTO offers (
            campaign_id, candidate_id, merchant_shop_id, product_name,
            discount_type, discount_value, is_direct_shop_visit, terms, validity_text,
            max_claims, terms_confirmed, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            campaign.id,
            candidateId,
            shopId,
            productName,
            discountType,
            discountValue,
            isDirectShopVisit,
            terms,
            validityText,
            maxClaims,
            termsConfirmed,
            isActive,
            now,
            now,
          ]
        );
        return offRes.insertId;
      });

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'OFFER_CREATED',
        entityType: 'offers',
        entityId: offerId,
        details: { candidateId, shopName, discountType, discountValue },
        req,
      });

      res.status(201).json({ ok: true, id: offerId });
    } catch (err) {
      console.error('[create offer]', err);
      res.status(500).json({ error: 'Failed to create coupon offer.' });
    }
  });

  router.put('/admin/offers/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const offerId = Number(req.params.id);
      const existing = await db.queryOne<{
        id: number;
        merchant_shop_id: number;
        candidate_id: number;
        campaign_id: number;
      }>(
        'SELECT id, merchant_shop_id, candidate_id, campaign_id FROM offers WHERE id = ?',
        [offerId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Offer not found.' });
        return;
      }

      const requestedCandidateId = req.body?.candidate_id
        ? Number(req.body.candidate_id)
        : Number(existing.candidate_id);
      const shopName = String(req.body?.shop_name || '').trim();
      const shopAddress = String(req.body?.shop_address || '').trim();
      const shopPhone = String(req.body?.contact_phone || '').trim() || null;
      const productName = String(req.body?.product_name || '').trim() || null;
      const discountType = req.body?.discount_type === 'fixed' ? 'fixed' : 'percentage';
      const discountValue = Number(req.body?.discount_value);
      const isDirectShopVisit = Boolean(req.body?.is_direct_shop_visit) ? 1 : 0;
      const terms = String(req.body?.terms || '').trim() || null;
      const validityText = String(req.body?.validity_text || '').trim() || null;
      const maxClaims = Math.max(1, Math.min(1000000, Number(req.body?.max_claims || 500)));
      const termsConfirmed = req.body?.terms_confirmed === true ? 1 : 0;
      const isActive = req.body?.is_active === false ? 0 : 1;

      if (!requestedCandidateId || !shopName || !shopAddress || !Number.isFinite(discountValue) || discountValue <= 0) {
        res.status(400).json({ error: 'Attached candidate, shop name, address, and valid discount value are required.' });
        return;
      }
      if (!termsConfirmed) {
        res.status(400).json({
          error: 'Confirm that the merchant discount is authorized and its terms are verified before saving.',
        });
        return;
      }

      let targetCampaignId = Number(existing.campaign_id);
      if (requestedCandidateId !== Number(existing.candidate_id)) {
        const claimCheck = await db.queryOne<{ total: number }>(
          'SELECT COUNT(*) AS total FROM coupon_claims WHERE offer_id = ?',
          [offerId]
        );
        if (Number(claimCheck?.total || 0) > 0) {
          res.status(409).json({
            error: 'Cannot reassign an offer that already has visitor coupon claims.',
          });
          return;
        }
        const targetCampaign = await db.queryOne<{ id: number }>(
          'SELECT id FROM campaigns WHERE candidate_id = ? ORDER BY id DESC LIMIT 1',
          [requestedCandidateId]
        );
        if (!targetCampaign) {
          res.status(404).json({ error: 'Target candidate campaign not found.' });
          return;
        }
        targetCampaignId = Number(targetCampaign.id);
      }

      const now = sqlNowUtc();
      await withTransaction(async (tx) => {
        await tx.execute(
          `UPDATE merchant_shops SET shop_name = ?, shop_address = ?, contact_phone = ?, updated_at = ?
           WHERE id = ?`,
          [shopName, shopAddress, shopPhone, now, existing.merchant_shop_id]
        );
        await tx.execute(
          `UPDATE offers SET
            candidate_id = ?, campaign_id = ?,
            product_name = ?, discount_type = ?, discount_value = ?, is_direct_shop_visit = ?,
            terms = ?, validity_text = ?, max_claims = ?, terms_confirmed = ?, is_active = ?, updated_at = ?
           WHERE id = ?`,
          [
            requestedCandidateId,
            targetCampaignId,
            productName,
            discountType,
            discountValue,
            isDirectShopVisit,
            terms,
            validityText,
            maxClaims,
            termsConfirmed,
            isActive,
            now,
            offerId,
          ]
        );
      });

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'OFFER_UPDATED',
        entityType: 'offers',
        entityId: offerId,
        details: { candidateId: requestedCandidateId, shopName, discountType, discountValue, isActive },
        req,
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('[update offer]', err);
      res.status(500).json({ error: 'Failed to update offer.' });
    }
  });

  router.patch('/admin/offers/:id/toggle', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const offerId = Number(req.params.id);
      const offer = await db.queryOne<{ id: number; is_active: number }>(
        'SELECT id, is_active FROM offers WHERE id = ?',
        [offerId]
      );
      if (!offer) {
        res.status(404).json({ error: 'Offer not found.' });
        return;
      }
      const nextActive = Number(offer.is_active) === 1 ? 0 : 1;
      await db.execute('UPDATE offers SET is_active = ?, updated_at = ? WHERE id = ?', [
        nextActive,
        sqlNowUtc(),
        offerId,
      ]);

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: nextActive ? 'OFFER_ACTIVATED' : 'OFFER_DEACTIVATED',
        entityType: 'offers',
        entityId: offerId,
        req,
      });
      res.json({ ok: true, is_active: nextActive === 1 });
    } catch (err) {
      console.error('[toggle offer]', err);
      res.status(500).json({ error: 'Failed to toggle offer status.' });
    }
  });

  // =========================================================================
  // COUPON CLAIMS & REDEMPTION
  // =========================================================================

  router.get('/admin/claims', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = req.query.candidateId ? Number(req.query.candidateId) : null;
      const merchantShopId = req.query.merchantShopId ? Number(req.query.merchantShopId) : null;
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      const status = String(req.query.status || '').trim();
      const search = String(req.query.search || '').trim();

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (candidateId) {
        conditions.push('cp.candidate_id = ?');
        params.push(candidateId);
      }
      if (merchantShopId) {
        conditions.push('ms.id = ?');
        params.push(merchantShopId);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
        conditions.push('cl.claimed_at >= ?');
        params.push(`${dateFrom} 00:00:00`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        conditions.push('cl.claimed_at <= ?');
        params.push(`${dateTo} 23:59:59`);
      }
      if (status && ['issued', 'redeemed', 'expired'].includes(status)) {
        conditions.push('cp.status = ?');
        params.push(status);
      }
      if (search) {
        conditions.push(
          '(cp.coupon_code LIKE ? OR cl.mobile_number LIKE ? OR ms.shop_name LIKE ? OR qr.qr_uid LIKE ? OR c.full_name LIKE ?)'
        );
        const like = `%${search}%`;
        params.push(like, like, like, like, like);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await db.query<{
        id: number;
        coupon_code: string;
        status: string;
        issued_at: string;
        redeemed_at: string | null;
        mobile_number: string;
        ward_number: string;
        claimed_at: string;
        candidate_id: number;
        candidate_name: string;
        nagar_nigam_name: string;
        city_name: string;
        qr_uid: string;
        merchant_shop_id: number;
        shop_name: string;
        shop_address: string;
        product_name: string | null;
        discount_type: string;
        discount_value: number;
        is_direct_shop_visit: number;
      }>(
        `SELECT cp.id, cp.coupon_code, cp.status, cp.issued_at, cp.redeemed_at,
                cl.mobile_number, cl.ward_number, cl.claimed_at,
                c.id AS candidate_id, c.full_name AS candidate_name, c.nagar_nigam_name, c.city_name,
                qr.qr_uid,
                ms.id AS merchant_shop_id, ms.shop_name, ms.shop_address,
                o.product_name, o.discount_type, o.discount_value, o.is_direct_shop_visit
         FROM coupons cp
         JOIN coupon_claims cl ON cl.id = cp.claim_id
         JOIN candidates c ON c.id = cp.candidate_id
         JOIN qr_codes qr ON qr.candidate_id = c.id
         JOIN offers o ON o.id = cp.offer_id
         JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
         ${where}
         ORDER BY cp.id DESC
         LIMIT 500`,
        params
      );

      const merchants = await db.query<{ id: number; shop_name: string }>(
        `SELECT DISTINCT ms.id, ms.shop_name
         FROM merchant_shops ms
         JOIN offers o ON o.merchant_shop_id = ms.id
         ORDER BY ms.shop_name ASC`
      );

      res.json({
        claims: rows.map((r) => ({
          ...r,
          nagar_nigam_name: r.nagar_nigam_name || r.city_name,
          discount_value: Number(r.discount_value),
          is_direct_shop_visit: Number(r.is_direct_shop_visit) === 1,
        })),
        merchants,
      });
    } catch (err) {
      console.error('[get claims]', err);
      res.status(500).json({ error: 'Failed to load coupon claims.' });
    }
  });

  router.get('/admin/coupons/lookup', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const code = String(req.query.code || '').trim().toUpperCase();
      if (!code) {
        res.status(400).json({ error: 'Please enter a coupon code.' });
        return;
      }

      const coupon = await db.queryOne<{
        id: number;
        coupon_code: string;
        status: string;
        issued_at: string;
        redeemed_at: string | null;
        mobile_number: string;
        ward_number: string;
        candidate_id: number;
        candidate_name: string;
        nagar_nigam_name: string;
        city_name: string;
        end_date: string;
        shop_name: string;
        shop_address: string;
        product_name: string | null;
        discount_type: string;
        discount_value: number;
        is_direct_shop_visit: number;
        terms: string | null;
        validity_text: string | null;
      }>(
        `SELECT cp.id, cp.coupon_code, cp.status, cp.issued_at, cp.redeemed_at,
                cl.mobile_number, cl.ward_number,
                c.id AS candidate_id, c.full_name AS candidate_name, c.nagar_nigam_name, c.city_name, camp.end_date,
                ms.shop_name, ms.shop_address, o.product_name, o.discount_type, o.discount_value,
                o.is_direct_shop_visit, o.terms, o.validity_text
         FROM coupons cp
         JOIN coupon_claims cl ON cl.id = cp.claim_id
         JOIN candidates c ON c.id = cp.candidate_id
         JOIN campaigns camp ON camp.id = cp.campaign_id
         JOIN offers o ON o.id = cp.offer_id
         JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
         WHERE cp.coupon_code = ?`,
        [code]
      );

      if (!coupon) {
        res.status(404).json({ error: `Coupon code "${code}" was not found.` });
        return;
      }

      res.json({ coupon });
    } catch (err) {
      console.error('[lookup coupon]', err);
      res.status(500).json({ error: 'Coupon lookup failed.' });
    }
  });

  router.post('/admin/coupons/:code/redeem', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const code = String(req.params.code || '').trim().toUpperCase();
      const now = sqlNowUtc();

      const outcome = await withTransaction(async (tx) => {
        const coupon = await tx.queryOne<{
          id: number;
          status: string;
          candidate_id: number;
          redeemed_at: string | null;
        }>('SELECT id, status, candidate_id, redeemed_at FROM coupons WHERE coupon_code = ?', [code]);

        if (!coupon) return { kind: 'not_found' as const };
        if (coupon.status === 'redeemed') {
          return { kind: 'already_redeemed' as const, redeemedAt: coupon.redeemed_at };
        }

        await tx.execute(
          `UPDATE coupons SET status = 'redeemed', redeemed_at = ?, redeemed_by_admin_id = ? WHERE id = ?`,
          [now, req.adminUser!.id, coupon.id]
        );
        return { kind: 'redeemed' as const, couponId: coupon.id, candidateId: coupon.candidate_id };
      });

      if (outcome.kind === 'not_found') {
        res.status(404).json({ error: 'Coupon code not found.' });
        return;
      }
      if (outcome.kind === 'already_redeemed') {
        res.status(409).json({
          error: `Coupon ${code} was already redeemed at ${outcome.redeemedAt}.`,
        });
        return;
      }

      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'COUPON_REDEEMED',
        entityType: 'coupons',
        entityId: outcome.couponId,
        details: { couponCode: code, candidateId: outcome.candidateId },
        req,
      });

      res.json({ ok: true, status: 'redeemed', redeemed_at: now });
    } catch (err) {
      console.error('[redeem coupon]', err);
      res.status(500).json({ error: 'Failed to redeem coupon.' });
    }
  });

  // =========================================================================
  // REPORTS, AUDIT LOGS & BACKUP
  // =========================================================================

  router.get('/admin/reports/candidates', requireAdmin, async (_req: AuthenticatedRequest, res) => {
    try {
      const rows = await db.query<{
        candidate_id: number;
        full_name: string;
        ward_number: string;
        nagar_nigam_name: string;
        city_name: string;
        slug: string;
        is_active: number;
        qr_uid: string;
        campaign_status: string;
        start_date: string;
        end_date: string;
      }>(
        `SELECT c.id AS candidate_id, c.full_name, c.ward_number, c.nagar_nigam_name, c.city_name, c.slug, c.is_active,
                qr.qr_uid, camp.status AS campaign_status, camp.start_date, camp.end_date
         FROM candidates c
         JOIN qr_codes qr ON qr.candidate_id = c.id
         JOIN campaigns camp ON camp.candidate_id = c.id
         ORDER BY c.id DESC`
      );

      const scans = await db.query<{
        candidate_id: number;
        scan_count: number;
        unique_visits: number;
      }>(
        `SELECT candidate_id, COUNT(*) AS scan_count, COUNT(DISTINCT visitor_hash) AS unique_visits
         FROM scan_events GROUP BY candidate_id`
      );
      const claims = await db.query<{ candidate_id: number; claim_count: number }>(
        `SELECT candidate_id, COUNT(*) AS claim_count FROM coupon_claims GROUP BY candidate_id`
      );
      const redemptions = await db.query<{ candidate_id: number; redemption_count: number }>(
        `SELECT candidate_id, COUNT(*) AS redemption_count FROM coupons WHERE status = 'redeemed' GROUP BY candidate_id`
      );

      const scanMap = new Map(scans.map((r) => [Number(r.candidate_id), r]));
      const claimMap = new Map(claims.map((r) => [Number(r.candidate_id), Number(r.claim_count)]));
      const redeemMap = new Map(redemptions.map((r) => [Number(r.candidate_id), Number(r.redemption_count)]));

      const report = rows.map((r) => {
        const sc = scanMap.get(Number(r.candidate_id));
        return {
          candidate_id: Number(r.candidate_id),
          full_name: r.full_name,
          ward_number: r.ward_number,
          nagar_nigam_name: r.nagar_nigam_name || r.city_name,
          city_name: r.city_name,
          slug: r.slug,
          qr_uid: r.qr_uid,
          start_date: r.start_date,
          end_date: r.end_date,
          effective_status: getEffectiveCampaignStatus({
            candidateActive: r.is_active,
            campaignStatus: r.campaign_status,
            startDate: r.start_date,
            endDate: r.end_date,
          }),
          scan_count: Number(sc?.scan_count || 0),
          unique_visits: Number(sc?.unique_visits || 0),
          claim_count: claimMap.get(Number(r.candidate_id)) || 0,
          redemption_count: redeemMap.get(Number(r.candidate_id)) || 0,
        };
      });

      res.json({ report });
    } catch (err) {
      console.error('[candidate report]', err);
      res.status(500).json({ error: 'Failed to generate candidate-wise report.' });
    }
  });

  router.get('/admin/reports/scans', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const candidateId = req.query.candidateId ? Number(req.query.candidateId) : null;
      const where = candidateId ? 'WHERE s.candidate_id = ?' : '';
      const params = candidateId ? [candidateId] : [];

      const events = await db.query<{
        id: number;
        candidate_id: number;
        candidate_name: string;
        ward_number: string;
        nagar_nigam_name: string;
        city_name: string;
        qr_uid: string;
        device_type: string;
        scanned_at: string;
      }>(
        `SELECT s.id, s.candidate_id, c.full_name AS candidate_name, s.ward_number, c.nagar_nigam_name, c.city_name,
                qr.qr_uid, s.device_type, s.scanned_at
         FROM scan_events s
         JOIN candidates c ON c.id = s.candidate_id
         JOIN qr_codes qr ON qr.id = s.qr_code_id
         ${where}
         ORDER BY s.id DESC
         LIMIT 300`,
        params
      );

      res.json({ scans: events });
    } catch (err) {
      console.error('[scan report]', err);
      res.status(500).json({ error: 'Failed to load scan report.' });
    }
  });

  router.get('/admin/audit-logs', requireAdmin, async (_req: AuthenticatedRequest, res) => {
    try {
      const logs = await db.query<{
        id: number;
        action: string;
        entity_type: string;
        entity_id: string | null;
        details_json: string | null;
        ip_address: string | null;
        created_at: string;
        admin_email: string | null;
      }>(
        `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details_json, a.ip_address, a.created_at,
                u.email AS admin_email
         FROM audit_logs a
         LEFT JOIN admin_users u ON u.id = a.admin_user_id
         ORDER BY a.id DESC
         LIMIT 150`
      );
      res.json({ logs });
    } catch (err) {
      console.error('[audit logs]', err);
      res.status(500).json({ error: 'Failed to fetch audit logs.' });
    }
  });

  router.get('/admin/backup', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const snapshot = await exportDatabaseBackup();
      await logAudit({
        adminUserId: req.adminUser!.id,
        action: 'DATABASE_BACKUP_EXPORTED',
        entityType: 'system',
        req,
      });
      const stamp = getISTDateString();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="klyia-backup-${stamp}.json"`);
      res.send(JSON.stringify(snapshot, null, 2));
    } catch (err) {
      console.error('[backup]', err);
      res.status(500).json({ error: 'Failed to export database backup.' });
    }
  });

  // =========================================================================
  // PUBLIC VISITOR QR ENDPOINTS (STRICT CANDIDATE ISOLATION, NO PUBLIC PII)
  // =========================================================================

  router.get('/public/p/:slug', async (req, res) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      if (!slug) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }

      const row = await db.queryOne<{
        candidate_id: number;
        full_name: string;
        slug: string;
        ward_number: string;
        nagar_nigam_name: string;
        political_party: string | null;
        city_name: string;
        description: string;
        photo_path: string | null;
        video_path: string | null;
        video_duration_sec: number | null;
        public_phone: string | null;
        is_active: number;
        campaign_id: number;
        start_date: string;
        end_date: string;
        campaign_status: string;
        qr_id: number;
        qr_uid: string;
      }>(
        `SELECT c.id AS candidate_id, c.full_name, c.slug, c.ward_number, c.nagar_nigam_name, c.political_party, c.city_name, c.description,
                c.photo_path, c.video_path, c.video_duration_sec, c.public_phone, c.is_active,
                camp.id AS campaign_id, camp.start_date, camp.end_date, camp.status AS campaign_status,
                qr.id AS qr_id, qr.qr_uid
         FROM candidates c
         JOIN campaigns camp ON camp.candidate_id = c.id
         JOIN qr_codes qr ON qr.candidate_id = c.id
         WHERE c.slug = ?
         LIMIT 1`,
        [slug]
      );

      if (!row) {
        res.status(404).json({ error: 'Campaign QR page not found.' });
        return;
      }

      const effectiveStatus = getEffectiveCampaignStatus({
        candidateActive: row.is_active,
        campaignStatus: row.campaign_status,
        startDate: row.start_date,
        endDate: row.end_date,
      });

      if (effectiveStatus === 'expired' || effectiveStatus === 'ended') {
        res.json({
          status: 'expired',
          message: 'No More Campaign – This Campaign Has Ended.',
          candidate: {
            full_name: row.full_name,
            ward_number: row.ward_number,
            nagar_nigam_name: row.nagar_nigam_name || row.city_name,
            political_party: row.political_party || null,
            city_name: row.city_name,
            end_date: row.end_date,
          },
          offers: [],
        });
        return;
      }

      if (effectiveStatus === 'paused' || effectiveStatus === 'scheduled') {
        res.json({
          status: effectiveStatus,
          message:
            effectiveStatus === 'scheduled'
              ? `This campaign starts on ${row.start_date}.`
              : 'This campaign is currently inactive.',
          candidate: {
            full_name: row.full_name,
            ward_number: row.ward_number,
            nagar_nigam_name: row.nagar_nigam_name || row.city_name,
            political_party: row.political_party || null,
            city_name: row.city_name,
            start_date: row.start_date,
            end_date: row.end_date,
          },
          offers: [],
        });
        return;
      }

      // Fetch ONLY active offers belonging strictly to THIS candidate & campaign
      const offers = await db.query<{
        id: number;
        product_name: string | null;
        discount_type: string;
        discount_value: number;
        is_direct_shop_visit: number;
        terms: string | null;
        validity_text: string | null;
        max_claims: number;
        shop_name: string;
        shop_address: string;
      }>(
        `SELECT o.id, o.product_name, o.discount_type, o.discount_value, o.is_direct_shop_visit,
                o.terms, o.validity_text, o.max_claims,
                ms.shop_name, ms.shop_address
         FROM offers o
         JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
         WHERE o.campaign_id = ? AND o.candidate_id = ? AND o.is_active = 1
         ORDER BY o.id DESC`,
        [row.campaign_id, row.candidate_id]
      );

      const claimCounts = await db.query<{ offer_id: number; total: number }>(
        'SELECT offer_id, COUNT(*) AS total FROM coupon_claims WHERE campaign_id = ? GROUP BY offer_id',
        [row.campaign_id]
      );
      const claimMap = new Map(claimCounts.map((c) => [Number(c.offer_id), Number(c.total)]));

      res.json({
        status: 'active',
        istDate: getISTDateString(),
        candidate: {
          candidate_id: Number(row.candidate_id),
          full_name: row.full_name,
          slug: row.slug,
          ward_number: row.ward_number,
          nagar_nigam_name: row.nagar_nigam_name || row.city_name,
          political_party: row.political_party || null,
          city_name: row.city_name,
          description: row.description,
          photo_path: row.photo_path,
          video_path: row.video_path,
          video_duration_sec: row.video_duration_sec,
          public_phone: row.public_phone,
          start_date: row.start_date,
          end_date: row.end_date,
          qr_uid: row.qr_uid,
        },
        offers: offers.map((o) => {
          const claimed = claimMap.get(Number(o.id)) || 0;
          const remaining = Math.max(0, Number(o.max_claims) - claimed);
          return {
            id: Number(o.id),
            shop_name: o.shop_name,
            shop_address: o.shop_address,
            product_name: o.product_name,
            discount_type: o.discount_type,
            discount_value: Number(o.discount_value),
            is_direct_shop_visit: Number(o.is_direct_shop_visit) === 1,
            terms: o.terms,
            validity_text: o.validity_text,
            max_claims: Number(o.max_claims),
            remaining_claims: remaining,
            sold_out: remaining <= 0,
          };
        }),
      });
    } catch (err) {
      console.error('[public get]', err);
      res.status(500).json({ error: 'Unable to load campaign page.' });
    }
  });

  router.post('/public/p/:slug/scan', scanLimiter, async (req, res) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const row = await db.queryOne<{
        qr_id: number;
        campaign_id: number;
        candidate_id: number;
        ward_number: string;
      }>(
        `SELECT qr.id AS qr_id, qr.campaign_id, qr.candidate_id, c.ward_number
         FROM qr_codes qr
         JOIN candidates c ON c.id = qr.candidate_id
         WHERE qr.target_slug = ?
         LIMIT 1`,
        [slug]
      );
      if (!row) {
        res.status(404).json({ error: 'QR not found.' });
        return;
      }

      const ua = String(req.headers['user-agent'] || '').slice(0, 250);
      const visitorHash = createVisitorHash(req);
      const deviceType = detectDeviceType(ua);

      await db.execute(
        `INSERT INTO scan_events (qr_code_id, campaign_id, candidate_id, ward_number, visitor_hash, user_agent, device_type, scanned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.qr_id,
          row.campaign_id,
          row.candidate_id,
          row.ward_number,
          visitorHash,
          ua,
          deviceType,
          sqlNowUtc(),
        ]
      );

      res.json({ ok: true });
    } catch (err) {
      console.error('[public scan]', err);
      res.status(500).json({ error: 'Failed to record scan.' });
    }
  });

  router.post('/public/p/:slug/claim', claimLimiter, async (req, res) => {
    try {
      const slug = String(req.params.slug || '').trim().toLowerCase();
      const offerId = Number(req.body?.offer_id);
      const normalizedMobile = normalizeIndianMobile(String(req.body?.mobile_number || ''));
      const consentGiven = req.body?.consent_given === true;

      if (!normalizedMobile) {
        res.status(400).json({
          error: 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).',
        });
        return;
      }
      if (!consentGiven) {
        res.status(400).json({
          error: 'Please accept the privacy notice before claiming your coupon.',
        });
        return;
      }
      if (!offerId) {
        res.status(400).json({ error: 'Please select an offer to claim.' });
        return;
      }

      const campaign = await db.queryOne<{
        candidate_id: number;
        ward_number: string;
        full_name: string;
        nagar_nigam_name: string;
        city_name: string;
        is_active: number;
        campaign_id: number;
        start_date: string;
        end_date: string;
        campaign_status: string;
      }>(
        `SELECT c.id AS candidate_id, c.ward_number, c.full_name, c.nagar_nigam_name, c.city_name, c.is_active,
                camp.id AS campaign_id, camp.start_date, camp.end_date, camp.status AS campaign_status
         FROM candidates c
         JOIN campaigns camp ON camp.candidate_id = c.id
         WHERE c.slug = ?
         LIMIT 1`,
        [slug]
      );

      if (!campaign) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }

      const effectiveStatus = getEffectiveCampaignStatus({
        candidateActive: campaign.is_active,
        campaignStatus: campaign.campaign_status,
        startDate: campaign.start_date,
        endDate: campaign.end_date,
      });

      if (effectiveStatus !== 'active') {
        res.status(410).json({
          error:
            effectiveStatus === 'expired' || effectiveStatus === 'ended'
              ? 'No More Campaign – This Campaign Has Ended.'
              : 'This campaign is not currently active.',
        });
        return;
      }

      const claimOutcome = await withTransaction(async (tx) => {
        // 1. Check duplicate claim for THIS mobile number in THIS campaign
        const existingClaim = await tx.queryOne<{
          coupon_code: string;
          status: string;
          issued_at: string;
          shop_name: string;
          shop_address: string;
          product_name: string | null;
          discount_type: string;
          discount_value: number;
          is_direct_shop_visit: number;
          terms: string | null;
          validity_text: string | null;
        }>(
          `SELECT cp.coupon_code, cp.status, cp.issued_at,
                  ms.shop_name, ms.shop_address, o.product_name, o.discount_type, o.discount_value,
                  o.is_direct_shop_visit, o.terms, o.validity_text
           FROM coupon_claims cl
           JOIN coupons cp ON cp.claim_id = cl.id
           JOIN offers o ON o.id = cp.offer_id
           JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
           WHERE cl.campaign_id = ? AND cl.mobile_number = ?
           LIMIT 1`,
          [campaign.campaign_id, normalizedMobile]
        );

        if (existingClaim) {
          return {
            kind: 'existing' as const,
            coupon: {
              ...existingClaim,
              discount_value: Number(existingClaim.discount_value),
              is_direct_shop_visit: Number(existingClaim.is_direct_shop_visit) === 1,
              candidate_name: campaign.full_name,
              ward_number: campaign.ward_number,
              nagar_nigam_name: campaign.nagar_nigam_name || campaign.city_name,
              city_name: campaign.city_name,
              end_date: campaign.end_date,
            },
          };
        }

        // 2. Verify offer belongs strictly to THIS campaign & is active
        const offer = await tx.queryOne<{
          id: number;
          max_claims: number;
          is_active: number;
          product_name: string | null;
          discount_type: string;
          discount_value: number;
          is_direct_shop_visit: number;
          terms: string | null;
          validity_text: string | null;
          shop_name: string;
          shop_address: string;
        }>(
          `SELECT o.id, o.max_claims, o.is_active, o.product_name, o.discount_type, o.discount_value,
                  o.is_direct_shop_visit, o.terms, o.validity_text, ms.shop_name, ms.shop_address
           FROM offers o
           JOIN merchant_shops ms ON ms.id = o.merchant_shop_id
           WHERE o.id = ? AND o.campaign_id = ? AND o.candidate_id = ?`,
          [offerId, campaign.campaign_id, campaign.candidate_id]
        );

        if (!offer || Number(offer.is_active) !== 1) {
          return { kind: 'invalid_offer' as const };
        }

        const countRow = await tx.queryOne<{ total: number }>(
          'SELECT COUNT(*) AS total FROM coupon_claims WHERE offer_id = ?',
          [offer.id]
        );
        if (Number(countRow?.total || 0) >= Number(offer.max_claims)) {
          return { kind: 'limit_reached' as const };
        }

        const now = sqlNowUtc();
        const claimRes = await tx.execute(
          `INSERT INTO coupon_claims (campaign_id, candidate_id, offer_id, ward_number, mobile_number, consent_given, claimed_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`,
          [
            campaign.campaign_id,
            campaign.candidate_id,
            offer.id,
            campaign.ward_number,
            normalizedMobile,
            now,
          ]
        );

        let couponCode = generateCouponCode(campaign.ward_number);
        while (await tx.queryOne('SELECT id FROM coupons WHERE coupon_code = ?', [couponCode])) {
          couponCode = generateCouponCode(campaign.ward_number);
        }

        await tx.execute(
          `INSERT INTO coupons (coupon_code, claim_id, offer_id, campaign_id, candidate_id, status, issued_at)
           VALUES (?, ?, ?, ?, ?, 'issued', ?)`,
          [couponCode, claimRes.insertId, offer.id, campaign.campaign_id, campaign.candidate_id, now]
        );

        return {
          kind: 'created' as const,
          coupon: {
            coupon_code: couponCode,
            status: 'issued',
            issued_at: now,
            shop_name: offer.shop_name,
            shop_address: offer.shop_address,
            product_name: offer.product_name,
            discount_type: offer.discount_type,
            discount_value: Number(offer.discount_value),
            is_direct_shop_visit: Number(offer.is_direct_shop_visit) === 1,
            terms: offer.terms,
            validity_text: offer.validity_text,
            candidate_name: campaign.full_name,
            ward_number: campaign.ward_number,
            nagar_nigam_name: campaign.nagar_nigam_name || campaign.city_name,
            city_name: campaign.city_name,
            end_date: campaign.end_date,
          },
        };
      });

      if (claimOutcome.kind === 'invalid_offer') {
        res.status(404).json({ error: 'Selected offer is no longer active.' });
        return;
      }
      if (claimOutcome.kind === 'limit_reached') {
        res.status(409).json({ error: 'Maximum claim limit reached for this offer.' });
        return;
      }

      res.status(claimOutcome.kind === 'created' ? 201 : 200).json({
        alreadyClaimed: claimOutcome.kind === 'existing',
        coupon: claimOutcome.coupon,
      });
    } catch (err) {
      console.error('[public claim]', err);
      res.status(500).json({ error: 'Unable to process coupon claim.' });
    }
  });

  return router;
}
