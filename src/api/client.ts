import type {
  AppSettings,
  AuditLogEntry,
  AuthUser,
  BraiinsVersion,
  Miner,
  MinerAssignment,
  MinerConnectionMode,
  TelemetryPoint,
} from '../shared/types';
import { buildLogExportFilename } from '../shared/logExport';

// Keep auth token strictly in JS memory (never localStorage/sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Anfrage fehlgeschlagen (HTTP ${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthStatus(): Promise<{ needsAdminSetup: boolean; user: AuthUser | null }> {
    return apiFetch('/api/auth/status');
  },

  bootstrapAdmin(body: { username: string; displayName: string; password: string }): Promise<{
    token: string;
    user: AuthUser;
  }> {
    return apiFetch('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(username: string, password: string): Promise<{ token: string; user: AuthUser }> {
    return apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return apiFetch('/api/auth/logout', { method: 'POST' });
  },

  // Admin endpoints
  getAdminOverview(): Promise<{
    miners: Miner[];
    samples: TelemetryPoint[];
    activeAssignmentsCount: number;
    settings: AppSettings;
  }> {
    return apiFetch('/api/admin/overview');
  },

  updateAdminSettings(body: {
    defaultPoolUrl: string;
    defaultPoolWorker: string;
    defaultPoolPassword: string;
    defaultPayoutAddress: string;
  }): Promise<{ settings: AppSettings }> {
    return apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  applyDefaultsToIdleMiners(body?: {
    defaultPoolUrl?: string;
    defaultPoolWorker?: string;
    defaultPoolPassword?: string;
    defaultPayoutAddress?: string;
  }): Promise<{
    settings: AppSettings;
    appliedCount: number;
    skippedCount: number;
    results: Array<{ minerId: number; minerName: string; workerName: string; ok: boolean; message: string }>;
    message: string;
  }> {
    return apiFetch('/api/admin/apply-defaults-idle', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    });
  },

  enableMasterSwitch(body?: {
    defaultPoolUrl?: string;
    defaultPoolWorker?: string;
    defaultPoolPassword?: string;
    defaultPayoutAddress?: string;
  }): Promise<{
    settings: AppSettings;
    results: Array<{ minerId: number; minerName: string; workerName: string; ok: boolean; message: string }>;
    message: string;
  }> {
    return apiFetch('/api/admin/master-switch/enable', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    });
  },

  disableMasterSwitch(): Promise<{ settings: AppSettings; message: string }> {
    return apiFetch('/api/admin/master-switch/disable', {
      method: 'POST',
    });
  },

  createMiner(body: {
    name: string;
    ipAddress: string;
    apiPort: number;
    braiinsVersion: BraiinsVersion;
    connectionMode: MinerConnectionMode;
    minerUsername: string;
    minerPassword: string;
    model: string;
    maxPowerW: number;
    nominalHashrateThs: number;
    powerTargetW: number;
  }): Promise<{ miner: Miner }> {
    return apiFetch('/api/admin/miners', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  testMinerConnection(minerId: number): Promise<{
    ok: boolean;
    state: string;
    hashrateThs: number;
    powerW: number;
    tempChipC: number;
    poolUrl: string;
    error: string | null;
  }> {
    return apiFetch(`/api/admin/miners/${minerId}/test`, { method: 'POST' });
  },

  adminMinerAction(minerId: number, action: 'start' | 'pause'): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/admin/miners/${minerId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  deleteMiner(minerId: number): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/miners/${minerId}`, { method: 'DELETE' });
  },

  getUsers(): Promise<{ users: AuthUser[] }> {
    return apiFetch('/api/admin/users');
  },

  createUser(body: {
    username: string;
    displayName: string;
    password: string;
    defaultPoolUrl?: string;
    defaultPoolWorker?: string;
    defaultPoolPassword?: string;
    defaultPayoutAddress?: string;
  }): Promise<{ user: AuthUser }> {
    return apiFetch('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  deleteUser(userId: number): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
  },

  getAssignments(): Promise<{ assignments: MinerAssignment[] }> {
    return apiFetch('/api/admin/assignments');
  },

  createAssignments(body: {
    userId: number;
    minerIds: number[];
    durationMinutes: number;
  }): Promise<{ assignments: MinerAssignment[] }> {
    return apiFetch('/api/admin/assignments', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  revokeAssignment(assignmentId: number): Promise<{ ok: boolean }> {
    return apiFetch(`/api/admin/assignments/${assignmentId}/revoke`, { method: 'POST' });
  },

  getAuditLogs(params?: { userId?: number | null; action?: string | null }): Promise<{
    logs: AuditLogEntry[];
  }> {
    const search = new URLSearchParams();
    if (params?.userId) search.set('userId', String(params.userId));
    if (params?.action) search.set('action', params.action);
    const qs = search.toString();
    return apiFetch(`/api/admin/logs${qs ? `?${qs}` : ''}`);
  },

  async downloadAuditLogs(params?: {
    userId?: number | null;
    action?: string | null;
    actionLabel?: string | null;
    username?: string | null;
  }): Promise<{ blob: Blob; filename: string }> {
    const search = new URLSearchParams();
    if (params?.userId) search.set('userId', String(params.userId));
    if (params?.action) search.set('action', params.action);
    if (params?.actionLabel) search.set('actionLabel', params.actionLabel);
    const qs = search.toString();

    const headers: Record<string, string> = {};
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
    const res = await fetch(`/api/admin/logs/download${qs ? `?${qs}` : ''}`, { headers });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || `Log-Download fehlgeschlagen (HTTP ${res.status})`);
    }
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename =
      match?.[1] ||
      buildLogExportFilename({
        username: params?.username ?? null,
        action: params?.action ?? null,
      });
    const blob = await res.blob();
    return { blob, filename };
  },

  // User endpoints
  getUserDashboard(): Promise<{
    assignments: MinerAssignment[];
    samples: TelemetryPoint[];
    webappControlPaused: boolean;
    savedConfig: {
      poolUrl: string;
      poolWorker: string;
      poolPassword: string;
      payoutAddress: string;
    };
  }> {
    return apiFetch('/api/user/dashboard');
  },

  startUserMiner(assignmentId: number): Promise<{ ok: boolean; message: string; expiresAt: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/start`, { method: 'POST' });
  },

  applyAndStartUserMiner(
    assignmentId: number,
    body: { poolUrl: string; poolWorker: string; poolPassword: string; payoutAddress: string }
  ): Promise<{ ok: boolean; message: string; expiresAt: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/apply-and-start`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  stopUserMiner(assignmentId: number): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/stop`, { method: 'POST' });
  },

  rebootUserMiner(assignmentId: number): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/reboot`, { method: 'POST' });
  },

  confirmUserConfig(
    assignmentId: number,
    body: { poolUrl: string; poolWorker: string; poolPassword: string; payoutAddress: string }
  ): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/config`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  updateUserPool(
    assignmentId: number,
    body: { poolUrl: string; poolWorker: string; poolPassword: string; payoutAddress: string }
  ): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/pool`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  updateUserPowerTarget(assignmentId: number, powerTargetW: number): Promise<{ ok: boolean; message: string }> {
    return apiFetch(`/api/user/assignments/${assignmentId}/power`, {
      method: 'PUT',
      body: JSON.stringify({ powerTargetW }),
    });
  },
};
