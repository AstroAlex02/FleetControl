import net from 'node:net';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import type { BraiinsVersion, MinerConnectionMode, MinerOperatingState } from '../../src/shared/types';
import { computeSimulatedTelemetry } from '../../src/shared/miningMath';
import { decryptMinerPassword } from '../security';

export interface MinerDeviceRecord {
  id: number;
  name: string;
  ipAddress: string;
  apiPort: number;
  braiinsVersion: BraiinsVersion;
  connectionMode: MinerConnectionMode;
  minerUsername: string;
  minerPasswordEnc: string;
  model: string;
  maxPowerW: number;
  nominalHashrateThs: number;
  state: MinerOperatingState;
  currentHashrateThs: number;
  currentPowerW: number;
  tempChipC: number;
  tempBoardC: number;
  fanSpeedPct: number;
  poolUrl: string;
  poolWorker: string;
  poolPassword: string;
  powerTargetW: number;
  acceptedShares: number;
  rejectedShares: number;
}

export interface LiveTelemetrySnapshot {
  ok: boolean;
  state: MinerOperatingState;
  hashrateThs: number;
  powerW: number;
  tempChipC: number;
  tempBoardC: number;
  fanSpeedPct: number;
  poolUrl: string;
  poolWorker: string;
  acceptedShares: number;
  rejectedShares: number;
  error?: string;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

// Load Braiins OS Public API v1 proto definition lazily
const PROTO_PATH = path.resolve(process.cwd(), 'server/braiins/protos/bos_v1.proto');
let cachedBosProto: any = null;

function getBosProto(): any {
  if (cachedBosProto) return cachedBosProto;
  const packageDef = protoLoader.loadSync(PROTO_PATH, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  const loaded = grpc.loadPackageDefinition(packageDef) as any;
  cachedBosProto = loaded.braiins.bos.v1;
  return cachedBosProto;
}

// In-memory auth session token cache per miner IP:port
const tokenCache = new Map<string, { token: string; expiresAt: number }>();
const simulatorTicks = new Map<number, number>();

// ============================================================================
// 1. Braiins OS v22 Adapter: CGMiner / BOSminer TCP JSON API (Port 4028)
// ============================================================================
function sendCgminerCommand(
  host: string,
  port: number,
  command: string,
  parameter?: string,
  timeoutMs = 3500
): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let data = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(new Error(`TCP Timeout nach ${timeoutMs}ms (${host}:${port})`));
      }
    }, timeoutMs);

    socket.on('connect', () => {
      const payload = parameter !== undefined ? { command, parameter } : { command };
      socket.write(JSON.stringify(payload));
    });

    socket.on('data', (chunk) => {
      data += chunk.toString('utf8');
    });

    socket.on('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        // CGMiner responses sometimes end with a null byte \x00
        const cleaned = data.replace(/\0+$/g, '').trim();
        resolve(JSON.parse(cleaned));
      } catch (err) {
        reject(new Error(`Ungültige BOSminer JSON-Antwort: ${(err as Error).message}`));
      }
    });

    socket.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function fetchV22Stats(miner: MinerDeviceRecord): Promise<LiveTelemetrySnapshot> {
  const port = miner.apiPort || 4028;
  try {
    const [summaryRes, devsRes, poolsRes, tempRes] = await Promise.all([
      sendCgminerCommand(miner.ipAddress, port, 'summary'),
      sendCgminerCommand(miner.ipAddress, port, 'devs').catch(() => null),
      sendCgminerCommand(miner.ipAddress, port, 'pools').catch(() => null),
      sendCgminerCommand(miner.ipAddress, port, 'tempctrl').catch(() => null),
    ]);

    const summary = summaryRes?.SUMMARY?.[0] || {};
    const mhs5s = Number(summary['MHS 5s'] ?? summary['MHS av'] ?? 0);
    const hashrateThs = Math.round((mhs5s / 1_000_000) * 100) / 100;
    const acceptedShares = Number(summary['Accepted'] ?? miner.acceptedShares);
    const rejectedShares = Number(summary['Rejected'] ?? miner.rejectedShares);

    let maxChipTemp = miner.tempChipC;
    let maxBoardTemp = miner.tempBoardC;
    if (devsRes?.DEVS && Array.isArray(devsRes.DEVS)) {
      const temps = devsRes.DEVS.map((d: any) => Number(d.Temperature ?? 0)).filter((t: number) => t > 0);
      if (temps.length > 0) {
        maxChipTemp = Math.max(...temps);
        maxBoardTemp = Math.round((maxChipTemp - 10) * 10) / 10;
      }
    }
    if (tempRes?.TEMPCTRL?.[0]) {
      maxChipTemp = Number(tempRes.TEMPCTRL[0]['Current Temp'] ?? maxChipTemp);
    }

    const activePool = poolsRes?.POOLS?.find((p: any) => p.Status === 'Alive') || poolsRes?.POOLS?.[0];
    const poolUrl = activePool?.URL || miner.poolUrl;
    const poolWorker = activePool?.User || miner.poolWorker;

    const powerW = hashrateThs > 0 ? Math.round(miner.powerTargetW) : 45;
    const state: MinerOperatingState = hashrateThs > 0.1 ? 'hashing' : 'paused';

    return {
      ok: true,
      state,
      hashrateThs,
      powerW,
      tempChipC: maxChipTemp,
      tempBoardC: maxBoardTemp,
      fanSpeedPct: state === 'hashing' ? 65 : 25,
      poolUrl,
      poolWorker,
      acceptedShares,
      rejectedShares,
    };
  } catch (err) {
    return {
      ok: false,
      state: 'offline',
      hashrateThs: 0,
      powerW: 0,
      tempChipC: miner.tempChipC,
      tempBoardC: miner.tempBoardC,
      fanSpeedPct: 0,
      poolUrl: miner.poolUrl,
      poolWorker: miner.poolWorker,
      acceptedShares: miner.acceptedShares,
      rejectedShares: miner.rejectedShares,
      error: (err as Error).message,
    };
  }
}

// ============================================================================
// 2. Braiins OS v23 (and v25 fallback) Adapter: gRPC Public API v1 (Port 50051)
// ============================================================================
function grpcUnary<T>(client: any, method: string, request: any, metadata?: grpc.Metadata): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = new Date(Date.now() + 3500);
    const cb = (err: grpc.ServiceError | null, response: T) => {
      if (err) reject(err);
      else resolve(response);
    };
    if (metadata) {
      client[method](request, metadata, { deadline }, cb);
    } else {
      client[method](request, { deadline }, cb);
    }
  });
}

async function getGrpcSessionMetadata(miner: MinerDeviceRecord, grpcPort: number): Promise<grpc.Metadata> {
  const cacheKey = `grpc:${miner.ipAddress}:${grpcPort}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    const md = new grpc.Metadata();
    md.add('authorization', cached.token);
    return md;
  }

  const proto = getBosProto();
  const authClient = new proto.AuthenticationService(
    `${miner.ipAddress}:${grpcPort}`,
    grpc.credentials.createInsecure()
  );

  try {
    const password = decryptMinerPassword(miner.minerPasswordEnc);
    const res = await new Promise<{ token: string; headerToken?: string }>((resolve, reject) => {
      const call = authClient.Login(
        { username: miner.minerUsername || 'root', password },
        { deadline: new Date(Date.now() + 3500) },
        (err: grpc.ServiceError | null, resp: any) => {
          if (err) reject(err);
          else resolve({ token: resp?.token || '' });
        }
      );
      call.on('metadata', (md: grpc.Metadata) => {
        const hdr = md.get('authorization')?.[0];
        if (hdr && typeof hdr === 'string') {
          tokenCache.set(cacheKey, { token: hdr, expiresAt: Date.now() + 3000_000 });
        }
      });
    });

    const cachedAfter = tokenCache.get(cacheKey);
    const token = cachedAfter?.token || res.token;
    if (token) {
      tokenCache.set(cacheKey, { token, expiresAt: Date.now() + 3000_000 });
    }
    const md = new grpc.Metadata();
    if (token) md.add('authorization', token);
    return md;
  } finally {
    authClient.close();
  }
}

async function fetchGrpcStats(miner: MinerDeviceRecord, grpcPort: number): Promise<LiveTelemetrySnapshot> {
  const proto = getBosProto();
  const target = `${miner.ipAddress}:${grpcPort}`;
  const minerClient = new proto.MinerService(target, grpc.credentials.createInsecure());
  const poolClient = new proto.PoolService(target, grpc.credentials.createInsecure());

  try {
    const md = await getGrpcSessionMetadata(miner, grpcPort);
    const [statsRes, poolRes] = await Promise.all([
      grpcUnary<any>(minerClient, 'GetMinerStats', {}, md),
      grpcUnary<any>(poolClient, 'GetPoolGroups', {}, md).catch(() => null),
    ]);

    const s = statsRes?.miner_stats || {};
    const ghs = Number(s.hashrate_1m?.gigahash_per_second ?? s.hashrate_5m?.gigahash_per_second ?? 0);
    const hashrateThs = Math.round((ghs / 1000) * 100) / 100;
    const powerW = Number(s.approx_power_consumption_watt ?? (hashrateThs > 0 ? miner.powerTargetW : 45));
    const tempChipC = Number(s.highest_chip_temp_celsius ?? miner.tempChipC);
    const tempBoardC = Number(s.highest_board_temp_celsius ?? tempChipC - 10);
    const fanSpeedPct = Number(s.fan_speed_percent ?? (hashrateThs > 0 ? 60 : 25));

    const firstPool = poolRes?.pool_groups?.[0]?.pools?.[0];
    const rawState = String(statsRes?.state || '').toLowerCase();
    const state: MinerOperatingState =
      rawState.includes('pause') || rawState.includes('stop')
        ? 'paused'
        : hashrateThs > 0.1
          ? 'hashing'
          : 'paused';

    return {
      ok: true,
      state,
      hashrateThs,
      powerW,
      tempChipC,
      tempBoardC,
      fanSpeedPct,
      poolUrl: firstPool?.url || miner.poolUrl,
      poolWorker: firstPool?.user || miner.poolWorker,
      acceptedShares: Number(s.accepted_shares ?? miner.acceptedShares),
      rejectedShares: Number(s.rejected_shares ?? miner.rejectedShares),
    };
  } catch (err) {
    const grpcCode = (err as grpc.ServiceError)?.code;
    if (grpcCode === grpc.status.UNAUTHENTICATED) {
      tokenCache.delete(`grpc:${miner.ipAddress}:${grpcPort}`);
    }
    return {
      ok: false,
      state: 'offline',
      hashrateThs: 0,
      powerW: 0,
      tempChipC: miner.tempChipC,
      tempBoardC: miner.tempBoardC,
      fanSpeedPct: 0,
      poolUrl: miner.poolUrl,
      poolWorker: miner.poolWorker,
      acceptedShares: miner.acceptedShares,
      rejectedShares: miner.rejectedShares,
      error: (err as Error).message,
    };
  } finally {
    minerClient.close();
    poolClient.close();
  }
}

// ============================================================================
// 3. Braiins OS v25 Adapter: HTTP REST Public API (/api/v1/*)
// ============================================================================
async function getRestToken(miner: MinerDeviceRecord): Promise<string> {
  const port = miner.apiPort || 80;
  const cacheKey = `rest:${miner.ipAddress}:${port}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  const password = decryptMinerPassword(miner.minerPasswordEnc);
  const res = await fetch(`http://${miner.ipAddress}:${port}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: miner.minerUsername || 'root', password }),
    signal: AbortSignal.timeout(3500),
  });

  if (!res.ok) {
    throw new Error(`REST Login fehlgeschlagen (HTTP ${res.status})`);
  }

  const headerToken = res.headers.get('authorization');
  const json = (await res.json().catch(() => ({}))) as { token?: string };
  const token = headerToken || json.token || '';
  if (token) {
    tokenCache.set(cacheKey, { token, expiresAt: Date.now() + 3000_000 });
  }
  return token;
}

async function fetchV25RestStats(miner: MinerDeviceRecord): Promise<LiveTelemetrySnapshot> {
  const port = miner.apiPort || 80;
  try {
    const token = await getRestToken(miner);
    const headers: Record<string, string> = token ? { Authorization: token } : {};

    const [statsRes, poolsRes] = await Promise.all([
      fetch(`http://${miner.ipAddress}:${port}/api/v1/miner/stats`, {
        headers,
        signal: AbortSignal.timeout(3500),
      }),
      fetch(`http://${miner.ipAddress}:${port}/api/v1/pools/`, {
        headers,
        signal: AbortSignal.timeout(3500),
      }).catch(() => null),
    ]);

    if (!statsRes.ok) {
      if (statsRes.status === 401 || statsRes.status === 403) {
        tokenCache.delete(`rest:${miner.ipAddress}:${port}`);
      }
      throw new Error(`REST /api/v1/miner/stats HTTP ${statsRes.status}`);
    }

    const stats = (await statsRes.json()) as any;
    const ms = stats?.miner_stats || stats;
    const ghs = Number(ms?.hashrate_1m?.gigahash_per_second ?? ms?.real_hashrate?.gigahash_per_second ?? 0);
    const hashrateThs = Math.round((ghs / 1000) * 100) / 100;
    const powerW = Number(ms?.power_stats?.approximated_consumption?.watt ?? ms?.approx_power_consumption_watt ?? 0);
    const tempChipC = Number(ms?.temp_stats?.highest_chip_temp?.degree_c ?? miner.tempChipC);
    const tempBoardC = Number(ms?.temp_stats?.highest_board_temp?.degree_c ?? tempChipC - 10);

    let poolUrl = miner.poolUrl;
    let poolWorker = miner.poolWorker;
    if (poolsRes && poolsRes.ok) {
      const poolsJson = (await poolsRes.json().catch(() => null)) as any;
      const p0 = poolsJson?.[0]?.pools?.[0] || poolsJson?.pool_groups?.[0]?.pools?.[0];
      if (p0) {
        poolUrl = p0.url || poolUrl;
        poolWorker = p0.user || poolWorker;
      }
    }

    const state: MinerOperatingState = hashrateThs > 0.1 ? 'hashing' : 'paused';
    return {
      ok: true,
      state,
      hashrateThs,
      powerW: powerW || (state === 'hashing' ? miner.powerTargetW : 45),
      tempChipC,
      tempBoardC,
      fanSpeedPct: state === 'hashing' ? 65 : 25,
      poolUrl,
      poolWorker,
      acceptedShares: Number(ms?.work_solver_stats?.accepted_shares ?? miner.acceptedShares),
      rejectedShares: Number(ms?.work_solver_stats?.rejected_shares ?? miner.rejectedShares),
    };
  } catch (err) {
    // Fallback to gRPC port 50051 on v25 if HTTP REST is unavailable
    const grpcFallback = await fetchGrpcStats(miner, 50051);
    if (grpcFallback.ok) return grpcFallback;
    return {
      ok: false,
      state: 'offline',
      hashrateThs: 0,
      powerW: 0,
      tempChipC: miner.tempChipC,
      tempBoardC: miner.tempBoardC,
      fanSpeedPct: 0,
      poolUrl: miner.poolUrl,
      poolWorker: miner.poolWorker,
      acceptedShares: miner.acceptedShares,
      rejectedShares: miner.rejectedShares,
      error: (err as Error).message,
    };
  }
}

// ============================================================================
// Unified BraiinsAdapter Export
// ============================================================================
export const BraiinsAdapter = {
  async fetchStats(miner: MinerDeviceRecord): Promise<LiveTelemetrySnapshot> {
    if (miner.connectionMode === 'simulator') {
      const tick = (simulatorTicks.get(miner.id) ?? 0) + 1;
      simulatorTicks.set(miner.id, tick);
      const sim = computeSimulatedTelemetry({
        state: miner.state,
        nominalHashrateThs: miner.nominalHashrateThs,
        maxPowerW: miner.maxPowerW,
        powerTargetW: miner.powerTargetW,
        prevTempChipC: miner.tempChipC,
        prevTempBoardC: miner.tempBoardC,
        tickIndex: tick,
      });
      return {
        ok: true,
        state: miner.state,
        hashrateThs: sim.hashrateThs,
        powerW: sim.powerW,
        tempChipC: sim.tempChipC,
        tempBoardC: sim.tempBoardC,
        fanSpeedPct: sim.fanSpeedPct,
        poolUrl: miner.poolUrl,
        poolWorker: miner.poolWorker,
        acceptedShares: miner.acceptedShares + sim.sharesDelta,
        rejectedShares: miner.rejectedShares,
      };
    }

    if (miner.braiinsVersion === 'v22') return fetchV22Stats(miner);
    if (miner.braiinsVersion === 'v23') return fetchGrpcStats(miner, miner.apiPort || 50051);
    return fetchV25RestStats(miner);
  },

  async startMining(miner: MinerDeviceRecord): Promise<ActionResult> {
    if (miner.connectionMode === 'simulator') {
      return { ok: true, message: 'Simulator: Mining gestartet.' };
    }
    try {
      if (miner.braiinsVersion === 'v22') {
        await sendCgminerCommand(miner.ipAddress, miner.apiPort || 4028, 'resume');
        return { ok: true, message: 'BOS v22 (CGMiner resume) gesendet.' };
      }
      if (miner.braiinsVersion === 'v23') {
        const port = miner.apiPort || 50051;
        const proto = getBosProto();
        const client = new proto.ActionsService(`${miner.ipAddress}:${port}`, grpc.credentials.createInsecure());
        try {
          const md = await getGrpcSessionMetadata(miner, port);
          await grpcUnary(client, 'Start', {}, md);
          return { ok: true, message: 'BOS v23 (gRPC ActionsService/Start) gesendet.' };
        } finally {
          client.close();
        }
      }
      const token = await getRestToken(miner);
      const res = await fetch(`http://${miner.ipAddress}:${miner.apiPort || 80}/api/v1/actions/start`, {
        method: 'PUT',
        headers: token ? { Authorization: token } : {},
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, message: 'BOS v25 (REST /api/v1/actions/start) gesendet.' };
    } catch (err) {
      return { ok: false, message: `Start fehlgeschlagen: ${(err as Error).message}` };
    }
  },

  async pauseMining(miner: MinerDeviceRecord): Promise<ActionResult> {
    if (miner.connectionMode === 'simulator') {
      return { ok: true, message: 'Simulator: Mining gestoppt.' };
    }
    try {
      if (miner.braiinsVersion === 'v22') {
        await sendCgminerCommand(miner.ipAddress, miner.apiPort || 4028, 'pause');
        return { ok: true, message: 'BOS v22 (CGMiner pause) gesendet.' };
      }
      if (miner.braiinsVersion === 'v23') {
        const port = miner.apiPort || 50051;
        const proto = getBosProto();
        const client = new proto.ActionsService(`${miner.ipAddress}:${port}`, grpc.credentials.createInsecure());
        try {
          const md = await getGrpcSessionMetadata(miner, port);
          await grpcUnary(client, 'Pause', {}, md);
          return { ok: true, message: 'BOS v23 (gRPC ActionsService/Pause) gesendet.' };
        } finally {
          client.close();
        }
      }
      const token = await getRestToken(miner);
      const res = await fetch(`http://${miner.ipAddress}:${miner.apiPort || 80}/api/v1/actions/pause`, {
        method: 'PUT',
        headers: token ? { Authorization: token } : {},
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, message: 'BOS v25 (REST /api/v1/actions/pause) gesendet.' };
    } catch (err) {
      return { ok: false, message: `Stopp fehlgeschlagen: ${(err as Error).message}` };
    }
  },

  async rebootMiner(miner: MinerDeviceRecord): Promise<ActionResult> {
    if (miner.connectionMode === 'simulator') {
      return { ok: true, message: 'Simulator: BOSminer Neustart ausgeführt.' };
    }
    try {
      if (miner.braiinsVersion === 'v22') {
        await sendCgminerCommand(miner.ipAddress, miner.apiPort || 4028, 'restart');
        return { ok: true, message: 'BOS v22 Neustart gesendet.' };
      }
      if (miner.braiinsVersion === 'v23') {
        const port = miner.apiPort || 50051;
        const proto = getBosProto();
        const client = new proto.ActionsService(`${miner.ipAddress}:${port}`, grpc.credentials.createInsecure());
        try {
          const md = await getGrpcSessionMetadata(miner, port);
          await grpcUnary(client, 'Restart', {}, md);
          return { ok: true, message: 'BOS v23 Neustart gesendet.' };
        } finally {
          client.close();
        }
      }
      const token = await getRestToken(miner);
      const res = await fetch(`http://${miner.ipAddress}:${miner.apiPort || 80}/api/v1/actions/restart`, {
        method: 'PUT',
        headers: token ? { Authorization: token } : {},
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, message: 'BOS v25 Neustart gesendet.' };
    } catch (err) {
      return { ok: false, message: `Neustart fehlgeschlagen: ${(err as Error).message}` };
    }
  },

  async setPool(
    miner: MinerDeviceRecord,
    poolUrl: string,
    poolWorker: string,
    poolPassword: string
  ): Promise<ActionResult> {
    if (miner.connectionMode === 'simulator') {
      return { ok: true, message: `Simulator: Pool auf ${poolUrl} (${poolWorker}) gesetzt.` };
    }
    try {
      if (miner.braiinsVersion === 'v22') {
        const port = miner.apiPort || 4028;
        await sendCgminerCommand(miner.ipAddress, port, 'addpool', `${poolUrl},${poolWorker},${poolPassword || 'x'}`);
        const poolsRes = await sendCgminerCommand(miner.ipAddress, port, 'pools');
        const lastIdx = Math.max(0, (poolsRes?.POOLS?.length || 1) - 1);
        await sendCgminerCommand(miner.ipAddress, port, 'switchpool', String(lastIdx));
        return { ok: true, message: 'BOS v22 Pool via addpool/switchpool aktualisiert.' };
      }
      if (miner.braiinsVersion === 'v23') {
        const port = miner.apiPort || 50051;
        const proto = getBosProto();
        const client = new proto.PoolService(`${miner.ipAddress}:${port}`, grpc.credentials.createInsecure());
        try {
          const md = await getGrpcSessionMetadata(miner, port);
          const groups = await grpcUnary<any>(client, 'GetPoolGroups', {}, md);
          const groupUid = groups?.pool_groups?.[0]?.uid || 'group-1';
          await grpcUnary(
            client,
            'UpdatePoolGroup',
            {
              uid: groupUid,
              name: 'Primary',
              pools: [{ uid: 'pool-1', url: poolUrl, user: poolWorker, password: poolPassword || 'x', enabled: true }],
              save_action: true,
            },
            md
          );
          return { ok: true, message: 'BOS v23 Pool via gRPC PoolService aktualisiert.' };
        } finally {
          client.close();
        }
      }
      const token = await getRestToken(miner);
      const res = await fetch(`http://${miner.ipAddress}:${miner.apiPort || 80}/api/v1/pools/batch`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: JSON.stringify([
          {
            name: 'Default',
            pools: [{ url: poolUrl, user: poolWorker, password: poolPassword || 'x', enabled: true }],
          },
        ]),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, message: 'BOS v25 Pool via REST /api/v1/pools/batch aktualisiert.' };
    } catch (err) {
      return { ok: false, message: `Pool-Konfiguration fehlgeschlagen: ${(err as Error).message}` };
    }
  },

  async setPowerTarget(miner: MinerDeviceRecord, targetWatt: number): Promise<ActionResult> {
    if (miner.connectionMode === 'simulator') {
      return { ok: true, message: `Simulator: Power Target auf ${targetWatt} W gesetzt.` };
    }
    try {
      if (miner.braiinsVersion === 'v22') {
        // BOS v22.08+ exposes GraphQL on port 80; legacy v22 requires BOSminer TOML / GraphQL
        const res = await fetch(`http://${miner.ipAddress}/graphql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: `mutation { bosminer { config { updateAutotuning(input: { powerTarget: ${Math.round(targetWatt)} }) { __typename } } } }`,
          }),
          signal: AbortSignal.timeout(3500),
        });
        if (!res.ok) {
          throw new Error('BOS v22 GraphQL Power-Target Endpunkt nicht erreichbar (TCP 4028 unterstützt kein direktes Watt-Limit).');
        }
        return { ok: true, message: `BOS v22 Power Target via GraphQL auf ${targetWatt} W gesetzt.` };
      }
      if (miner.braiinsVersion === 'v23') {
        const port = miner.apiPort || 50051;
        const proto = getBosProto();
        const client = new proto.PerformanceService(`${miner.ipAddress}:${port}`, grpc.credentials.createInsecure());
        try {
          const md = await getGrpcSessionMetadata(miner, port);
          await grpcUnary(
            client,
            'SetPowerTarget',
            { power_target: { watt: Math.round(targetWatt) }, save_action: true },
            md
          );
          return { ok: true, message: `BOS v23 Power Target via gRPC auf ${targetWatt} W gesetzt.` };
        } finally {
          client.close();
        }
      }
      const token = await getRestToken(miner);
      const res = await fetch(`http://${miner.ipAddress}:${miner.apiPort || 80}/api/v1/performance/power-target`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: JSON.stringify({ watt: Math.round(targetWatt), save_action: true }),
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, message: `BOS v25 Power Target via REST auf ${targetWatt} W gesetzt.` };
    } catch (err) {
      return { ok: false, message: `Power Target fehlgeschlagen: ${(err as Error).message}` };
    }
  },
};
