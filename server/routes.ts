import express, { type NextFunction, type Request, type Response } from 'express';
import { db, getAppSettings, updateAppSettings, writeAuditLog } from './db';
import {
  encryptMinerPassword,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
  type TokenPayload,
} from './security';
import { BraiinsAdapter, type MinerDeviceRecord } from './braiins/adapter';
import {
  buildDefaultMinerWorker,
  getBraiinsProtocolInfo,
  isLeaseExpired,
  sanitizeDeviceWorkerName,
  validateMinerHost,
  validatePayoutAddress,
  validatePoolUrl,
} from '../src/shared/miningMath';
import { buildLogExportFilename, formatAuditLogsForDownload } from '../src/shared/logExport';
import type {
  AssignmentStatus,
  AuthUser,
  BraiinsVersion,
  Miner,
  MinerAssignment,
  MinerConnectionMode,
  MinerOperatingState,
} from '../src/shared/types';

interface AuthedRequest extends Request {
  auth?: TokenPayload & { displayName: string };
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isEnvAdminConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD?.trim());
}

function hasAnyAdminInDb(): boolean {
  const row = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as { cnt: number };
  return row.cnt > 0;
}

function mapUserRow(row: any): AuthUser {
  return {
    id: Number(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    role: row.role,
    active: Boolean(row.active),
    createdAt: String(row.created_at),
    savedPoolUrl: row.saved_pool_url ? String(row.saved_pool_url) : null,
    savedPoolWorker: row.saved_pool_worker ? String(row.saved_pool_worker) : null,
    savedPoolPassword: row.saved_pool_password ? String(row.saved_pool_password) : null,
    savedPayoutAddress: row.saved_payout_address ? String(row.saved_payout_address) : null,
  };
}

function mapMinerRow(row: any, activeAssignmentRow?: any): Miner {
  return {
    id: Number(row.id),
    name: String(row.name),
    ipAddress: String(row.ip_address),
    apiPort: Number(row.api_port),
    braiinsVersion: row.braiins_version as BraiinsVersion,
    connectionMode: row.connection_mode as MinerConnectionMode,
    minerUsername: String(row.miner_username || 'root'),
    hasPassword: Boolean(row.miner_password_enc),
    model: String(row.model),
    maxPowerW: Number(row.max_power_w),
    nominalHashrateThs: Number(row.nominal_hashrate_ths),
    state: row.state as MinerOperatingState,
    currentHashrateThs: Number(row.current_hashrate_ths),
    currentPowerW: Number(row.current_power_w),
    tempChipC: Number(row.temp_chip_c),
    tempBoardC: Number(row.temp_board_c),
    fanSpeedPct: Number(row.fan_speed_pct),
    poolUrl: String(row.pool_url),
    poolWorker: String(row.pool_worker),
    powerTargetW: Number(row.power_target_w),
    acceptedShares: Number(row.accepted_shares),
    rejectedShares: Number(row.rejected_shares),
    lastError: row.last_error ? String(row.last_error) : null,
    lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
    createdAt: String(row.created_at),
    activeAssignment: activeAssignmentRow
      ? {
          id: Number(activeAssignmentRow.id),
          userId: Number(activeAssignmentRow.user_id),
          username: String(activeAssignmentRow.username),
          displayName: String(activeAssignmentRow.display_name),
          status: activeAssignmentRow.status as AssignmentStatus,
          durationMinutes: Number(activeAssignmentRow.duration_minutes),
          startedAt: activeAssignmentRow.started_at ? String(activeAssignmentRow.started_at) : null,
          expiresAt: activeAssignmentRow.expires_at ? String(activeAssignmentRow.expires_at) : null,
        }
      : null,
  };
}

function toDeviceRecord(row: any): MinerDeviceRecord {
  return {
    id: Number(row.id),
    name: String(row.name),
    ipAddress: String(row.ip_address),
    apiPort: Number(row.api_port),
    braiinsVersion: row.braiins_version as BraiinsVersion,
    connectionMode: row.connection_mode as MinerConnectionMode,
    minerUsername: String(row.miner_username || 'root'),
    minerPasswordEnc: String(row.miner_password_enc || ''),
    model: String(row.model),
    maxPowerW: Number(row.max_power_w),
    nominalHashrateThs: Number(row.nominal_hashrate_ths),
    state: row.state as MinerOperatingState,
    currentHashrateThs: Number(row.current_hashrate_ths),
    currentPowerW: Number(row.current_power_w),
    tempChipC: Number(row.temp_chip_c),
    tempBoardC: Number(row.temp_board_c),
    fanSpeedPct: Number(row.fan_speed_pct),
    poolUrl: String(row.pool_url),
    poolWorker: String(row.pool_worker),
    poolPassword: String(row.pool_password || 'x'),
    powerTargetW: Number(row.power_target_w),
    acceptedShares: Number(row.accepted_shares),
    rejectedShares: Number(row.rejected_shares),
  };
}

function mapAssignmentRow(row: any): MinerAssignment {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    username: String(row.username),
    displayName: String(row.display_name),
    minerId: Number(row.miner_id),
    minerName: String(row.miner_name),
    minerModel: String(row.miner_model),
    braiinsVersion: row.braiins_version as BraiinsVersion,
    durationMinutes: Number(row.duration_minutes),
    startedAt: row.started_at ? String(row.started_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    stoppedAt: row.stopped_at ? String(row.stopped_at) : null,
    status: row.status as AssignmentStatus,
    poolUrl: String(row.pool_url),
    poolWorker: String(row.pool_worker),
    poolPassword: String(row.pool_password || 'x'),
    payoutAddress: String(row.payout_address || ''),
    configConfirmed: Boolean(row.config_confirmed),
    powerTargetW: Number(row.power_target_w),
    avgHashrateThs: Number(row.avg_hashrate_ths),
    peakHashrateThs: Number(row.peak_hashrate_ths),
    totalEnergyKwh: Number(row.total_energy_kwh),
    estimatedSats: Number(row.estimated_sats),
    acceptedShares: Number(row.accepted_shares),
    rejectedShares: Number(row.rejected_shares),
    sampleCount: Number(row.sample_count),
    createdAt: String(row.created_at),
  };
}

function ensureWebAppControlActive(res: Response): boolean {
  if (getAppSettings().webappControlPaused) {
    res.status(423).json({
      error: 'Hauptschalter aktiv: Web-App-Steuerung ist pausiert (Direktsteuerung über Braiins OS).',
    });
    return false;
  }
  return true;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Nicht angemeldet.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sitzung abgelaufen oder ungültig.' });
    return;
  }
  const userRow = db
    .prepare('SELECT id, username, display_name, role, active FROM users WHERE id = ?')
    .get(payload.userId) as any;
  if (!userRow || !userRow.active) {
    res.status(401).json({ error: 'Benutzerkonto deaktiviert oder nicht gefunden.' });
    return;
  }
  req.auth = {
    ...payload,
    role: userRow.role,
    username: String(userRow.username),
    displayName: String(userRow.display_name),
  };
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'admin') {
    res.status(403).json({ error: 'Administratorrechte erforderlich.' });
    return;
  }
  next();
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // ==========================================================================
  // Auth & First-Run Admin Bootstrap
  // ==========================================================================
  router.get('/auth/status', (req: AuthedRequest, res: Response) => {
    const needsAdminSetup = !isEnvAdminConfigured() && !hasAnyAdminInDb();
    let user: AuthUser | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const payload = verifyToken(authHeader.slice(7).trim());
      if (payload) {
        const row = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(payload.userId) as any;
        if (row) user = mapUserRow(row);
      }
    }
    res.json({ needsAdminSetup, user });
  });

  router.post('/auth/bootstrap-admin', (req: Request, res: Response) => {
    if (isEnvAdminConfigured() || hasAnyAdminInDb()) {
      res.status(403).json({ error: 'Administrator-Konto ist bereits eingerichtet.' });
      return;
    }
    const username = String(req.body?.username || 'admin').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || 'Administrator').trim() || 'Administrator';

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Benutzername muss 3–32 Zeichen lang sein (a-z, 0-9, _, ., -).' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Passwort muss mindestens 6 Zeichen lang sein.' });
      return;
    }

    const hash = hashPassword(password);
    const result = db
      .prepare(
        "INSERT INTO users (username, display_name, password_hash, role, active) VALUES (?, ?, ?, 'admin', 1)"
      )
      .run(username, displayName, hash);
    const userId = Number(result.lastInsertRowid);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;

    writeAuditLog({
      userId,
      username,
      action: 'ADMIN_BOOTSTRAPPED',
      details: 'Initiales Administrator-Konto erstellt.',
      ipAddress: getClientIp(req),
    });

    const token = signToken({ userId, username, role: 'admin' });
    res.status(201).json({ token, user: mapUserRow(row) });
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) {
      res.status(400).json({ error: 'Benutzername und Passwort sind erforderlich.' });
      return;
    }

    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
    if (!row || !row.active || !verifyPassword(password, String(row.password_hash))) {
      res.status(401).json({ error: 'Ungültige Anmeldedaten.' });
      return;
    }

    const user = mapUserRow(row);
    const token = signToken({ userId: user.id, username: user.username, role: user.role });

    writeAuditLog({
      userId: user.id,
      username: user.username,
      action: 'USER_LOGIN',
      details: `Anmeldung als ${user.role === 'admin' ? 'Administrator' : 'Benutzer'} erfolgreich.`,
      ipAddress: getClientIp(req),
    });

    res.json({ token, user });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'USER_LOGOUT',
      details: 'Benutzer hat sich abgemeldet.',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // ==========================================================================
  // Admin Routes (Fleet Monitoring, Miner CRUD, User Management, Leases, Logs)
  // ==========================================================================
  router.get('/admin/overview', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const minerRows = db.prepare('SELECT * FROM miners ORDER BY id ASC').all() as any[];
    const leaseRows = db
      .prepare(
        `SELECT a.*, u.username, u.display_name
         FROM assignments a
         JOIN users u ON u.id = a.user_id
         WHERE a.status IN ('active', 'pending')`
      )
      .all() as any[];

    const leaseByMiner = new Map<number, any>();
    for (const l of leaseRows) {
      leaseByMiner.set(Number(l.miner_id), l);
    }

    const miners = minerRows.map((m) => mapMinerRow(m, leaseByMiner.get(Number(m.id))));
    const recentSamples = db
      .prepare(
        `SELECT t.*, m.name as miner_name
         FROM telemetry_samples t
         JOIN miners m ON m.id = t.miner_id
         ORDER BY t.id DESC
         LIMIT 360`
      )
      .all() as any[];

    const samples = recentSamples.reverse().map((s) => ({
      id: Number(s.id),
      minerId: Number(s.miner_id),
      minerName: String(s.miner_name),
      assignmentId: s.assignment_id ? Number(s.assignment_id) : null,
      timestamp: String(s.timestamp),
      hashrateThs: Number(s.hashrate_ths),
      powerW: Number(s.power_w),
      tempChipC: Number(s.temp_chip_c),
      tempBoardC: Number(s.temp_board_c),
      fanSpeedPct: Number(s.fan_speed_pct),
      poolUrl: String(s.pool_url),
      acceptedShares: Number(s.accepted_shares),
      state: s.state as MinerOperatingState,
    }));

    const activeAssignmentsCount = leaseRows.filter((l) => l.status === 'active').length;
    res.json({ miners, samples, activeAssignmentsCount, settings: getAppSettings() });
  });

  // Global Default Pool & Master Switch ("Hauptschalter")
  router.get('/admin/settings', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
    res.json({ settings: getAppSettings() });
  });

  router.put('/admin/settings', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const poolCheck = validatePoolUrl(String(req.body?.defaultPoolUrl || ''));
    const defaultPoolWorker = String(req.body?.defaultPoolWorker || 'fleet').trim() || 'fleet';
    const defaultPoolPassword = String(req.body?.defaultPoolPassword || 'x').trim() || 'x';
    const rawPayout = String(req.body?.defaultPayoutAddress ?? '').trim();

    if (!poolCheck.valid) {
      res.status(400).json({ error: poolCheck.error });
      return;
    }

    let normalizedPayout = '';
    if (rawPayout) {
      const payoutCheck = validatePayoutAddress(rawPayout);
      if (!payoutCheck.valid) {
        res.status(400).json({ error: payoutCheck.error });
        return;
      }
      normalizedPayout = payoutCheck.normalized;
    }

    const settings = updateAppSettings({
      defaultPoolUrl: poolCheck.normalized,
      defaultPoolWorker,
      defaultPoolPassword,
      defaultPayoutAddress: normalizedPayout,
    });

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'SETTINGS_UPDATED',
      details: `Default-Konfiguration aktualisiert: Pool ${settings.defaultPoolUrl}, Worker-Präfix ${settings.defaultPoolWorker}${settings.defaultPayoutAddress ? `, Default-Auszahlung ${settings.defaultPayoutAddress}` : ''}.`,
      ipAddress: getClientIp(req),
    });

    res.json({ settings });
  });

  router.post('/admin/apply-defaults-idle', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    if (!ensureWebAppControlActive(res)) return;

    let settings = getAppSettings();
    if (
      req.body?.defaultPoolUrl !== undefined ||
      req.body?.defaultPoolWorker !== undefined ||
      req.body?.defaultPoolPassword !== undefined ||
      req.body?.defaultPayoutAddress !== undefined
    ) {
      const poolCheck = validatePoolUrl(String(req.body?.defaultPoolUrl ?? settings.defaultPoolUrl));
      if (!poolCheck.valid) {
        res.status(400).json({ error: poolCheck.error });
        return;
      }
      const rawPayout = String(req.body?.defaultPayoutAddress ?? settings.defaultPayoutAddress).trim();
      let normalizedPayout = '';
      if (rawPayout) {
        const payoutCheck = validatePayoutAddress(rawPayout);
        if (!payoutCheck.valid) {
          res.status(400).json({ error: payoutCheck.error });
          return;
        }
        normalizedPayout = payoutCheck.normalized;
      }
      settings = updateAppSettings({
        defaultPoolUrl: poolCheck.normalized,
        defaultPoolWorker: String(req.body?.defaultPoolWorker ?? settings.defaultPoolWorker).trim() || 'fleet',
        defaultPoolPassword: String(req.body?.defaultPoolPassword ?? settings.defaultPoolPassword).trim() || 'x',
        defaultPayoutAddress: normalizedPayout,
      });
    }

    const totalRow = db.prepare('SELECT COUNT(*) as cnt FROM miners').get() as { cnt: number };
    const idleRows = db
      .prepare(
        `SELECT m.*
         FROM miners m
         WHERE NOT EXISTS (
           SELECT 1 FROM assignments a
           WHERE a.miner_id = m.id AND a.status IN ('active', 'pending')
         )
         ORDER BY m.id ASC`
      )
      .all() as any[];

    const results: Array<{ minerId: number; minerName: string; workerName: string; ok: boolean; message: string }> = [];
    for (const row of idleRows) {
      const device = toDeviceRecord(row);
      const workerName = buildDefaultMinerWorker(settings.defaultPoolWorker, device.name);
      const poolRes = await BraiinsAdapter.setPool(
        device,
        settings.defaultPoolUrl,
        workerName,
        settings.defaultPoolPassword
      );
      db.prepare('UPDATE miners SET pool_url = ?, pool_worker = ?, pool_password = ? WHERE id = ?').run(
        settings.defaultPoolUrl,
        workerName,
        settings.defaultPoolPassword,
        device.id
      );
      results.push({
        minerId: device.id,
        minerName: device.name,
        workerName,
        ok: poolRes.ok,
        message: poolRes.message,
      });
    }

    const skippedCount = Math.max(0, Number(totalRow.cnt) - idleRows.length);
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'DEFAULTS_APPLIED_IDLE_MINERS',
      details: `Admin-Default-Einstellungen (${settings.defaultPoolUrl}) ohne App-Pause auf ${idleRows.length} ungenutzte(n) Miner angewendet (${skippedCount} zugewiesene Miner übersprungen).`,
      ipAddress: getClientIp(req),
    });

    res.json({
      settings,
      appliedCount: idleRows.length,
      skippedCount,
      results,
      message:
        idleRows.length > 0
          ? `Default-Einstellungen auf ${idleRows.length} ungenutzte(n) Miner übernommen (${skippedCount} zugewiesene Miner unverändert).`
          : 'Keine ungenutzten Miner gefunden – Einstellungen wurden dennoch als Default gespeichert.',
    });
  });

  router.post('/admin/master-switch/enable', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    let settings = getAppSettings();
    if (req.body?.defaultPoolUrl) {
      const poolCheck = validatePoolUrl(String(req.body.defaultPoolUrl));
      if (!poolCheck.valid) {
        res.status(400).json({ error: poolCheck.error });
        return;
      }
      const rawPayout = String(req.body?.defaultPayoutAddress ?? settings.defaultPayoutAddress).trim();
      let normalizedPayout = settings.defaultPayoutAddress;
      if (req.body?.defaultPayoutAddress !== undefined) {
        if (rawPayout) {
          const payoutCheck = validatePayoutAddress(rawPayout);
          if (!payoutCheck.valid) {
            res.status(400).json({ error: payoutCheck.error });
            return;
          }
          normalizedPayout = payoutCheck.normalized;
        } else {
          normalizedPayout = '';
        }
      }
      settings = updateAppSettings({
        defaultPoolUrl: poolCheck.normalized,
        defaultPoolWorker: String(req.body?.defaultPoolWorker || settings.defaultPoolWorker).trim() || 'fleet',
        defaultPoolPassword: String(req.body?.defaultPoolPassword || settings.defaultPoolPassword).trim() || 'x',
        defaultPayoutAddress: normalizedPayout,
      });
    }

    const activeLeases = db
      .prepare(
        `SELECT a.*, u.username, m.name as miner_name
         FROM assignments a
         JOIN users u ON u.id = a.user_id
         JOIN miners m ON m.id = a.miner_id
         WHERE a.status IN ('active', 'pending')`
      )
      .all() as any[];

    const nowIso = new Date().toISOString();
    for (const lease of activeLeases) {
      db.prepare("UPDATE assignments SET status = 'revoked', stopped_at = ? WHERE id = ?").run(nowIso, lease.id);
      writeAuditLog({
        userId: Number(lease.user_id),
        username: String(lease.username),
        minerId: Number(lease.miner_id),
        minerName: String(lease.miner_name),
        action: 'MASTER_SWITCH_REVOKED_LEASE',
        details: `Zuweisung durch Admin-Hauptschalter (${req.auth!.username}) beendet.`,
        ipAddress: getClientIp(req),
      });
    }

    const minerRows = db.prepare('SELECT * FROM miners ORDER BY id ASC').all() as any[];
    const results: Array<{ minerId: number; minerName: string; workerName: string; ok: boolean; message: string }> = [];

    for (const row of minerRows) {
      const device = toDeviceRecord(row);
      const workerName = sanitizeDeviceWorkerName(device.name);
      const poolRes = await BraiinsAdapter.setPool(
        device,
        settings.defaultPoolUrl,
        workerName,
        settings.defaultPoolPassword
      );
      db.prepare('UPDATE miners SET pool_url = ?, pool_worker = ?, pool_password = ? WHERE id = ?').run(
        settings.defaultPoolUrl,
        workerName,
        settings.defaultPoolPassword,
        device.id
      );
      results.push({
        minerId: device.id,
        minerName: device.name,
        workerName,
        ok: poolRes.ok,
        message: poolRes.message,
      });
    }

    const updatedSettings = updateAppSettings({ webappControlPaused: true });
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'MASTER_SWITCH_ENABLED',
      details: `Hauptschalter aktiviert: Default-Pool (${updatedSettings.defaultPoolUrl}) mit Gerätenamen als Worker auf ${minerRows.length} Miner angewendet und Web-App-Steuerung pausiert.`,
      ipAddress: getClientIp(req),
    });

    res.json({
      settings: updatedSettings,
      results,
      message: `Hauptschalter aktiv: ${minerRows.length} Miner auf Default-Pool mit Gerätenamen als Worker umgestellt. Web-App-Steuerung pausiert.`,
    });
  });

  router.post('/admin/master-switch/disable', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const updatedSettings = updateAppSettings({ webappControlPaused: false });
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'MASTER_SWITCH_DISABLED',
      details: 'Hauptschalter deaktiviert: Web-App-Steuerung wieder freigegeben.',
      ipAddress: getClientIp(req),
    });
    res.json({
      settings: updatedSettings,
      message: 'Web-App-Steuerung wieder aktiviert.',
    });
  });

  router.post('/admin/miners', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const name = String(req.body?.name || '').trim();
    const hostCheck = validateMinerHost(String(req.body?.ipAddress || ''));
    const braiinsVersion = String(req.body?.braiinsVersion || 'v25') as BraiinsVersion;
    const connectionMode = (String(req.body?.connectionMode || 'live') === 'simulator'
      ? 'simulator'
      : 'live') as MinerConnectionMode;

    if (!name) {
      res.status(400).json({ error: 'Miner-Name darf nicht leer sein.' });
      return;
    }
    if (!hostCheck.valid) {
      res.status(400).json({ error: hostCheck.error });
      return;
    }
    if (!['v22', 'v23', 'v25'].includes(braiinsVersion)) {
      res.status(400).json({ error: 'Ungültige Braiins OS Version.' });
      return;
    }

    const proto = getBraiinsProtocolInfo(braiinsVersion);
    const apiPort = Math.max(1, Math.min(65535, Number(req.body?.apiPort) || proto.defaultPort));
    const minerUsername = String(req.body?.minerUsername || 'root').trim() || 'root';
    const minerPasswordEnc = encryptMinerPassword(String(req.body?.minerPassword || ''));
    const model = String(req.body?.model || 'Antminer S19 Pro').trim() || 'Antminer S19 Pro';
    const maxPowerW = Math.max(500, Math.min(15000, Number(req.body?.maxPowerW) || 3250));
    const nominalHashrateThs = Math.max(10, Math.min(1000, Number(req.body?.nominalHashrateThs) || 110));
    const powerTargetW = Math.min(maxPowerW, Math.max(500, Number(req.body?.powerTargetW) || maxPowerW));

    const result = db
      .prepare(
        `INSERT INTO miners (
          name, ip_address, api_port, braiins_version, connection_mode,
          miner_username, miner_password_enc, model, max_power_w, nominal_hashrate_ths,
          state, power_target_w, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paused', ?, ?)`
      )
      .run(
        name,
        hostCheck.normalized,
        apiPort,
        braiinsVersion,
        connectionMode,
        minerUsername,
        minerPasswordEnc,
        model,
        maxPowerW,
        nominalHashrateThs,
        powerTargetW,
        connectionMode === 'simulator' ? new Date().toISOString() : null
      );

    const minerId = Number(result.lastInsertRowid);
    const row = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId);

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId,
      minerName: name,
      action: 'MINER_ADDED',
      details: `Miner hinzugefügt (${hostCheck.normalized}:${apiPort}, Braiins OS ${braiinsVersion}, Modus: ${connectionMode}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ miner: mapMinerRow(row) });
  });

  router.post('/admin/miners/:id/test', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    const minerId = Number(req.params.id);
    const row = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId) as any;
    if (!row) {
      res.status(404).json({ error: 'Miner nicht gefunden.' });
      return;
    }
    const snap = await BraiinsAdapter.fetchStats(toDeviceRecord(row));
    res.json({
      ok: snap.ok,
      state: snap.state,
      hashrateThs: snap.hashrateThs,
      powerW: snap.powerW,
      tempChipC: snap.tempChipC,
      poolUrl: snap.poolUrl,
      error: snap.error || null,
    });
  });

  // Admin can control ONLY unassigned miners (when a user holds an active/pending lease, Admin is strictly read-only)
  router.post('/admin/miners/:id/action', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    if (!ensureWebAppControlActive(res)) return;
    const minerId = Number(req.params.id);
    const action = String(req.body?.action || '');
    const row = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId) as any;
    if (!row) {
      res.status(404).json({ error: 'Miner nicht gefunden.' });
      return;
    }

    const activeLease = db
      .prepare("SELECT id, user_id FROM assignments WHERE miner_id = ? AND status IN ('active', 'pending')")
      .get(minerId) as any;
    if (activeLease) {
      res.status(403).json({
        error:
          'Dieser Miner ist einem Benutzer zugewiesen. Während einer aktiven Zuweisung hat der Administrator nur Überwachungszugriff.',
      });
      return;
    }

    const device = toDeviceRecord(row);
    if (action === 'start') {
      const result = await BraiinsAdapter.startMining(device);
      if (!result.ok) {
        res.status(502).json({ error: result.message });
        return;
      }
      db.prepare("UPDATE miners SET state = 'hashing' WHERE id = ?").run(minerId);
      writeAuditLog({
        userId: req.auth!.userId,
        username: req.auth!.username,
        minerId,
        minerName: device.name,
        action: 'ADMIN_MINER_STARTED',
        details: result.message,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, message: result.message });
      return;
    }
    if (action === 'pause') {
      const result = await BraiinsAdapter.pauseMining(device);
      if (!result.ok) {
        res.status(502).json({ error: result.message });
        return;
      }
      db.prepare("UPDATE miners SET state = 'paused', current_hashrate_ths = 0, current_power_w = 0 WHERE id = ?").run(
        minerId
      );
      writeAuditLog({
        userId: req.auth!.userId,
        username: req.auth!.username,
        minerId,
        minerName: device.name,
        action: 'ADMIN_MINER_PAUSED',
        details: result.message,
        ipAddress: getClientIp(req),
      });
      res.json({ ok: true, message: result.message });
      return;
    }

    res.status(400).json({ error: 'Unbekannte Aktion.' });
  });

  router.delete('/admin/miners/:id', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const minerId = Number(req.params.id);
    const row = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId) as any;
    if (!row) {
      res.status(404).json({ error: 'Miner nicht gefunden.' });
      return;
    }
    db.prepare('DELETE FROM miners WHERE id = ?').run(minerId);
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerName: String(row.name),
      action: 'MINER_DELETED',
      details: `Miner ${row.name} (${row.ip_address}) entfernt.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Users CRUD (lists all system accounts including Admin for filtering & inspection)
  router.get('/admin/users', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare("SELECT * FROM users ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, id DESC")
      .all() as any[];
    res.json({ users: rows.map(mapUserRow) });
  });

  router.post('/admin/users', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const displayName = String(req.body?.displayName || '').trim() || username;
    const password = String(req.body?.password || '');

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Benutzername muss 3–32 Zeichen lang sein (a-z, 0-9, _, ., -).' });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({ error: 'Passwort muss mindestens 4 Zeichen lang sein.' });
      return;
    }
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      res.status(409).json({ error: 'Dieser Benutzername existiert bereits.' });
      return;
    }

    const settings = getAppSettings();
    const rawDefaultPoolUrl = String(req.body?.defaultPoolUrl || '').trim();
    let savedPoolUrl = settings.defaultPoolUrl;
    if (rawDefaultPoolUrl) {
      const poolCheck = validatePoolUrl(rawDefaultPoolUrl);
      if (!poolCheck.valid) {
        res.status(400).json({ error: poolCheck.error });
        return;
      }
      savedPoolUrl = poolCheck.normalized;
    }

    const rawDefaultPayout = String(req.body?.defaultPayoutAddress || '').trim();
    let savedPayoutAddress: string | null = settings.defaultPayoutAddress || null;
    if (rawDefaultPayout) {
      const payoutCheck = validatePayoutAddress(rawDefaultPayout);
      if (!payoutCheck.valid) {
        res.status(400).json({ error: payoutCheck.error });
        return;
      }
      savedPayoutAddress = payoutCheck.normalized;
    }

    const rawDefaultWorker = String(req.body?.defaultPoolWorker || '').trim();
    const savedPoolWorker =
      rawDefaultWorker || (settings.defaultPoolWorker ? `${settings.defaultPoolWorker}.${username}` : username);
    const rawDefaultPassword = String(req.body?.defaultPoolPassword || '').trim();
    const savedPoolPassword = rawDefaultPassword || settings.defaultPoolPassword || 'x';

    const result = db
      .prepare(
        `INSERT INTO users (
          username, display_name, password_hash, role, active,
          saved_pool_url, saved_pool_worker, saved_pool_password, saved_payout_address
        ) VALUES (?, ?, ?, 'user', 1, ?, ?, ?, ?)`
      )
      .run(
        username,
        displayName,
        hashPassword(password),
        savedPoolUrl,
        savedPoolWorker,
        savedPoolPassword,
        savedPayoutAddress
      );
    const newId = Number(result.lastInsertRowid);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(newId);

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'USER_CREATED',
      details: `Neuen Benutzer '${username}' (${displayName}) mit Default-Pool ${savedPoolUrl}${savedPayoutAddress ? ` & Auszahlung ${savedPayoutAddress}` : ''} angelegt.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ user: mapUserRow(row) });
  });

  router.delete('/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const userId = Number(req.params.id);
    const row = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'user'").get(userId) as any;
    if (!row) {
      res.status(404).json({ error: 'Benutzer nicht gefunden.' });
      return;
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      action: 'USER_DELETED',
      details: `Benutzer '${row.username}' gelöscht.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // Assignments / Leases (1 or multiple miners assigned to a user with time limit)
  router.get('/admin/assignments', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT a.*, u.username, u.display_name, m.name as miner_name, m.model as miner_model, m.braiins_version
         FROM assignments a
         JOIN users u ON u.id = a.user_id
         JOIN miners m ON m.id = a.miner_id
         ORDER BY a.id DESC
         LIMIT 100`
      )
      .all() as any[];
    res.json({ assignments: rows.map(mapAssignmentRow) });
  });

  router.post('/admin/assignments', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    if (!ensureWebAppControlActive(res)) return;
    const userId = Number(req.body?.userId);
    const minerIdsRaw: number[] = Array.isArray(req.body?.minerIds)
      ? req.body.minerIds.map(Number)
      : req.body?.minerId
        ? [Number(req.body.minerId)]
        : [];
    const minerIds = [...new Set<number>(minerIdsRaw.filter((n: number) => Number.isInteger(n) && n > 0))];
    const durationMinutes = Math.max(1, Math.min(43200, Number(req.body?.durationMinutes) || 60));

    const userRow = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'user'").get(userId) as any;
    if (!userRow) {
      res.status(404).json({ error: 'Ziel-Benutzer nicht gefunden.' });
      return;
    }
    if (minerIds.length === 0) {
      res.status(400).json({ error: 'Bitte mindestens einen Miner auswählen.' });
      return;
    }

    for (const minerId of minerIds) {
      const minerRow = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId) as any;
      if (!minerRow) {
        res.status(404).json({ error: `Miner #${minerId} nicht gefunden.` });
        return;
      }
      const busy = db
        .prepare("SELECT id FROM assignments WHERE miner_id = ? AND status IN ('active', 'pending')")
        .get(minerId);
      if (busy) {
        res.status(409).json({ error: `Miner '${minerRow.name}' ist bereits einem Benutzer zugewiesen.` });
        return;
      }
    }

    const settings = getAppSettings();
    const created: MinerAssignment[] = [];

    for (const minerId of minerIds) {
      const minerRow = db.prepare('SELECT * FROM miners WHERE id = ?').get(minerId) as any;
      const wasActive = minerRow.state === 'hashing' || minerRow.state === 'tuning';

      // Mandatory stop upon assignment so an admin-started miner never keeps running into user handoff
      await BraiinsAdapter.pauseMining(toDeviceRecord(minerRow));
      db.prepare("UPDATE miners SET state = 'paused', current_hashrate_ths = 0, current_power_w = 0 WHERE id = ?").run(
        minerId
      );

      if (wasActive) {
        writeAuditLog({
          userId: req.auth!.userId,
          username: req.auth!.username,
          minerId,
          minerName: String(minerRow.name),
          action: 'MINER_STOPPED_ON_ASSIGN',
          details: `Miner '${minerRow.name}' vor Zuweisung an '${userRow.username}' zwingend gestoppt (0 W).`,
          ipAddress: getClientIp(req),
        });
      }

      const initialPoolUrl = userRow.saved_pool_url
        ? String(userRow.saved_pool_url)
        : settings.defaultPoolUrl;
      const initialPoolWorker = userRow.saved_pool_worker
        ? String(userRow.saved_pool_worker)
        : `${settings.defaultPoolWorker || 'fleet'}.${userRow.username}`;
      const initialPoolPassword = userRow.saved_pool_password
        ? String(userRow.saved_pool_password)
        : settings.defaultPoolPassword || 'x';
      const initialPayoutAddress = userRow.saved_payout_address
        ? String(userRow.saved_payout_address)
        : settings.defaultPayoutAddress || '';

      const result = db
        .prepare(
          `INSERT INTO assignments (
            user_id, miner_id, duration_minutes, status,
            pool_url, pool_worker, pool_password, payout_address, config_confirmed, power_target_w
          ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, 0, ?)`
        )
        .run(
          userId,
          minerId,
          durationMinutes,
          initialPoolUrl,
          initialPoolWorker,
          initialPoolPassword,
          initialPayoutAddress,
          Number(minerRow.power_target_w)
        );
      const aId = Number(result.lastInsertRowid);
      const joined = db
        .prepare(
          `SELECT a.*, u.username, u.display_name, m.name as miner_name, m.model as miner_model, m.braiins_version
           FROM assignments a
           JOIN users u ON u.id = a.user_id
           JOIN miners m ON m.id = a.miner_id
           WHERE a.id = ?`
        )
        .get(aId);
      created.push(mapAssignmentRow(joined));

      writeAuditLog({
        userId,
        username: String(userRow.username),
        minerId,
        minerName: String(minerRow.name),
        action: 'MINER_ASSIGNED',
        details: `Miner durch Admin (${req.auth!.username}) für ${durationMinutes} Min. zugewiesen (Konfiguration vor Start erforderlich).`,
        ipAddress: getClientIp(req),
      });
    }

    res.status(201).json({ assignments: created });
  });

  router.post(
    '/admin/assignments/:id/revoke',
    requireAuth,
    requireAdmin,
    async (req: AuthedRequest, res: Response) => {
      const assignmentId = Number(req.params.id);
      const a = db
        .prepare(
          `SELECT a.*, u.username, m.name as miner_name
           FROM assignments a
           JOIN users u ON u.id = a.user_id
           JOIN miners m ON m.id = a.miner_id
           WHERE a.id = ?`
        )
        .get(assignmentId) as any;
      if (!a) {
        res.status(404).json({ error: 'Zuweisung nicht gefunden.' });
        return;
      }
      if (a.status === 'expired' || a.status === 'revoked') {
        res.json({ ok: true });
        return;
      }

      const minerRow = db.prepare('SELECT * FROM miners WHERE id = ?').get(a.miner_id) as any;
      const settings = getAppSettings();
      let restoredWorker = '';
      if (minerRow) {
        const device = toDeviceRecord(minerRow);
        await BraiinsAdapter.pauseMining(device);
        restoredWorker = buildDefaultMinerWorker(settings.defaultPoolWorker, device.name);
        await BraiinsAdapter.setPool(device, settings.defaultPoolUrl, restoredWorker, settings.defaultPoolPassword);
        db.prepare(
          "UPDATE miners SET state = 'paused', current_hashrate_ths = 0, current_power_w = 0, pool_url = ?, pool_worker = ?, pool_password = ? WHERE id = ?"
        ).run(settings.defaultPoolUrl, restoredWorker, settings.defaultPoolPassword, a.miner_id);
      }
      const nowIso = new Date().toISOString();
      db.prepare("UPDATE assignments SET status = 'revoked', stopped_at = ? WHERE id = ?").run(nowIso, assignmentId);

      writeAuditLog({
        userId: Number(a.user_id),
        username: String(a.username),
        minerId: Number(a.miner_id),
        minerName: String(a.miner_name),
        action: 'ASSIGNMENT_REVOKED',
        details: `Zuweisung durch Admin (${req.auth!.username}) vorzeitig beendet, Miner gestoppt (0 W) und Default-Pool (${settings.defaultPoolUrl}${restoredWorker ? `, Worker: ${restoredWorker}` : ''}) wiederhergestellt.`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    }
  );

  // Audit Logs (per-user filterable)
  router.get('/admin/logs', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const userIdParam = req.query.userId ? Number(req.query.userId) : null;
    const actionParam = req.query.action ? String(req.query.action).trim() : null;

    let sql = 'SELECT * FROM audit_logs WHERE 1=1';
    const params: any[] = [];
    if (userIdParam && Number.isInteger(userIdParam)) {
      sql += ' AND user_id = ?';
      params.push(userIdParam);
    }
    if (actionParam) {
      sql += ' AND action = ?';
      params.push(actionParam);
    }
    sql += ' ORDER BY id DESC LIMIT 500';

    const rows = db.prepare(sql).all(...params) as any[];
    res.json({
      logs: rows.map((r) => ({
        id: Number(r.id),
        userId: r.user_id ? Number(r.user_id) : null,
        username: String(r.username),
        minerId: r.miner_id ? Number(r.miner_id) : null,
        minerName: r.miner_name ? String(r.miner_name) : null,
        action: String(r.action),
        details: String(r.details),
        ipAddress: r.ip_address ? String(r.ip_address) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  router.get('/admin/logs/download', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const userIdParam = req.query.userId ? Number(req.query.userId) : null;
    const actionParam = req.query.action ? String(req.query.action).trim() : null;
    const actionLabelParam = req.query.actionLabel ? String(req.query.actionLabel).trim() : '';

    let sql = 'SELECT * FROM audit_logs WHERE 1=1';
    const params: any[] = [];
    let selectedUsername: string | null = null;
    let userFilterLabel = 'Alle Benutzer';

    if (userIdParam && Number.isInteger(userIdParam)) {
      sql += ' AND user_id = ?';
      params.push(userIdParam);
      const targetUser = db
        .prepare('SELECT id, username, display_name, role FROM users WHERE id = ?')
        .get(userIdParam) as any;
      if (targetUser) {
        selectedUsername = String(targetUser.username);
        userFilterLabel = `${targetUser.display_name} (${targetUser.username})${
          targetUser.role === 'admin' ? ' · Admin' : ''
        }`;
      } else {
        selectedUsername = `user-${userIdParam}`;
        userFilterLabel = `Benutzer #${userIdParam}`;
      }
    }

    if (actionParam) {
      sql += ' AND action = ?';
      params.push(actionParam);
    }
    sql += ' ORDER BY id DESC LIMIT 5000';

    const rows = db.prepare(sql).all(...params) as any[];
    const logs = rows.map((r) => ({
      id: Number(r.id),
      userId: r.user_id ? Number(r.user_id) : null,
      username: String(r.username),
      minerId: r.miner_id ? Number(r.miner_id) : null,
      minerName: r.miner_name ? String(r.miner_name) : null,
      action: String(r.action),
      details: String(r.details),
      ipAddress: r.ip_address ? String(r.ip_address) : null,
      createdAt: String(r.created_at),
    }));

    const filename = buildLogExportFilename({
      username: selectedUsername,
      action: actionParam || null,
    });
    const content = formatAuditLogsForDownload({
      logs,
      userFilterLabel,
      actionFilterLabel: actionLabelParam || actionParam || 'Alle Aktionen',
    });

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  });

  // ==========================================================================
  // User Routes (Overview, Full Miner Control, Pool & Power Config, Summary)
  // ==========================================================================
  router.get('/user/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
    const userId = req.auth!.userId;
    const rows = db
      .prepare(
        `SELECT a.*, u.username, u.display_name, m.name as miner_name, m.model as miner_model, m.braiins_version
         FROM assignments a
         JOIN users u ON u.id = a.user_id
         JOIN miners m ON m.id = a.miner_id
         WHERE a.user_id = ?
         ORDER BY CASE a.status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, a.id DESC`
      )
      .all(userId) as any[];

    const assignments: MinerAssignment[] = rows.map((r) => {
      const minerRow = db.prepare('SELECT * FROM miners WHERE id = ?').get(r.miner_id) as any;
      const mapped = mapAssignmentRow(r);
      if (minerRow) {
        mapped.miner = mapMinerRow(minerRow);
      }
      return mapped;
    });

    const assignmentIds = assignments.map((a) => a.id);
    let samples: any[] = [];
    if (assignmentIds.length > 0) {
      const placeholders = assignmentIds.map(() => '?').join(',');
      const sampleRows = db
        .prepare(
          `SELECT t.*, m.name as miner_name
           FROM telemetry_samples t
           JOIN miners m ON m.id = t.miner_id
           WHERE t.assignment_id IN (${placeholders})
           ORDER BY t.id DESC
           LIMIT 360`
        )
        .all(...assignmentIds) as any[];
      samples = sampleRows.reverse().map((s) => ({
        id: Number(s.id),
        minerId: Number(s.miner_id),
        minerName: String(s.miner_name),
        assignmentId: s.assignment_id ? Number(s.assignment_id) : null,
        timestamp: String(s.timestamp),
        hashrateThs: Number(s.hashrate_ths),
        powerW: Number(s.power_w),
        tempChipC: Number(s.temp_chip_c),
        tempBoardC: Number(s.temp_board_c),
        fanSpeedPct: Number(s.fan_speed_pct),
        poolUrl: String(s.pool_url),
        acceptedShares: Number(s.accepted_shares),
        state: s.state,
      }));
    }

    const settings = getAppSettings();
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    res.json({
      assignments,
      samples,
      webappControlPaused: settings.webappControlPaused,
      savedConfig: {
        poolUrl: userRow?.saved_pool_url ? String(userRow.saved_pool_url) : settings.defaultPoolUrl,
        poolWorker: userRow?.saved_pool_worker ? String(userRow.saved_pool_worker) : '',
        poolPassword: userRow?.saved_pool_password ? String(userRow.saved_pool_password) : settings.defaultPoolPassword,
        payoutAddress: userRow?.saved_payout_address
          ? String(userRow.saved_payout_address)
          : settings.defaultPayoutAddress || '',
      },
    });
  });

  function loadOwnedControllableAssignment(req: AuthedRequest, res: Response): { assignment: any; miner: any } | null {
    if (!ensureWebAppControlActive(res)) return null;
    const assignmentId = Number(req.params.id);
    const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(assignmentId) as any;
    if (!a || Number(a.user_id) !== req.auth!.userId) {
      res.status(404).json({ error: 'Zuweisung nicht gefunden.' });
      return null;
    }
    if (a.status === 'expired' || a.status === 'revoked' || isLeaseExpired(a.expires_at)) {
      res.status(403).json({
        error: 'Zeitlimit abgelaufen – Steuerung wurde entzogen.',
      });
      return null;
    }
    const m = db.prepare('SELECT * FROM miners WHERE id = ?').get(a.miner_id) as any;
    if (!m) {
      res.status(404).json({ error: 'Zugehöriger Miner nicht gefunden.' });
      return null;
    }
    return { assignment: a, miner: m };
  }

  async function applyUserConfigInternal(
    req: AuthedRequest,
    assignment: any,
    miner: any,
    body: any
  ): Promise<{ ok: true; message: string } | { ok: false; status: number; error: string }> {
    const poolCheck = validatePoolUrl(String(body?.poolUrl || ''));
    const poolWorker = String(body?.poolWorker || '').trim();
    const poolPassword = String(body?.poolPassword || 'x').trim() || 'x';
    const payoutCheck = validatePayoutAddress(String(body?.payoutAddress ?? assignment.payout_address ?? ''));

    if (!poolCheck.valid) {
      return { ok: false, status: 400, error: poolCheck.error || 'Ungültige Pool-URL.' };
    }
    if (!poolWorker) {
      return { ok: false, status: 400, error: 'Worker-Name darf nicht leer sein.' };
    }
    if (!payoutCheck.valid) {
      return { ok: false, status: 400, error: payoutCheck.error || 'Ungültige Auszahlungsadresse.' };
    }

    const device = toDeviceRecord(miner);
    const poolRes = await BraiinsAdapter.setPool(device, poolCheck.normalized, poolWorker, poolPassword);
    if (!poolRes.ok) {
      return { ok: false, status: 502, error: poolRes.message };
    }

    db.prepare('UPDATE miners SET pool_url = ?, pool_worker = ?, pool_password = ? WHERE id = ?').run(
      poolCheck.normalized,
      poolWorker,
      poolPassword,
      miner.id
    );
    db.prepare(
      'UPDATE assignments SET pool_url = ?, pool_worker = ?, pool_password = ?, payout_address = ?, config_confirmed = 1 WHERE id = ?'
    ).run(poolCheck.normalized, poolWorker, poolPassword, payoutCheck.normalized, assignment.id);

    // Persist user settings so returning users have them pre-filled
    db.prepare(
      'UPDATE users SET saved_pool_url = ?, saved_pool_worker = ?, saved_pool_password = ?, saved_payout_address = ? WHERE id = ?'
    ).run(poolCheck.normalized, poolWorker, poolPassword, payoutCheck.normalized, req.auth!.userId);

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId: Number(miner.id),
      minerName: String(miner.name),
      action: 'CONFIG_CONFIRMED',
      details: `Konfiguration übernommen: Pool ${poolCheck.normalized}, Worker ${poolWorker}, Auszahlungsadresse ${payoutCheck.normalized}.`,
      ipAddress: getClientIp(req),
    });

    return { ok: true, message: 'Pool-Einstellungen und Auszahlungsadresse übernommen & gespeichert.' };
  }

  async function startUserMinerInternal(
    req: AuthedRequest,
    assignment: any,
    miner: any
  ): Promise<{ ok: true; message: string; expiresAt: string } | { ok: false; status: number; error: string }> {
    const device = toDeviceRecord(miner);
    const startRes = await BraiinsAdapter.startMining(device);
    if (!startRes.ok) {
      return { ok: false, status: 502, error: startRes.message };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const isFirstStart = assignment.status === 'pending' || !assignment.started_at;
    const expiresIso = isFirstStart
      ? new Date(nowMs + Number(assignment.duration_minutes) * 60_000).toISOString()
      : String(assignment.expires_at);

    db.prepare(
      `UPDATE assignments
       SET status = 'active', started_at = COALESCE(started_at, ?), expires_at = ?
       WHERE id = ?`
    ).run(nowIso, expiresIso, assignment.id);

    db.prepare("UPDATE miners SET state = 'hashing', last_seen_at = ? WHERE id = ?").run(nowIso, miner.id);

    const updatedDevice = toDeviceRecord({ ...miner, state: 'hashing' });
    const snap = await BraiinsAdapter.fetchStats(updatedDevice);
    if (snap.ok) {
      db.prepare(
        `UPDATE miners SET current_hashrate_ths = ?, current_power_w = ?, temp_chip_c = ?, temp_board_c = ?, fan_speed_pct = ? WHERE id = ?`
      ).run(snap.hashrateThs, snap.powerW, snap.tempChipC, snap.tempBoardC, snap.fanSpeedPct, miner.id);
    }
    db.prepare(
      `INSERT INTO telemetry_samples (
        miner_id, assignment_id, timestamp, hashrate_ths, power_w,
        temp_chip_c, temp_board_c, fan_speed_pct, pool_url, accepted_shares, state
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      miner.id,
      assignment.id,
      nowIso,
      snap.ok ? snap.hashrateThs : 0,
      snap.ok ? snap.powerW : Number(miner.power_target_w),
      snap.ok ? snap.tempChipC : Number(miner.temp_chip_c),
      snap.ok ? snap.tempBoardC : Number(miner.temp_board_c),
      snap.ok ? snap.fanSpeedPct : Number(miner.fan_speed_pct),
      String(miner.pool_url),
      Number(miner.accepted_shares),
      'hashing'
    );

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId: Number(miner.id),
      minerName: String(miner.name),
      action: 'MINER_STARTED',
      details: isFirstStart
        ? `Miner gestartet. Zeitlimit (${assignment.duration_minutes} Min.) läuft ab bis ${expiresIso}.`
        : 'Miner fortgesetzt.',
      ipAddress: getClientIp(req),
    });

    return { ok: true, message: startRes.message, expiresAt: expiresIso };
  }

  router.post('/user/assignments/:id/start', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;

    if (!assignment.config_confirmed) {
      res.status(400).json({
        error: 'Bitte übernehmen Sie zuerst Ihre Pool-Einstellungen und Auszahlungsadresse, bevor Sie den Miner starten.',
      });
      return;
    }

    const result = await startUserMinerInternal(req, assignment, miner);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, message: result.message, expiresAt: result.expiresAt });
  });

  router.post('/user/assignments/:id/apply-and-start', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;

    const cfgRes = await applyUserConfigInternal(req, assignment, miner, req.body);
    if (!cfgRes.ok) {
      res.status(cfgRes.status).json({ error: cfgRes.error });
      return;
    }

    const updatedMiner = db.prepare('SELECT * FROM miners WHERE id = ?').get(miner.id) as any;
    const updatedAssignment = db.prepare('SELECT * FROM assignments WHERE id = ?').get(assignment.id) as any;
    const startRes = await startUserMinerInternal(req, updatedAssignment, updatedMiner);
    if (!startRes.ok) {
      res.status(startRes.status).json({ error: startRes.error });
      return;
    }

    res.json({
      ok: true,
      message: 'Konfiguration übernommen & Miner gestartet.',
      expiresAt: startRes.expiresAt,
    });
  });

  router.post('/user/assignments/:id/stop', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { miner } = loaded;
    const device = toDeviceRecord(miner);

    const stopRes = await BraiinsAdapter.pauseMining(device);
    if (!stopRes.ok) {
      res.status(502).json({ error: stopRes.message });
      return;
    }

    db.prepare("UPDATE miners SET state = 'paused', current_hashrate_ths = 0, current_power_w = 0 WHERE id = ?").run(
      miner.id
    );

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId: Number(miner.id),
      minerName: String(miner.name),
      action: 'MINER_STOPPED',
      details: 'Miner durch Benutzer pausiert/gestoppt (0 W).',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: stopRes.message });
  });

  router.post('/user/assignments/:id/reboot', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;
    const device = toDeviceRecord(miner);
    const resumeToState = assignment.status === 'active' ? 'hashing' : 'paused';

    const rebootRes = await BraiinsAdapter.rebootMiner(device, { resumeToState });
    if (!rebootRes.ok) {
      res.status(502).json({ error: rebootRes.message });
      return;
    }

    db.prepare(
      "UPDATE miners SET state = 'tuning', current_hashrate_ths = 0, current_power_w = 0 WHERE id = ?"
    ).run(miner.id);
    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId: Number(miner.id),
      minerName: String(miner.name),
      action: 'MINER_REBOOTED',
      details: 'Hardware-/BOSminer-Neustart durch Benutzer ausgelöst.',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: rebootRes.message });
  });

  router.put('/user/assignments/:id/config', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;
    const cfgRes = await applyUserConfigInternal(req, assignment, miner, req.body);
    if (!cfgRes.ok) {
      res.status(cfgRes.status).json({ error: cfgRes.error });
      return;
    }
    res.json({ ok: true, message: cfgRes.message });
  });

  router.put('/user/assignments/:id/pool', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;
    const cfgRes = await applyUserConfigInternal(req, assignment, miner, req.body);
    if (!cfgRes.ok) {
      res.status(cfgRes.status).json({ error: cfgRes.error });
      return;
    }
    res.json({ ok: true, message: cfgRes.message });
  });

  router.put('/user/assignments/:id/power', requireAuth, async (req: AuthedRequest, res: Response) => {
    const loaded = loadOwnedControllableAssignment(req, res);
    if (!loaded) return;
    const { assignment, miner } = loaded;

    const maxPower = Number(miner.max_power_w);
    const requestedPower = Math.round(Number(req.body?.powerTargetW));
    if (!Number.isFinite(requestedPower) || requestedPower < 500 || requestedPower > maxPower) {
      res.status(400).json({ error: `Leistungslimit muss zwischen 500 W und ${maxPower} W liegen.` });
      return;
    }

    const device = toDeviceRecord(miner);
    const powerRes = await BraiinsAdapter.setPowerTarget(device, requestedPower);
    if (!powerRes.ok) {
      res.status(502).json({ error: powerRes.message });
      return;
    }

    db.prepare('UPDATE miners SET power_target_w = ? WHERE id = ?').run(requestedPower, miner.id);
    db.prepare('UPDATE assignments SET power_target_w = ? WHERE id = ?').run(requestedPower, assignment.id);

    writeAuditLog({
      userId: req.auth!.userId,
      username: req.auth!.username,
      minerId: Number(miner.id),
      minerName: String(miner.name),
      action: 'POWER_TARGET_UPDATED',
      details: `Leistungslimit (Power Target) auf ${requestedPower} W gesetzt.`,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: powerRes.message });
  });

  return router;
}
