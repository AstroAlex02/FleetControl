export type UserRole = 'admin' | 'user';

export type BraiinsVersion = 'v22' | 'v23' | 'v25';

export type MinerConnectionMode = 'live' | 'simulator';

export type MinerOperatingState = 'hashing' | 'paused' | 'tuning' | 'stopped' | 'error' | 'offline';

export type AssignmentStatus = 'pending' | 'active' | 'expired' | 'revoked';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  savedPoolUrl?: string | null;
  savedPoolWorker?: string | null;
  savedPoolPassword?: string | null;
  savedPayoutAddress?: string | null;
  createdAt: string;
}

export interface AppSettings {
  defaultPoolUrl: string;
  defaultPoolWorker: string;
  defaultPoolPassword: string;
  defaultPayoutAddress: string;
  webappControlPaused: boolean;
}

export interface Miner {
  id: number;
  name: string;
  ipAddress: string;
  apiPort: number;
  braiinsVersion: BraiinsVersion;
  connectionMode: MinerConnectionMode;
  minerUsername: string;
  hasPassword: boolean;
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
  powerTargetW: number;
  acceptedShares: number;
  rejectedShares: number;
  lastError: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  activeAssignment?: {
    id: number;
    userId: number;
    username: string;
    displayName: string;
    status: AssignmentStatus;
    durationMinutes: number;
    startedAt: string | null;
    expiresAt: string | null;
  } | null;
}

export interface MinerAssignment {
  id: number;
  userId: number;
  username: string;
  displayName: string;
  minerId: number;
  minerName: string;
  minerModel: string;
  braiinsVersion: BraiinsVersion;
  durationMinutes: number;
  startedAt: string | null;
  expiresAt: string | null;
  stoppedAt: string | null;
  status: AssignmentStatus;
  poolUrl: string;
  poolWorker: string;
  poolPassword: string;
  payoutAddress: string;
  configConfirmed: boolean;
  powerTargetW: number;
  avgHashrateThs: number;
  peakHashrateThs: number;
  totalEnergyKwh: number;
  estimatedSats: number;
  acceptedShares: number;
  rejectedShares: number;
  sampleCount: number;
  createdAt: string;
  miner?: Miner;
}

export interface TelemetryPoint {
  id: number;
  minerId: number;
  minerName?: string;
  assignmentId: number | null;
  timestamp: string;
  hashrateThs: number;
  powerW: number;
  tempChipC: number;
  tempBoardC: number;
  fanSpeedPct: number;
  poolUrl: string;
  acceptedShares: number;
  state: MinerOperatingState;
}

export interface AuditLogEntry {
  id: number;
  userId: number | null;
  username: string;
  minerId: number | null;
  minerName: string | null;
  action: string;
  details: string;
  ipAddress: string | null;
  createdAt: string;
}

export interface BraiinsProtocolInfo {
  version: BraiinsVersion;
  protocolName: string;
  defaultPort: number;
  transport: string;
  endpointsSummary: string;
  authMethod: string;
}
