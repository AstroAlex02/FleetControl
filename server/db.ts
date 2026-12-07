import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './security';

const dbPath = path.resolve(process.cwd(), process.env.DB_PATH || './data/miner-control.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS miners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      api_port INTEGER NOT NULL DEFAULT 4028,
      braiins_version TEXT NOT NULL CHECK(braiins_version IN ('v22', 'v23', 'v25')),
      connection_mode TEXT NOT NULL DEFAULT 'live' CHECK(connection_mode IN ('live', 'simulator')),
      miner_username TEXT NOT NULL DEFAULT 'root',
      miner_password_enc TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT 'Antminer S19 Pro',
      max_power_w INTEGER NOT NULL DEFAULT 3250,
      nominal_hashrate_ths REAL NOT NULL DEFAULT 110,
      state TEXT NOT NULL DEFAULT 'paused',
      current_hashrate_ths REAL NOT NULL DEFAULT 0,
      current_power_w REAL NOT NULL DEFAULT 45,
      temp_chip_c REAL NOT NULL DEFAULT 32,
      temp_board_c REAL NOT NULL DEFAULT 28,
      fan_speed_pct INTEGER NOT NULL DEFAULT 25,
      pool_url TEXT NOT NULL DEFAULT 'stratum+tcp://eu.stratum.braiins.com:3333',
      pool_worker TEXT NOT NULL DEFAULT 'worker.default',
      pool_password TEXT NOT NULL DEFAULT 'x',
      power_target_w INTEGER NOT NULL DEFAULT 3000,
      accepted_shares INTEGER NOT NULL DEFAULT 0,
      rejected_shares INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      last_seen_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      miner_id INTEGER NOT NULL REFERENCES miners(id) ON DELETE CASCADE,
      duration_minutes INTEGER NOT NULL,
      started_at TEXT,
      expires_at TEXT,
      stopped_at TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'active', 'expired', 'revoked')),
      pool_url TEXT NOT NULL,
      pool_worker TEXT NOT NULL,
      pool_password TEXT NOT NULL DEFAULT 'x',
      power_target_w INTEGER NOT NULL,
      avg_hashrate_ths REAL NOT NULL DEFAULT 0,
      peak_hashrate_ths REAL NOT NULL DEFAULT 0,
      total_energy_kwh REAL NOT NULL DEFAULT 0,
      estimated_sats REAL NOT NULL DEFAULT 0,
      accepted_shares INTEGER NOT NULL DEFAULT 0,
      rejected_shares INTEGER NOT NULL DEFAULT 0,
      sample_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS telemetry_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      miner_id INTEGER NOT NULL REFERENCES miners(id) ON DELETE CASCADE,
      assignment_id INTEGER REFERENCES assignments(id) ON DELETE SET NULL,
      timestamp TEXT NOT NULL,
      hashrate_ths REAL NOT NULL,
      power_w REAL NOT NULL,
      temp_chip_c REAL NOT NULL,
      temp_board_c REAL NOT NULL,
      fan_speed_pct INTEGER NOT NULL,
      pool_url TEXT NOT NULL,
      accepted_shares INTEGER NOT NULL,
      state TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      username TEXT NOT NULL,
      miner_id INTEGER REFERENCES miners(id) ON DELETE SET NULL,
      miner_name TEXT,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      default_pool_url TEXT NOT NULL DEFAULT 'stratum+tcp://eu.stratum.braiins.com:3333',
      default_pool_worker TEXT NOT NULL DEFAULT 'fleet',
      default_pool_password TEXT NOT NULL DEFAULT 'x',
      default_payout_address TEXT NOT NULL DEFAULT '',
      webapp_control_paused INTEGER NOT NULL DEFAULT 0
    );

    INSERT OR IGNORE INTO app_settings (id) VALUES (1);

    CREATE INDEX IF NOT EXISTS idx_telemetry_miner_ts ON telemetry_samples(miner_id, timestamp);
    CREATE INDEX IF NOT EXISTS idx_assignments_user_status ON assignments(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_assignments_miner_status ON assignments(miner_id, status);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, created_at);
  `);

  // Safe incremental schema migrations for existing SQLite databases
  const ensureColumn = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
    }
  };

  ensureColumn('users', 'saved_pool_url', 'TEXT');
  ensureColumn('users', 'saved_pool_worker', 'TEXT');
  ensureColumn('users', 'saved_pool_password', 'TEXT');
  ensureColumn('users', 'saved_payout_address', 'TEXT');
  ensureColumn('assignments', 'payout_address', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('assignments', 'config_confirmed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_settings', 'default_payout_address', "TEXT NOT NULL DEFAULT ''");

  // If ADMIN_PASSWORD is provided via environment variable, ensure admin user is synced
  const envAdminPass = process.env.ADMIN_PASSWORD?.trim();
  const envAdminUser = (process.env.ADMIN_USERNAME?.trim() || 'admin').toLowerCase();
  if (envAdminPass) {
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(envAdminUser) as
      | { id: number }
      | undefined;
    const hash = hashPassword(envAdminPass);
    if (existing) {
      db.prepare("UPDATE users SET password_hash = ?, role = 'admin', active = 1 WHERE id = ?").run(
        hash,
        existing.id
      );
    } else {
      db.prepare(
        "INSERT INTO users (username, display_name, password_hash, role, active) VALUES (?, 'Administrator', ?, 'admin', 1)"
      ).run(envAdminUser, hash);
    }
  }

  // Seed 3 simulator miners spanning Braiins OS v22, v23, and v25 if miners table is empty
  const minerCount = db.prepare('SELECT COUNT(*) as cnt FROM miners').get() as { cnt: number };
  if (minerCount.cnt === 0) {
    const insertMiner = db.prepare(`
      INSERT INTO miners (
        name, ip_address, api_port, braiins_version, connection_mode,
        miner_username, miner_password_enc, model, max_power_w, nominal_hashrate_ths,
        state, current_hashrate_ths, current_power_w, temp_chip_c, temp_board_c, fan_speed_pct,
        pool_url, pool_worker, power_target_w, accepted_shares, last_seen_at
      ) VALUES (?, ?, ?, ?, 'simulator', 'root', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const nowIso = new Date().toISOString();
    const m1 = insertMiner.run(
      'Rack A-01 · S19j Pro (BOS v22)',
      '192.168.10.101',
      4028,
      'v22',
      'Antminer S19j Pro',
      3050,
      104,
      'hashing',
      98.4,
      2880,
      67.2,
      54.8,
      62,
      'stratum+tcp://eu.stratum.braiins.com:3333',
      'fleet.rackA01',
      2900,
      1420,
      nowIso
    );
    const m2 = insertMiner.run(
      'Rack A-02 · S19 XP (BOS v23)',
      '192.168.10.102',
      50051,
      'v23',
      'Antminer S19 XP',
      3250,
      140,
      'hashing',
      131.6,
      3050,
      69.1,
      56.4,
      65,
      'stratum2+tcp://v2.stratum.braiins.com:3336',
      'fleet.rackA02',
      3050,
      2180,
      nowIso
    );
    const m3 = insertMiner.run(
      'Rack B-01 · S21 Pro (BOS v25)',
      '192.168.10.103',
      80,
      'v25',
      'Antminer S21 Pro',
      3510,
      234,
      'paused',
      0,
      0,
      33.5,
      29.0,
      0,
      'stratum+tcp://eu.stratum.braiins.com:3333',
      'fleet.rackB01',
      3200,
      640,
      nowIso
    );

    // Seed 18 historical telemetry samples (last 30 minutes) so charts render cleanly on first paint
    const insertSample = db.prepare(`
      INSERT INTO telemetry_samples (
        miner_id, assignment_id, timestamp, hashrate_ths, power_w, temp_chip_c, temp_board_c,
        fan_speed_pct, pool_url, accepted_shares, state
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedProfiles = [
      { id: Number(m1.lastInsertRowid), baseHr: 98.4, basePow: 2880, temp: 67.0, state: 'hashing', pool: 'stratum+tcp://eu.stratum.braiins.com:3333' },
      { id: Number(m2.lastInsertRowid), baseHr: 131.6, basePow: 3050, temp: 69.0, state: 'hashing', pool: 'stratum2+tcp://v2.stratum.braiins.com:3336' },
      { id: Number(m3.lastInsertRowid), baseHr: 0, basePow: 0, temp: 33.5, state: 'paused', pool: 'stratum+tcp://eu.stratum.braiins.com:3333' },
    ];

    const nowMs = Date.now();
    for (let i = 18; i >= 1; i--) {
      const ts = new Date(nowMs - i * 60_000).toISOString();
      for (const p of seedProfiles) {
        const wave = Math.sin(i * 0.6) * 0.018;
        const hr = p.state === 'hashing' ? Math.round(p.baseHr * (1 + wave) * 100) / 100 : 0;
        const pow = p.state === 'hashing' ? Math.round(p.basePow * (1 + wave * 0.4)) : p.basePow;
        const chip = Math.round((p.temp + Math.cos(i * 0.5) * 0.8) * 10) / 10;
        insertSample.run(
          p.id,
          ts,
          hr,
          pow,
          chip,
          Math.round((chip - 11) * 10) / 10,
          p.state === 'hashing' ? 63 : 25,
          p.pool,
          100 + (18 - i) * 5,
          p.state
        );
      }
    }
  }
}

export function writeAuditLog(params: {
  userId: number | null;
  username: string;
  minerId?: number | null;
  minerName?: string | null;
  action: string;
  details: string;
  ipAddress?: string | null;
}): void {
  db.prepare(`
    INSERT INTO audit_logs (user_id, username, miner_id, miner_name, action, details, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId ?? null,
    params.username,
    params.minerId ?? null,
    params.minerName ?? null,
    params.action,
    params.details,
    params.ipAddress ?? null,
    new Date().toISOString()
  );
}

export interface AppSettingsRow {
  defaultPoolUrl: string;
  defaultPoolWorker: string;
  defaultPoolPassword: string;
  defaultPayoutAddress: string;
  webappControlPaused: boolean;
}

export function getAppSettings(): AppSettingsRow {
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() as any;
  return {
    defaultPoolUrl: String(row?.default_pool_url || 'stratum+tcp://eu.stratum.braiins.com:3333'),
    defaultPoolWorker: String(row?.default_pool_worker || 'fleet'),
    defaultPoolPassword: String(row?.default_pool_password || 'x'),
    defaultPayoutAddress: String(row?.default_payout_address || ''),
    webappControlPaused: Boolean(row?.webapp_control_paused),
  };
}

export function updateAppSettings(patch: Partial<AppSettingsRow>): AppSettingsRow {
  const current = getAppSettings();
  const next = {
    defaultPoolUrl: patch.defaultPoolUrl ?? current.defaultPoolUrl,
    defaultPoolWorker: patch.defaultPoolWorker ?? current.defaultPoolWorker,
    defaultPoolPassword: patch.defaultPoolPassword ?? current.defaultPoolPassword,
    defaultPayoutAddress: patch.defaultPayoutAddress ?? current.defaultPayoutAddress,
    webappControlPaused: patch.webappControlPaused ?? current.webappControlPaused,
  };
  db.prepare(
    `UPDATE app_settings
     SET default_pool_url = ?, default_pool_worker = ?, default_pool_password = ?, default_payout_address = ?, webapp_control_paused = ?
     WHERE id = 1`
  ).run(
    next.defaultPoolUrl,
    next.defaultPoolWorker,
    next.defaultPoolPassword,
    next.defaultPayoutAddress,
    next.webappControlPaused ? 1 : 0
  );
  return next;
}

