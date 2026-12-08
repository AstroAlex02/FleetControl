import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultMinerWorker,
  computeEfficiencyJPerTh,
  computeEnergyKwh,
  computeRemainingSeconds,
  computeRollingAverage,
  computeSimulatedRebootPhase,
  computeSimulatedTelemetry,
  estimateMinedSats,
  SIMULATOR_REBOOT_DURATION_MS,
  filterSamplesForAssignment,
  formatDurationHMS,
  getBraiinsProtocolInfo,
  isLeaseExpired,
  sanitizeDeviceWorkerName,
  satsToBtcString,
  validateMinerHost,
  validatePayoutAddress,
  validatePoolUrl,
} from './miningMath';
import { buildLogExportFilename, formatAuditLogsForDownload } from './logExport';

test('getBraiinsProtocolInfo maps v22, v23, and v25 to accurate API interfaces', () => {
  const v22 = getBraiinsProtocolInfo('v22');
  const v23 = getBraiinsProtocolInfo('v23');
  const v25 = getBraiinsProtocolInfo('v25');

  assert.equal(v22.defaultPort, 4028);
  assert.match(v22.protocolName, /CGMiner/i);

  assert.equal(v23.defaultPort, 50051);
  assert.match(v23.protocolName, /gRPC/i);

  assert.equal(v25.defaultPort, 80);
  assert.match(v25.protocolName, /REST/i);
});

test('efficiency and energy calculations are precise', () => {
  assert.equal(computeEfficiencyJPerTh(3000, 100), 30);
  assert.equal(computeEfficiencyJPerTh(3250, 110), 29.5);
  assert.equal(computeEfficiencyJPerTh(3000, 0), 0);

  // 3000W for 1 hour (3600s) = 3.0 kWh
  assert.equal(computeEnergyKwh(3000, 3600), 3);
  // 1500W for 30 minutes (1800s) = 0.75 kWh
  assert.equal(computeEnergyKwh(1500, 1800), 0.75);
});

test('sats estimation and BTC formatting work accurately', () => {
  // 100 TH/s for 1 full day (86400s) at 55 sats/TH/day = 5500 sats
  assert.equal(estimateMinedSats(100, 86400, 55), 5500);
  assert.equal(satsToBtcString(5500), '0.00005500');
  assert.equal(satsToBtcString(0), '0.00000000');
});

test('lease expiration and countdown formatting behave deterministically', () => {
  const now = Date.parse('2026-12-07T10:00:00.000Z');
  const expiresFuture = '2026-12-07T10:05:30.000Z';
  const expiresPast = '2026-12-07T09:59:59.000Z';

  assert.equal(computeRemainingSeconds(expiresFuture, now), 330);
  assert.equal(formatDurationHMS(330), '00:05:30');
  assert.equal(isLeaseExpired(expiresFuture, now), false);

  assert.equal(computeRemainingSeconds(expiresPast, now), 0);
  assert.equal(isLeaseExpired(expiresPast, now), true);
  assert.equal(isLeaseExpired(null, now), false);
});

test('rolling average computes exact incremental mean', () => {
  const r1 = computeRollingAverage(0, 0, 100);
  assert.equal(r1.avg, 100);
  assert.equal(r1.count, 1);

  const r2 = computeRollingAverage(r1.avg, r1.count, 120);
  assert.equal(r2.avg, 110);
  assert.equal(r2.count, 2);
});

test('host and pool validators reject invalid inputs and allow valid LAN/stratum inputs', () => {
  assert.equal(validateMinerHost('192.168.1.50').valid, true);
  assert.equal(validateMinerHost('antminer-s19.local').valid, true);
  assert.equal(validateMinerHost('http://192.168.1.50').valid, false);
  assert.equal(validateMinerHost('169.254.169.254').valid, false);
  assert.equal(validateMinerHost('999.1.1.1').valid, false);

  assert.equal(validatePoolUrl('stratum+tcp://eu.stratum.braiins.com:3333').valid, true);
  assert.equal(validatePoolUrl('stratum2+tcp://v2.stratum.braiins.com:3336').valid, true);
  assert.equal(validatePoolUrl('http://evil.com').valid, false);
});

test('simulator telemetry scales with power target and cools down when paused', () => {
  const hashing = computeSimulatedTelemetry({
    state: 'hashing',
    nominalHashrateThs: 110,
    maxPowerW: 3250,
    powerTargetW: 3250,
    prevTempChipC: 60,
    prevTempBoardC: 49,
    tickIndex: 1,
  });
  assert.ok(hashing.hashrateThs > 95);
  assert.ok(hashing.powerW > 3000);
  assert.ok(hashing.sharesDelta >= 1);

  const paused = computeSimulatedTelemetry({
    state: 'paused',
    nominalHashrateThs: 110,
    maxPowerW: 3250,
    powerTargetW: 3250,
    prevTempChipC: 60,
    prevTempBoardC: 49,
    tickIndex: 2,
  });
  assert.equal(paused.hashrateThs, 0);
  assert.equal(paused.powerW, 0);
  assert.equal(paused.sharesDelta, 0);
  assert.ok(paused.tempChipC < 60);
});

test('payout address validation accepts Bitcoin and Lightning addresses and rejects invalid strings', () => {
  assert.equal(validatePayoutAddress('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh').valid, true);
  assert.equal(validatePayoutAddress('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa').valid, true);
  assert.equal(validatePayoutAddress('satoshi@getalby.com').valid, true);
  assert.equal(validatePayoutAddress('').valid, false);
  assert.equal(validatePayoutAddress('invalid address with spaces').valid, false);
});

test('sanitizeDeviceWorkerName formats miner names into valid pool worker suffixes', () => {
  assert.equal(sanitizeDeviceWorkerName('Rack A-01 · S19j Pro (BOS v22)'), 'rack_a_01_s19j_pro_bos_v22');
  assert.equal(sanitizeDeviceWorkerName('München Gerät #1'), 'muenchen_geraet_1');
  assert.equal(sanitizeDeviceWorkerName('   '), 'miner');
});

test('buildDefaultMinerWorker combines admin prefix and sanitized miner name cleanly', () => {
  assert.equal(buildDefaultMinerWorker('fleet.', 'Rack B-01 · S21 Pro'), 'fleet.rack_b_01_s21_pro');
  assert.equal(buildDefaultMinerWorker('', 'Rack B-01'), 'rack_b_01');
});

test('filterSamplesForAssignment strictly excludes pre-assignment and post-assignment samples', () => {
  const mk = (id: number, assignmentId: number | null) => ({
    id,
    minerId: 3,
    assignmentId,
    timestamp: `2026-12-07T10:00:0${id}.000Z`,
    hashrateThs: 120,
    powerW: 3000,
    tempChipC: 65,
    tempBoardC: 54,
    fanSpeedPct: 60,
    poolUrl: 'stratum+tcp://eu.stratum.braiins.com:3333',
    acceptedShares: 10,
    state: 'hashing' as const,
  });

  const mixed = [
    mk(1, null), // pre-assignment admin/idle sample
    mk(2, 10),   // another user's prior lease
    mk(3, 11),   // target lease start
    mk(4, 11),   // target lease running
    mk(5, null), // post-expiry idle sample
  ];

  const isolated = filterSamplesForAssignment(mixed, 11);
  assert.deepEqual(
    isolated.map((s) => s.id),
    [3, 4]
  );
  assert.deepEqual(filterSamplesForAssignment(mixed, null), []);
});

test('log export filename and formatter preserve user and action filter context', () => {
  const filename = buildLogExportFilename({
    username: 'admin',
    action: null,
    now: new Date('2026-12-08T10:00:00.000Z'),
  });
  assert.equal(filename, 'fleet-control-log-admin-alle-aktionen-2026-12-08.log');

  const text = formatAuditLogsForDownload({
    logs: [
      {
        id: 1,
        userId: 1,
        username: 'admin',
        minerId: 2,
        minerName: 'Rack A-01',
        action: 'ADMIN_MINER_STARTED',
        details: 'Miner gestartet.',
        ipAddress: '192.168.10.5',
        createdAt: '2026-12-08T10:05:00.000Z',
      },
    ],
    userFilterLabel: 'Administrator (admin)',
    actionFilterLabel: 'Alle Aktionen',
    exportedAt: new Date('2026-12-08T10:10:00.000Z'),
  });

  assert.match(text, /# Filter Benutzer: Administrator \(admin\)/);
  assert.match(text, /# Filter Aktion: Alle Aktionen/);
  assert.match(text, /# Anzahl Einträge: 1/);
  assert.match(text, /2026-12-08T10:05:00\.000Z \| admin \| ADMIN_MINER_STARTED \| Miner: Rack A-01 \| IP: 192\.168\.10\.5 \| Miner gestartet\./);
});

test('simulated reboot progresses from boot downtime (0 TH/s) to ramp-up and completes back to target state', () => {
  const boot = computeSimulatedRebootPhase({ elapsedMs: 1000, resumeToState: 'hashing' });
  assert.equal(boot.completed, false);
  assert.equal(boot.state, 'tuning');
  assert.equal(boot.tuningScale, 0);

  const bootTelemetry = computeSimulatedTelemetry({
    state: boot.state,
    nominalHashrateThs: 200,
    maxPowerW: 3500,
    powerTargetW: 3500,
    prevTempChipC: 68,
    prevTempBoardC: 57,
    tickIndex: 1,
    tuningScale: boot.tuningScale,
  });
  assert.equal(bootTelemetry.hashrateThs, 0);
  assert.equal(bootTelemetry.powerW, 45);
  assert.equal(bootTelemetry.fanSpeedPct, 75);

  const ramp = computeSimulatedRebootPhase({ elapsedMs: 5500, resumeToState: 'hashing' });
  assert.equal(ramp.completed, false);
  assert.equal(ramp.state, 'tuning');
  assert.ok(ramp.tuningScale > 0.45 && ramp.tuningScale < 0.85);

  const doneActive = computeSimulatedRebootPhase({
    elapsedMs: SIMULATOR_REBOOT_DURATION_MS,
    resumeToState: 'hashing',
  });
  assert.equal(doneActive.completed, true);
  assert.equal(doneActive.state, 'hashing');
  assert.equal(doneActive.tuningScale, 1);

  const donePending = computeSimulatedRebootPhase({
    elapsedMs: SIMULATOR_REBOOT_DURATION_MS + 100,
    resumeToState: 'paused',
  });
  assert.equal(donePending.completed, true);
  assert.equal(donePending.state, 'paused');
});



