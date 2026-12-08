import { db, getAppSettings, writeAuditLog } from './db';
import { BraiinsAdapter, type MinerDeviceRecord } from './braiins/adapter';
import {
  buildDefaultMinerWorker,
  computeEnergyKwh,
  computeRollingAverage,
  estimateMinedSats,
  isLeaseExpired,
} from '../src/shared/miningMath';
import type { BraiinsVersion, MinerConnectionMode, MinerOperatingState } from '../src/shared/types';

let intervalHandle: NodeJS.Timeout | null = null;
let tickCounter = 0;
let lastTickAtMs = Date.now();
let isRunning = false;

function mapRowToDeviceRecord(row: any): MinerDeviceRecord {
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

export async function runSchedulerTick(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  const nowMs = Date.now();
  const elapsedSec = Math.max(1, Math.min(10, (nowMs - lastTickAtMs) / 1000));
  lastTickAtMs = nowMs;
  tickCounter += 1;

  try {
    const settings = getAppSettings();
    const minerRows = db.prepare('SELECT * FROM miners').all() as any[];
    const activeAssignments = db
      .prepare(
        `SELECT a.*, u.username
         FROM assignments a
         JOIN users u ON u.id = a.user_id
         WHERE a.status = 'active'`
      )
      .all() as any[];

    const assignmentByMinerId = new Map<number, any>();
    for (const a of activeAssignments) {
      assignmentByMinerId.set(Number(a.miner_id), a);
    }

    for (const row of minerRows) {
      const miner = mapRowToDeviceRecord(row);
      const activeLease = assignmentByMinerId.get(miner.id);

      // Check lease expiration BEFORE polling stats so expired miners are forcefully stopped immediately
      if (activeLease && isLeaseExpired(activeLease.expires_at, nowMs)) {
        const stopRes = await BraiinsAdapter.pauseMining(miner);
        const defaultWorker = buildDefaultMinerWorker(settings.defaultPoolWorker, miner.name);
        const poolResetRes = await BraiinsAdapter.setPool(
          miner,
          settings.defaultPoolUrl,
          defaultWorker,
          settings.defaultPoolPassword
        );
        const nowIso = new Date(nowMs).toISOString();

        db.prepare(
          `UPDATE miners
           SET state = 'paused', current_hashrate_ths = 0, current_power_w = 0,
               pool_url = ?, pool_worker = ?, pool_password = ?,
               last_error = ?, last_seen_at = ?
           WHERE id = ?`
        ).run(
          settings.defaultPoolUrl,
          defaultWorker,
          settings.defaultPoolPassword,
          stopRes.ok ? (poolResetRes.ok ? null : poolResetRes.message) : stopRes.message,
          nowIso,
          miner.id
        );

        db.prepare(
          `UPDATE assignments
           SET status = 'expired', stopped_at = ?
           WHERE id = ?`
        ).run(nowIso, activeLease.id);

        writeAuditLog({
          userId: Number(activeLease.user_id),
          username: String(activeLease.username),
          minerId: miner.id,
          minerName: miner.name,
          action: 'TIMER_EXPIRED_MINER_STOPPED',
          details: `Zeitlimit (${activeLease.duration_minutes} Min.) abgelaufen. Miner zwingend gestoppt (${stopRes.ok ? '0 W bestätigt' : stopRes.message}), Steuerung entzogen und Default-Pool (${settings.defaultPoolUrl}, Worker: ${defaultWorker}) wiederhergestellt.`,
        });
        continue;
      }

      const snap = await BraiinsAdapter.fetchStats(miner, { hasActiveLease: Boolean(activeLease) });
      const nowIso = new Date(nowMs).toISOString();

      // Safety guard: When Web App control is active (Master Switch OFF), if a miner is supposed
      // to be paused/stopped (e.g. after lease expiry or assignment) but is still hashing, re-issue Pause!
      if (
        !settings.webappControlPaused &&
        (miner.state === 'paused' || miner.state === 'stopped') &&
        snap.ok &&
        snap.hashrateThs > 0.5
      ) {
        await BraiinsAdapter.pauseMining(miner);
        snap.state = 'paused';
        snap.hashrateThs = 0;
        snap.powerW = 0;
      }

      const sharesDelta = Math.max(0, snap.acceptedShares - miner.acceptedShares);
      const rejectedDelta = Math.max(0, snap.rejectedShares - miner.rejectedShares);

      db.prepare(
        `UPDATE miners
         SET state = ?, current_hashrate_ths = ?, current_power_w = ?,
             temp_chip_c = ?, temp_board_c = ?, fan_speed_pct = ?,
             pool_url = ?, pool_worker = ?, accepted_shares = ?, rejected_shares = ?,
             last_error = ?, last_seen_at = ?
         WHERE id = ?`
      ).run(
        snap.state,
        snap.hashrateThs,
        snap.powerW,
        snap.tempChipC,
        snap.tempBoardC,
        snap.fanSpeedPct,
        snap.poolUrl,
        snap.poolWorker,
        snap.acceptedShares,
        snap.rejectedShares,
        snap.error ?? null,
        snap.ok ? nowIso : row.last_seen_at,
        miner.id
      );

      // Accumulate session statistics on active assignment
      if (activeLease) {
        const rolling = computeRollingAverage(
          Number(activeLease.avg_hashrate_ths),
          Number(activeLease.sample_count),
          snap.hashrateThs
        );
        const peak = Math.max(Number(activeLease.peak_hashrate_ths), snap.hashrateThs);
        const energyDelta = computeEnergyKwh(snap.powerW, elapsedSec);
        const satsDelta = estimateMinedSats(snap.hashrateThs, elapsedSec);

        db.prepare(
          `UPDATE assignments
           SET avg_hashrate_ths = ?, peak_hashrate_ths = ?,
               total_energy_kwh = total_energy_kwh + ?,
               estimated_sats = estimated_sats + ?,
               accepted_shares = accepted_shares + ?,
               rejected_shares = rejected_shares + ?,
               sample_count = ?
           WHERE id = ?`
        ).run(
          Math.round(rolling.avg * 100) / 100,
          Math.round(peak * 100) / 100,
          energyDelta,
          satsDelta,
          sharesDelta,
          rejectedDelta,
          rolling.count,
          activeLease.id
        );
      }

      // Persist time-series telemetry every tick (2 seconds) for crisp live charts
      db.prepare(
        `INSERT INTO telemetry_samples (
          miner_id, assignment_id, timestamp, hashrate_ths, power_w,
          temp_chip_c, temp_board_c, fan_speed_pct, pool_url, accepted_shares, state
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        miner.id,
        activeLease ? activeLease.id : null,
        nowIso,
        snap.hashrateThs,
        snap.powerW,
        snap.tempChipC,
        snap.tempBoardC,
        snap.fanSpeedPct,
        snap.poolUrl,
        snap.acceptedShares,
        snap.state
      );
    }

    // Periodically prune telemetry older than 24 hours
    if (tickCounter % 150 === 0) {
      const cutoff = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
      db.prepare('DELETE FROM telemetry_samples WHERE timestamp < ?').run(cutoff);
    }
  } catch (err) {
    console.error('Scheduler tick error:', err);
  } finally {
    isRunning = false;
  }
}

export function startScheduler(): void {
  if (intervalHandle) return;
  lastTickAtMs = Date.now();
  intervalHandle = setInterval(() => {
    void runSchedulerTick();
  }, 2000);
}

export function stopScheduler(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
