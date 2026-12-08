import type { BraiinsProtocolInfo, BraiinsVersion, MinerOperatingState, TelemetryPoint } from './types';

// Approximate network baseline hashprice in satoshis per TH/s per 24h day
export const DEFAULT_SATS_PER_TH_DAY = 55;

export function getBraiinsProtocolInfo(version: BraiinsVersion): BraiinsProtocolInfo {
  switch (version) {
    case 'v22':
      return {
        version: 'v22',
        protocolName: 'BOSminer CGMiner TCP JSON + GraphQL',
        defaultPort: 4028,
        transport: 'TCP Port 4028 (optional HTTP /graphql Port 80)',
        endpointsSummary: 'summary, devs, pools, tunerstatus, pause, resume, addpool, switchpool',
        authMethod: 'IP-ACL / Web-Session (BOSminer)',
      };
    case 'v23':
      return {
        version: 'v23',
        protocolName: 'Braiins OS Public API v1 (gRPC)',
        defaultPort: 50051,
        transport: 'gRPC / HTTP2 Port 50051',
        endpointsSummary: 'AuthenticationService/Login, MinerService, ActionsService, PerformanceService, PoolService',
        authMethod: 'Session-Token via AuthenticationService/Login',
      };
    case 'v25':
      return {
        version: 'v25',
        protocolName: 'Braiins OS Public API v1 (REST + gRPC)',
        defaultPort: 80,
        transport: 'HTTP REST /api/v1 (Port 80) + gRPC Fallback (Port 50051)',
        endpointsSummary: '/api/v1/auth/login, /api/v1/miner/stats, /api/v1/actions/*, /api/v1/pools/*, /api/v1/performance/power-target',
        authMethod: 'Bearer/Authorization Token via POST /api/v1/auth/login',
      };
  }
}

export function computeEfficiencyJPerTh(powerW: number, hashrateThs: number): number {
  if (!Number.isFinite(powerW) || !Number.isFinite(hashrateThs) || hashrateThs <= 0 || powerW <= 0) {
    return 0;
  }
  return Math.round((powerW / hashrateThs) * 10) / 10;
}

export function computeEnergyKwh(powerW: number, elapsedSeconds: number): number {
  if (!Number.isFinite(powerW) || !Number.isFinite(elapsedSeconds) || powerW <= 0 || elapsedSeconds <= 0) {
    return 0;
  }
  return (powerW / 1000) * (elapsedSeconds / 3600);
}

export function estimateMinedSats(
  hashrateThs: number,
  elapsedSeconds: number,
  satsPerThPerDay: number = DEFAULT_SATS_PER_TH_DAY
): number {
  if (!Number.isFinite(hashrateThs) || !Number.isFinite(elapsedSeconds) || hashrateThs <= 0 || elapsedSeconds <= 0) {
    return 0;
  }
  return hashrateThs * (elapsedSeconds / 86400) * satsPerThPerDay;
}

export function satsToBtcString(sats: number): string {
  if (!Number.isFinite(sats) || sats <= 0) {
    return '0.00000000';
  }
  return (sats / 100_000_000).toFixed(8);
}

export function computeRemainingSeconds(expiresAtIso: string | null, nowMs: number = Date.now()): number | null {
  if (!expiresAtIso) return null;
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return null;
  return Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
}

export function isLeaseExpired(expiresAtIso: string | null, nowMs: number = Date.now()): boolean {
  if (!expiresAtIso) return false;
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return false;
  return nowMs >= expiresMs;
}

export function formatDurationHMS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function computeRollingAverage(prevAvg: number, prevCount: number, nextValue: number): {
  avg: number;
  count: number;
} {
  if (!Number.isFinite(nextValue) || nextValue < 0) {
    return { avg: prevAvg, count: prevCount };
  }
  const nextCount = prevCount + 1;
  const nextAvg = (prevAvg * prevCount + nextValue) / nextCount;
  return { avg: nextAvg, count: nextCount };
}

export function validateMinerHost(rawHost: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = rawHost.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'IP-Adresse oder Hostname darf nicht leer sein.' };
  }
  if (/[:/?#\s@]/.test(trimmed) || /^https?/i.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Bitte nur IPv4-Adresse oder Hostnamen ohne Protokoll/Port eingeben (z. B. 192.168.1.50).',
    };
  }
  // Block cloud metadata / wildcard addresses
  if (trimmed === '169.254.169.254' || trimmed === '0.0.0.0') {
    return { valid: false, normalized: '', error: 'Diese Zieladresse ist aus Sicherheitsgründen blockiert.' };
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((o) => o < 0 || o > 255)) {
      return { valid: false, normalized: '', error: 'Ungültige IPv4-Adresse.' };
    }
    return { valid: true, normalized: trimmed };
  }
  if (/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(trimmed)) {
    return { valid: true, normalized: trimmed };
  }
  return { valid: false, normalized: '', error: 'Ungültiger Hostname oder ungültige IP-Adresse.' };
}

export function validatePoolUrl(rawUrl: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Pool-URL darf nicht leer sein.' };
  }
  if (!/^stratum\+tcp:\/\/|^stratum2\+tcp:\/\/|^stratum\+ssl:\/\//i.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Pool-URL muss mit stratum+tcp://, stratum2+tcp:// oder stratum+ssl:// beginnen.',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validatePayoutAddress(rawAddr: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = rawAddr.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Bitte geben Sie eine gültige Auszahlungsadresse an.' };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, normalized: '', error: 'Auszahlungsadresse darf keine Leerzeichen enthalten.' };
  }
  const isBech32 = /^(bc1|tb1|bcrt1)[a-zA-HJ-NP-Z0-9]{14,87}$/i.test(trimmed);
  const isBase58 = /^[13mn2][a-km-zA-HJ-NP-Z1-9]{24,35}$/.test(trimmed);
  const isLightning = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed);
  if (!isBech32 && !isBase58 && !isLightning) {
    return {
      valid: false,
      normalized: '',
      error: 'Ungültige Auszahlungsadresse (erwartet Bitcoin-Adresse wie bc1q… / 1… / 3… oder Lightning-Adresse).',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function sanitizeDeviceWorkerName(deviceName: string): string {
  const ascii = deviceName
    .replace(/ä/gi, 'ae')
    .replace(/ö/gi, 'oe')
    .replace(/ü/gi, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return ascii || 'miner';
}

export function buildDefaultMinerWorker(prefix: string, deviceName: string): string {
  const cleanPrefix = prefix.trim().replace(/\.+$/g, '');
  const suffix = sanitizeDeviceWorkerName(deviceName);
  return cleanPrefix ? `${cleanPrefix}.${suffix}` : suffix;
}

export function filterSamplesForAssignment(
  samples: TelemetryPoint[],
  assignmentId: number | null | undefined
): TelemetryPoint[] {
  if (!assignmentId) return [];
  return samples.filter((s) => s.assignmentId === assignmentId);
}

export const SIMULATOR_REBOOT_DURATION_MS = 8000;
export const SIMULATOR_REBOOT_DOWNTIME_MS = 4000;

export function computeSimulatedRebootPhase(params: {
  elapsedMs: number;
  resumeToState: MinerOperatingState;
}): {
  completed: boolean;
  state: MinerOperatingState;
  tuningScale: number;
} {
  if (params.elapsedMs >= SIMULATOR_REBOOT_DURATION_MS) {
    return {
      completed: true,
      state: params.resumeToState,
      tuningScale: params.resumeToState === 'hashing' ? 1 : 0,
    };
  }
  if (params.elapsedMs < SIMULATOR_REBOOT_DOWNTIME_MS) {
    return {
      completed: false,
      state: 'tuning',
      tuningScale: 0,
    };
  }
  const rampSpan = Math.max(1, SIMULATOR_REBOOT_DURATION_MS - SIMULATOR_REBOOT_DOWNTIME_MS);
  const progress = Math.max(0, Math.min(1, (params.elapsedMs - SIMULATOR_REBOOT_DOWNTIME_MS) / rampSpan));
  return {
    completed: false,
    state: 'tuning',
    tuningScale: 0.45 + progress * 0.4,
  };
}

export function computeSimulatedTelemetry(params: {
  state: MinerOperatingState;
  nominalHashrateThs: number;
  maxPowerW: number;
  powerTargetW: number;
  prevTempChipC: number;
  prevTempBoardC: number;
  tickIndex: number;
  tuningScale?: number;
}): {
  hashrateThs: number;
  powerW: number;
  tempChipC: number;
  tempBoardC: number;
  fanSpeedPct: number;
  sharesDelta: number;
} {
  if (params.state !== 'hashing' && params.state !== 'tuning') {
    const cooledChip = Math.max(28, params.prevTempChipC - 1.5);
    const cooledBoard = Math.max(25, params.prevTempBoardC - 1.2);
    return {
      hashrateThs: 0,
      powerW: 0,
      tempChipC: Math.round(cooledChip * 10) / 10,
      tempBoardC: Math.round(cooledBoard * 10) / 10,
      fanSpeedPct: cooledChip > 36 ? 35 : 0,
      sharesDelta: 0,
    };
  }

  if (params.state === 'tuning' && params.tuningScale !== undefined && params.tuningScale <= 0) {
    const cooledChip = Math.max(32, params.prevTempChipC - 2.0);
    const cooledBoard = Math.max(28, params.prevTempBoardC - 1.5);
    return {
      hashrateThs: 0,
      powerW: 45,
      tempChipC: Math.round(cooledChip * 10) / 10,
      tempBoardC: Math.round(cooledBoard * 10) / 10,
      fanSpeedPct: 75,
      sharesDelta: 0,
    };
  }

  const ratio = Math.max(0.35, Math.min(1.1, params.powerTargetW / Math.max(500, params.maxPowerW)));
  const tuningFactor =
    params.state === 'tuning' ? (params.tuningScale !== undefined ? params.tuningScale : 0.72) : 1.0;
  // Deterministic micro-jitter without Math.random so tests & telemetry curves stay realistic
  const wave = Math.sin(params.tickIndex * 0.7) * 0.015 + Math.cos(params.tickIndex * 0.3) * 0.008;
  const hashrate = Math.max(
    0,
    params.nominalHashrateThs * Math.pow(ratio, 0.88) * tuningFactor * (1 + wave)
  );
  const power = Math.max(0, params.powerTargetW * tuningFactor * (1 + wave * 0.35));

  const targetChipTemp = 48 + ratio * 26 + (params.state === 'tuning' ? 3 : 0);
  const targetBoardTemp = targetChipTemp - 11;
  const nextChipTemp = params.prevTempChipC + (targetChipTemp - params.prevTempChipC) * 0.25;
  const nextBoardTemp = params.prevTempBoardC + (targetBoardTemp - params.prevTempBoardC) * 0.25;
  const fanSpeedPct = Math.round(Math.min(100, Math.max(35, (nextChipTemp - 35) * 1.9)));
  const sharesDelta = hashrate > 0 ? Math.max(1, Math.round(hashrate / 30)) : 0;

  return {
    hashrateThs: Math.round(hashrate * 100) / 100,
    powerW: Math.round(power),
    tempChipC: Math.round(nextChipTemp * 10) / 10,
    tempBoardC: Math.round(nextBoardTemp * 10) / 10,
    fanSpeedPct,
    sharesDelta,
  };
}
