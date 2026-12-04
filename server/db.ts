import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { DatabaseSync } from 'node:sqlite';

export type DbDialect = 'mysql' | 'sqlite';

export interface DbRunResult {
  insertId: number;
  affectedRows: number;
}

export interface DbExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<DbRunResult>;
}

let activeDialect: DbDialect = 'sqlite';
let mysqlPool: mysql.Pool | null = null;
let sqliteDb: DatabaseSync | null = null;

function isMysqlConfigured(): boolean {
  return Boolean(
    (process.env.DB_USER || '').trim() &&
      (process.env.DB_NAME || '').trim()
  );
}

export function getDialect(): DbDialect {
  return activeDialect;
}

export function sqlNowUtc(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function normalizeParams(params: unknown[] = []): (string | number | null | Uint8Array)[] {
  return params.map((val) => {
    if (val === undefined) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (val instanceof Date) return val.toISOString().slice(0, 19).replace('T', ' ');
    return val as string | number | null | Uint8Array;
  });
}

function createMysqlExecutor(conn: mysql.Pool | mysql.PoolConnection): DbExecutor {
  return {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const [rows] = await conn.execute(sql, normalizeParams(params));
      return rows as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const rows = await this.query<T>(sql, params);
      return rows.length > 0 ? rows[0] : null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
      const [result] = await conn.execute(sql, normalizeParams(params));
      const header = result as mysql.ResultSetHeader;
      return {
        insertId: Number(header.insertId || 0),
        affectedRows: Number(header.affectedRows || 0),
      };
    },
  };
}

function createSqliteExecutor(dbConn: DatabaseSync): DbExecutor {
  return {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = dbConn.prepare(sql);
      return stmt.all(...normalizeParams(params)) as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = dbConn.prepare(sql);
      const row = stmt.get(...normalizeParams(params)) as T | undefined;
      return row ?? null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
      const stmt = dbConn.prepare(sql);
      const info = stmt.run(...normalizeParams(params));
      return {
        insertId: Number(info.lastInsertRowid || 0),
        affectedRows: Number(info.changes || 0),
      };
    },
  };
}

export const db: DbExecutor = {
  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (activeDialect === 'mysql' && mysqlPool) {
      return createMysqlExecutor(mysqlPool).query<T>(sql, params);
    }
    if (!sqliteDb) throw new Error('Database not initialized');
    return createSqliteExecutor(sqliteDb).query<T>(sql, params);
  },
  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
    if (activeDialect === 'mysql' && mysqlPool) {
      return createMysqlExecutor(mysqlPool).queryOne<T>(sql, params);
    }
    if (!sqliteDb) throw new Error('Database not initialized');
    return createSqliteExecutor(sqliteDb).queryOne<T>(sql, params);
  },
  async execute(sql: string, params: unknown[] = []): Promise<DbRunResult> {
    if (activeDialect === 'mysql' && mysqlPool) {
      return createMysqlExecutor(mysqlPool).execute(sql, params);
    }
    if (!sqliteDb) throw new Error('Database not initialized');
    return createSqliteExecutor(sqliteDb).execute(sql, params);
  },
};

export async function withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  if (activeDialect === 'mysql' && mysqlPool) {
    const conn = await mysqlPool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(createMysqlExecutor(conn));
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  if (!sqliteDb) throw new Error('Database not initialized');
  sqliteDb.exec('BEGIN IMMEDIATE');
  try {
    const result = await fn(createSqliteExecutor(sqliteDb));
    sqliteDb.exec('COMMIT');
    return result;
  } catch (err) {
    sqliteDb.exec('ROLLBACK');
    throw err;
  }
}

const SQLITE_SCHEMA_STATEMENTS = [
  `PRAGMA foreign_keys = ON;`,
  `CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT 'Klyia Super Admin',
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    ward_number TEXT NOT NULL,
    nagar_nigam_name TEXT NOT NULL DEFAULT '',
    political_party TEXT NULL,
    city_name TEXT NOT NULL,
    description TEXT NOT NULL,
    photo_path TEXT NULL,
    video_path TEXT NULL,
    video_duration_sec REAL NULL,
    video_size_bytes INTEGER NULL,
    video_mime TEXT NULL,
    public_phone TEXT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL DEFAULT '2026-12-23',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS qr_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    qr_uid TEXT NOT NULL UNIQUE,
    candidate_id INTEGER NOT NULL UNIQUE,
    campaign_id INTEGER NOT NULL,
    target_slug TEXT NOT NULL UNIQUE,
    public_url TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS merchant_shops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_name TEXT NOT NULL,
    shop_address TEXT NOT NULL,
    contact_phone TEXT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    merchant_shop_id INTEGER NOT NULL,
    product_name TEXT NULL,
    discount_type TEXT NOT NULL DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'fixed')),
    discount_value REAL NOT NULL,
    is_direct_shop_visit INTEGER NOT NULL DEFAULT 0,
    terms TEXT NULL,
    validity_text TEXT NULL,
    max_claims INTEGER NOT NULL DEFAULT 500,
    terms_confirmed INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (merchant_shop_id) REFERENCES merchant_shops(id) ON DELETE RESTRICT ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS scan_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    qr_code_id INTEGER NOT NULL,
    campaign_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    ward_number TEXT NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_agent TEXT NULL,
    device_type TEXT NOT NULL DEFAULT 'mobile',
    scanned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (qr_code_id) REFERENCES qr_codes(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS coupon_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    offer_id INTEGER NOT NULL,
    ward_number TEXT NOT NULL,
    mobile_number TEXT NOT NULL,
    consent_given INTEGER NOT NULL DEFAULT 1,
    claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (campaign_id, mobile_number),
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE RESTRICT ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coupon_code TEXT NOT NULL UNIQUE,
    claim_id INTEGER NOT NULL UNIQUE,
    offer_id INTEGER NOT NULL,
    campaign_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'redeemed', 'expired')),
    issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    redeemed_at TEXT NULL,
    redeemed_by_admin_id INTEGER NULL,
    FOREIGN KEY (claim_id) REFERENCES coupon_claims(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (redeemed_by_admin_id) REFERENCES admin_users(id) ON DELETE SET NULL ON UPDATE CASCADE
  );`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_user_id INTEGER NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NULL,
    details_json TEXT NULL,
    ip_address TEXT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE SET NULL ON UPDATE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS idx_cand_ward_city ON candidates (ward_number, city_name);`,
  `CREATE INDEX IF NOT EXISTS idx_camp_cand ON campaigns (candidate_id);`,
  `CREATE INDEX IF NOT EXISTS idx_offers_camp_active ON offers (campaign_id, is_active);`,
  `CREATE INDEX IF NOT EXISTS idx_scan_cand_time ON scan_events (candidate_id, scanned_at);`,
  `CREATE INDEX IF NOT EXISTS idx_scan_camp_vis ON scan_events (campaign_id, visitor_hash);`,
  `CREATE INDEX IF NOT EXISTS idx_claim_cand_time ON coupon_claims (candidate_id, claimed_at);`,
  `CREATE INDEX IF NOT EXISTS idx_coupon_camp_status ON coupons (campaign_id, status);`,
  `CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs (created_at);`,
];

export async function initDatabase(): Promise<void> {
  if (isMysqlConfigured()) {
    activeDialect = 'mysql';
    const mysqlHost = (process.env.DB_HOST || '127.0.0.1').trim();
    const mysqlPort = Number.parseInt(process.env.DB_PORT || '3306', 10) || 3306;
    mysqlPool = mysql.createPool({
      host: mysqlHost,
      port: mysqlPort,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      connectTimeout: 10000,
      timezone: 'Z',
      dateStrings: true,
    });

    (mysqlPool as any).on('error', (err: unknown) => {
      console.error('[db] MySQL pool error:', err);
    });

    // Verify MySQL connectivity and safely create missing tables only (never drops data)
    const schemaPath = path.resolve(process.cwd(), 'database', 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      const statements = schemaSql
        .split(/;\s*\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('--'));
      const conn = await mysqlPool.getConnection();
      try {
        for (const stmt of statements) {
          await conn.query(stmt);
        }
        // Safe non-destructive column migrations for existing MySQL deployments
        const [nagarCols] = await conn.query<mysql.RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'candidates' AND COLUMN_NAME = 'nagar_nigam_name'`
        );
        if (nagarCols.length === 0) {
          await conn.query(
            `ALTER TABLE candidates ADD COLUMN nagar_nigam_name VARCHAR(160) NOT NULL DEFAULT '' AFTER ward_number`
          );
          await conn.query(
            `UPDATE candidates SET nagar_nigam_name = city_name WHERE nagar_nigam_name = '' AND city_name <> ''`
          );
        }
        const [offerCols] = await conn.query<mysql.RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offers' AND COLUMN_NAME = 'terms_confirmed'`
        );
        if (offerCols.length === 0) {
          await conn.query(
            `ALTER TABLE offers ADD COLUMN terms_confirmed TINYINT(1) NOT NULL DEFAULT 1 AFTER max_claims`
          );
        }
        const [partyCols] = await conn.query<mysql.RowDataPacket[]>(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'candidates' AND COLUMN_NAME = 'political_party'`
        );
        if (partyCols.length === 0) {
          await conn.query(
            `ALTER TABLE candidates ADD COLUMN political_party VARCHAR(160) NULL DEFAULT NULL AFTER nagar_nigam_name`
          );
        }
        const envEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
        const envPassword = (process.env.ADMIN_PASSWORD || '').trim();
        if (envEmail && envPassword) {
          const [existingAdmins] = await conn.query<mysql.RowDataPacket[]>(
            'SELECT id FROM admin_users WHERE email = ?',
            [envEmail]
          );
          if (existingAdmins.length === 0) {
            const salt = crypto.randomBytes(16).toString('hex');
            const derived = crypto.scryptSync(envPassword, salt, 64).toString('hex');
            const passwordHash = `${salt}:${derived}`;
            const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
            await conn.query(
              `INSERT INTO admin_users (email, name, password_hash, is_active, last_login_at, created_at, updated_at)
               VALUES (?, 'Klyia Super Admin', ?, 1, NULL, ?, ?)`,
              [envEmail, passwordHash, now, now]
            );
            console.log('[db] Seeded initial Super Admin from environment ADMIN_EMAIL:', envEmail);
          }
        }
      } finally {
        conn.release();
      }
    }
    console.log('[db] Connected to MySQL 8 database:', process.env.DB_NAME);
    return;
  }

  activeDialect = 'sqlite';
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbFilePath = path.join(dataDir, 'klyia.db');
  sqliteDb = new DatabaseSync(dbFilePath);
  for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
    sqliteDb.exec(stmt);
  }

  // Safe non-destructive column migrations for existing SQLite databases
  const candCols = sqliteDb.prepare(`PRAGMA table_info(candidates)`).all() as Array<{ name: string }>;
  if (!candCols.some((col) => col.name === 'nagar_nigam_name')) {
    sqliteDb.exec(`ALTER TABLE candidates ADD COLUMN nagar_nigam_name TEXT NOT NULL DEFAULT ''`);
    sqliteDb.exec(`UPDATE candidates SET nagar_nigam_name = city_name WHERE nagar_nigam_name = ''`);
  }
  if (!candCols.some((col) => col.name === 'political_party')) {
    sqliteDb.exec(`ALTER TABLE candidates ADD COLUMN political_party TEXT NULL`);
  }
  const offCols = sqliteDb.prepare(`PRAGMA table_info(offers)`).all() as Array<{ name: string }>;
  if (!offCols.some((col) => col.name === 'terms_confirmed')) {
    sqliteDb.exec(`ALTER TABLE offers ADD COLUMN terms_confirmed INTEGER NOT NULL DEFAULT 1`);
  }

  const envEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const envPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (envEmail && envPassword && sqliteDb) {
    const existing = sqliteDb.prepare('SELECT id FROM admin_users WHERE email = ?').get(envEmail);
    if (!existing) {
      const salt = crypto.randomBytes(16).toString('hex');
      const derived = crypto.scryptSync(envPassword, salt, 64).toString('hex');
      const passwordHash = `${salt}:${derived}`;
      const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
      sqliteDb.prepare(
        `INSERT INTO admin_users (email, name, password_hash, is_active, last_login_at, created_at, updated_at)
         VALUES (?, 'Klyia Super Admin', ?, 1, NULL, ?, ?)`
      ).run(envEmail, passwordHash, now, now);
      console.log('[db] Seeded initial SQLite Super Admin from environment ADMIN_EMAIL:', envEmail);
    }
  }

  console.log('[db] Connected to embedded relational SQLite database:', dbFilePath);
}

export async function exportDatabaseBackup(): Promise<Record<string, unknown>> {
  const tables = [
    'candidates',
    'campaigns',
    'qr_codes',
    'merchant_shops',
    'offers',
    'scan_events',
    'coupon_claims',
    'coupons',
    'audit_logs',
  ];
  const snapshot: Record<string, unknown> = {
    platform: 'Klyia Scan & Connect',
    dialect: activeDialect,
    exported_at: new Date().toISOString(),
    tables: {},
  };
  const tableMap: Record<string, unknown[]> = {};
  for (const table of tables) {
    const rows = await db.query(`SELECT * FROM ${table} ORDER BY id ASC`);
    tableMap[table] = rows;
  }
  snapshot.tables = tableMap;
  return snapshot;
}

export async function testDatabaseConnection(): Promise<{
  ok: boolean;
  dialect: DbDialect;
  latencyMs: number;
}> {
  const startedAt = Date.now();
  try {
    if (activeDialect === 'mysql' && mysqlPool) {
      await mysqlPool.query('SELECT 1 AS ok');
    } else if (sqliteDb) {
      sqliteDb.prepare('SELECT 1 AS ok').get();
    } else {
      throw new Error('Database not initialized');
    }
    return {
      ok: true,
      dialect: activeDialect,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch (err) {
    console.error('[db] Database health check failed:', err);
    return {
      ok: false,
      dialect: activeDialect,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }
}

export async function closeDatabase(): Promise<void> {
  if (mysqlPool) {
    try {
      await mysqlPool.end();
    } catch (e) {
      console.error('[db] Error closing MySQL pool:', e);
    }
    mysqlPool = null;
  }
  if (sqliteDb) {
    try {
      sqliteDb.close();
    } catch (e) {
      console.error('[db] Error closing SQLite db:', e);
    }
    sqliteDb = null;
  }
}

