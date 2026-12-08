import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  LogOut,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  ScrollText,
  Server,
  Sliders,
  Terminal,
  Trash2,
  Users,
  Wifi,
} from 'lucide-react';
import { api } from '../api/client';
import {
  computeEfficiencyJPerTh,
  computeRemainingSeconds,
  formatDurationHMS,
  getBraiinsProtocolInfo,
} from '../shared/miningMath';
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
import { TelemetryChart, type ChartMetric } from './TelemetryChart';
import { ThemeToggleButton } from './ThemeProvider';
import { ProxmoxInstallGuide } from './ProxmoxInstallGuide';

type AdminTab = 'overview' | 'miners' | 'users' | 'logs' | 'install';

interface AdminDashboardProps {
  currentUser: AuthUser;
  onLogout: () => void;
}

const STATE_LABELS: Record<string, { label: string; colorClass: string }> = {
  hashing: { label: 'Aktiv', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  tuning: { label: 'Neustart / Tuning', colorClass: 'text-amber-700 dark:text-sky-400' },
  paused: { label: 'Pausiert', colorClass: 'text-slate-600 dark:text-slate-400' },
  stopped: { label: 'Gestoppt', colorClass: 'text-slate-600 dark:text-slate-400' },
  offline: { label: 'Offline', colorClass: 'text-red-700 dark:text-red-400' },
  error: { label: 'Fehler', colorClass: 'text-red-700 dark:text-red-400' },
};

const ACTION_LABELS: Record<string, string> = {
  USER_LOGIN: 'Anmeldung',
  USER_LOGOUT: 'Abmeldung',
  ADMIN_BOOTSTRAPPED: 'Admin-Setup',
  MINER_ADDED: 'Miner hinzugefügt',
  MINER_DELETED: 'Miner entfernt',
  ADMIN_MINER_STARTED: 'Admin Start',
  ADMIN_MINER_PAUSED: 'Admin Pause',
  USER_CREATED: 'Benutzer erstellt',
  USER_DELETED: 'Benutzer gelöscht',
  MINER_ASSIGNED: 'Miner zugewiesen',
  ASSIGNMENT_REVOKED: 'Zuweisung beendet',
  MINER_STARTED: 'Miner gestartet',
  MINER_STOPPED: 'Miner gestoppt',
  MINER_REBOOTED: 'Miner neugestartet',
  POOL_UPDATED: 'Pool geändert',
  CONFIG_CONFIRMED: 'Pool & Auszahlung übernommen',
  POWER_TARGET_UPDATED: 'Leistung geändert',
  TIMER_EXPIRED_MINER_STOPPED: 'Zeitlimit abgelaufen (0 W)',
  MINER_STOPPED_ON_ASSIGN: 'Zwangsstopp bei Zuweisung',
  SETTINGS_UPDATED: 'Default-Konfiguration gespeichert',
  DEFAULTS_APPLIED_IDLE_MINERS: 'Defaults auf freie Miner angewendet',
  MASTER_SWITCH_ENABLED: 'Hauptschalter aktiviert',
  MASTER_SWITCH_DISABLED: 'Hauptschalter deaktiviert',
  MASTER_SWITCH_REVOKED_LEASE: 'Lease durch Hauptschalter beendet',
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ currentUser, onLogout }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [miners, setMiners] = useState<Miner[]>([]);
  const [samples, setSamples] = useState<TelemetryPoint[]>([]);
  const [activeAssignmentsCount, setActiveAssignmentsCount] = useState(0);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [assignments, setAssignments] = useState<MinerAssignment[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [chartMetric, setChartMetric] = useState<ChartMetric>('hashrate');
  const [chartMinerId, setChartMinerId] = useState<number | 'all'>('all');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [defaultPoolUrl, setDefaultPoolUrl] = useState('stratum+tcp://eu.stratum.braiins.com:3333');
  const [defaultPoolWorker, setDefaultPoolWorker] = useState('fleet');
  const [defaultPoolPassword, setDefaultPoolPassword] = useState('x');
  const [defaultPayoutAddress, setDefaultPayoutAddress] = useState('');
  const settingsInitializedRef = useRef(false);
  const [busySettings, setBusySettings] = useState(false);

  // Add Miner Form State
  const [minerName, setMinerName] = useState('');
  const [minerIp, setMinerIp] = useState('');
  const [minerVersion, setMinerVersion] = useState<BraiinsVersion>('v25');
  const [minerPort, setMinerPort] = useState(80);
  const [minerMode, setMinerMode] = useState<MinerConnectionMode>('live');
  const [minerUsername, setMinerUsername] = useState('root');
  const [minerPassword, setMinerPassword] = useState('');
  const [minerModel, setMinerModel] = useState('Antminer S21');
  const [minerMaxPower, setMinerMaxPower] = useState(3500);
  const [minerNominalHr, setMinerNominalHr] = useState(200);
  const [testResults, setTestResults] = useState<Record<number, string>>({});

  // Create User Form State
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newUserPoolUrl, setNewUserPoolUrl] = useState('');
  const [newUserPoolWorker, setNewUserPoolWorker] = useState('');
  const [newUserPoolPassword, setNewUserPoolPassword] = useState('');
  const [newUserPayoutAddress, setNewUserPayoutAddress] = useState('');

  // Assign Miners Form State
  const [assignUserId, setAssignUserId] = useState<number | ''>('');
  const [assignMinerIds, setAssignMinerIds] = useState<number[]>([]);
  const [assignDuration, setAssignDuration] = useState(60);

  // User & Log Filters
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'user' | 'admin'>('all');
  const [userSearchFilter, setUserSearchFilter] = useState('');
  const [logUserIdFilter, setLogUserIdFilter] = useState<number | 'all'>('all');
  const [logActionFilter, setLogActionFilter] = useState<string>('all');
  const [downloadingLog, setDownloadingLog] = useState(false);

  async function loadAllData() {
    try {
      const [overview, usersRes, assignRes, logsRes] = await Promise.all([
        api.getAdminOverview(),
        api.getUsers(),
        api.getAssignments(),
        api.getAuditLogs({
          userId: logUserIdFilter === 'all' ? null : logUserIdFilter,
          action: logActionFilter === 'all' ? null : logActionFilter,
        }),
      ]);
      setMiners(overview.miners);
      setSamples(overview.samples);
      setActiveAssignmentsCount(overview.activeAssignmentsCount);
      setSettings(overview.settings);
      if (!settingsInitializedRef.current && overview.settings) {
        setDefaultPoolUrl(overview.settings.defaultPoolUrl);
        setDefaultPoolWorker(overview.settings.defaultPoolWorker);
        setDefaultPoolPassword(overview.settings.defaultPoolPassword);
        setDefaultPayoutAddress(overview.settings.defaultPayoutAddress || '');
        settingsInitializedRef.current = true;
      }
      setUsers(usersRes.users);
      setAssignments(assignRes.assignments);
      setLogs(logsRes.logs);
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAllData();
    const poll = setInterval(() => {
      void loadAllData();
    }, 3000);
    const ticker = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(poll);
      clearInterval(ticker);
    };
  }, [logUserIdFilter, logActionFilter]);

  function handleVersionChange(v: BraiinsVersion) {
    setMinerVersion(v);
    setMinerPort(getBraiinsProtocolInfo(v).defaultPort);
  }

  async function handleAddMiner(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await api.createMiner({
        name: minerName,
        ipAddress: minerIp,
        apiPort: minerPort,
        braiinsVersion: minerVersion,
        connectionMode: minerMode,
        minerUsername,
        minerPassword,
        model: minerModel,
        maxPowerW: minerMaxPower,
        nominalHashrateThs: minerNominalHr,
        powerTargetW: Math.round(minerMaxPower * 0.9),
      });
      setMinerName('');
      setMinerIp('');
      setMinerPassword('');
      setFeedback({ type: 'ok', text: 'Miner erfolgreich hinzugefügt.' });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleTestMiner(miner: Miner) {
    setTestResults((prev) => ({ ...prev, [miner.id]: 'Teste Verbindung…' }));
    try {
      const res = await api.testMinerConnection(miner.id);
      if (res.ok) {
        setTestResults((prev) => ({
          ...prev,
          [miner.id]: `Verbunden (${res.hashrateThs} TH/s · ${res.tempChipC} °C)`,
        }));
      } else {
        setTestResults((prev) => ({ ...prev, [miner.id]: `Fehler: ${res.error || 'Nicht erreichbar'}` }));
      }
    } catch (err) {
      setTestResults((prev) => ({ ...prev, [miner.id]: `Fehler: ${(err as Error).message}` }));
    }
  }

  async function handleAdminAction(minerId: number, action: 'start' | 'pause') {
    setFeedback(null);
    try {
      const res = await api.adminMinerAction(minerId, action);
      setFeedback({ type: 'ok', text: res.message });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleDeleteMiner(miner: Miner) {
    setFeedback(null);
    try {
      await api.deleteMiner(miner.id);
      setFeedback({ type: 'ok', text: `Miner '${miner.name}' entfernt.` });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusySettings(true);
    setFeedback(null);
    try {
      const res = await api.updateAdminSettings({
        defaultPoolUrl,
        defaultPoolWorker,
        defaultPoolPassword,
        defaultPayoutAddress,
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: 'Default-Pool & Default-Auszahlungsadresse gespeichert.' });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusySettings(false);
    }
  }

  async function handleApplyDefaultsToIdle() {
    setBusySettings(true);
    setFeedback(null);
    try {
      const res = await api.applyDefaultsToIdleMiners({
        defaultPoolUrl,
        defaultPoolWorker,
        defaultPoolPassword,
        defaultPayoutAddress,
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: res.message });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusySettings(false);
    }
  }

  async function handleEnableMasterSwitch() {
    setBusySettings(true);
    setFeedback(null);
    try {
      const res = await api.enableMasterSwitch({
        defaultPoolUrl,
        defaultPoolWorker,
        defaultPoolPassword,
        defaultPayoutAddress,
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: res.message });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusySettings(false);
    }
  }

  async function handleDisableMasterSwitch() {
    setBusySettings(true);
    setFeedback(null);
    try {
      const res = await api.disableMasterSwitch();
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: res.message });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusySettings(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await api.createUser({
        username: newUsername,
        displayName: newDisplayName || newUsername,
        password: newPassword,
        ...(newUserPoolUrl.trim() ? { defaultPoolUrl: newUserPoolUrl.trim() } : {}),
        ...(newUserPoolWorker.trim() ? { defaultPoolWorker: newUserPoolWorker.trim() } : {}),
        ...(newUserPoolPassword.trim() ? { defaultPoolPassword: newUserPoolPassword.trim() } : {}),
        ...(newUserPayoutAddress.trim() ? { defaultPayoutAddress: newUserPayoutAddress.trim() } : {}),
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewUserPoolUrl('');
      setNewUserPoolWorker('');
      setNewUserPoolPassword('');
      setNewUserPayoutAddress('');
      setAssignUserId(res.user.id);
      setFeedback({ type: 'ok', text: `Benutzer '${res.user.username}' erstellt.` });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleDeleteUser(user: AuthUser) {
    setFeedback(null);
    try {
      await api.deleteUser(user.id);
      setFeedback({ type: 'ok', text: `Benutzer '${user.username}' gelöscht.` });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleCreateAssignments(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!assignUserId) {
      setFeedback({ type: 'err', text: 'Bitte einen Benutzer auswählen.' });
      return;
    }
    if (assignMinerIds.length === 0) {
      setFeedback({ type: 'err', text: 'Bitte mindestens einen Miner auswählen.' });
      return;
    }
    try {
      const res = await api.createAssignments({
        userId: Number(assignUserId),
        minerIds: assignMinerIds,
        durationMinutes: assignDuration,
      });
      setAssignMinerIds([]);
      setFeedback({
        type: 'ok',
        text: `${res.assignments.length} Miner für ${assignDuration} Minuten zugewiesen.`,
      });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  async function handleRevokeAssignment(id: number) {
    setFeedback(null);
    try {
      await api.revokeAssignment(id);
      setFeedback({ type: 'ok', text: 'Zuweisung beendet und Miner gestoppt.' });
      await loadAllData();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  }

  const totalHashrate = useMemo(
    () => Math.round(miners.reduce((acc, m) => acc + m.currentHashrateThs, 0) * 100) / 100,
    [miners]
  );
  const totalPower = useMemo(() => Math.round(miners.reduce((acc, m) => acc + m.currentPowerW, 0)), [miners]);
  const hashingCount = useMemo(() => miners.filter((m) => m.state === 'hashing').length, [miners]);
  const freeMiners = useMemo(() => miners.filter((m) => !m.activeAssignment), [miners]);

  const assignableUsers = useMemo(() => users.filter((u) => u.role === 'user'), [users]);
  const filteredUsers = useMemo(() => {
    const q = userSearchFilter.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [users, userRoleFilter, userSearchFilter]);

  async function handleDownloadLogs() {
    setDownloadingLog(true);
    setFeedback(null);
    try {
      const selectedUser =
        logUserIdFilter === 'all' ? null : users.find((u) => u.id === logUserIdFilter) ?? null;
      const actionLabel =
        logActionFilter === 'all' ? 'Alle Aktionen' : ACTION_LABELS[logActionFilter] || logActionFilter;
      const { blob, filename } = await api.downloadAuditLogs({
        userId: logUserIdFilter === 'all' ? null : logUserIdFilter,
        action: logActionFilter === 'all' ? null : logActionFilter,
        actionLabel,
        username: selectedUser?.username ?? null,
      });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setFeedback({ type: 'ok', text: `Log-Datei '${filename}' heruntergeladen.` });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setDownloadingLog(false);
    }
  }

  const filteredSamples = useMemo(() => {
    if (chartMinerId === 'all') return samples;
    return samples.filter((s) => s.minerId === chartMinerId);
  }, [samples, chartMinerId]);

  const tabTitles: Record<AdminTab, string> = {
    overview: 'Flotten-Übersicht',
    miners: 'Miner & Braiins OS APIs',
    users: 'Benutzer & Zeitlimits',
    logs: 'Benutzer-Aktivitätslogs',
    install: 'Install / Update (Proxmox)',
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none';
  const selectCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row transition-colors">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 bg-slate-900 dark:bg-slate-900 text-slate-200 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
        <div>
          <div className="px-6 py-5 border-b border-slate-800/90 flex items-center gap-2.5">
            <Cpu className="h-5 w-5 text-amber-400 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
              Fleet Control
            </span>
          </div>

          <nav aria-label="Administrator-Navigation" className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'overview'
                  ? 'bg-amber-500/15 text-amber-300 dark:bg-sky-400/15 dark:text-sky-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Flotten-Übersicht</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('miners')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'miners'
                  ? 'bg-amber-500/15 text-amber-300 dark:bg-sky-400/15 dark:text-sky-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Server className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Miner & API</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'users'
                  ? 'bg-amber-500/15 text-amber-300 dark:bg-sky-400/15 dark:text-sky-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Benutzer & Zeitlimits</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'logs'
                  ? 'bg-amber-500/15 text-amber-300 dark:bg-sky-400/15 dark:text-sky-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <ScrollText className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Benutzer-Logs</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('install')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'install'
                  ? 'bg-amber-500/15 text-amber-300 dark:bg-sky-400/15 dark:text-sky-300'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Install / Update</span>
            </button>
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-800/90 text-xs text-slate-400">
          <div className="font-medium text-slate-200">{currentUser.displayName}</div>
          <div className="mt-0.5 font-mono text-slate-400">@{currentUser.username} · Admin</div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 flex items-center justify-between gap-4 sm:gap-8 shrink-0">
          <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            {tabTitles[activeTab]}
          </h1>
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>{miners.length} Miner registriert</span>
            <span aria-hidden="true">·</span>
            <span>{activeAssignmentsCount} aktive Miet-Sitzungen</span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <ThemeToggleButton />
            <button
              type="button"
              onClick={() => void loadAllData()}
              aria-label="Daten aktualisieren"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Abmelden</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {settings?.webappControlPaused && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-sky-700 bg-amber-50 dark:bg-sky-950/60 px-5 py-4 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="h-5 w-5 text-amber-700 dark:text-sky-400 mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Hauptschalter aktiv – Web-App-Steuerung pausiert
                  </h2>
                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                    Alle Miner nutzen Ihren Default-Pool mit dem jeweiligen Gerätenamen als Worker. Sie können die Geräte jetzt direkt über die native Braiins OS Weboberfläche steuern.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busySettings}
                onClick={() => void handleDisableMasterSwitch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Power className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Web-App-Steuerung fortsetzen</span>
              </button>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-lg border px-4 py-2.5 text-sm flex items-center justify-between ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200'
                  : 'border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-xs font-medium underline ml-4 whitespace-nowrap"
              >
                Schließen
              </button>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Aktive Miner</div>
                  <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {hashingCount}{' '}
                    <span className="text-sm font-normal text-slate-500 dark:text-slate-400">/ {miners.length}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Gesamt-Hashrate</div>
                  <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-amber-600 dark:text-sky-400">
                    {totalHashrate.toFixed(2)}{' '}
                    <span className="text-sm font-normal text-slate-500 dark:text-slate-400">TH/s</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Stromverbrauch gesamt</div>
                  <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {totalPower}{' '}
                    <span className="text-sm font-normal text-slate-500 dark:text-slate-400">W</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Effizienz Flotte</div>
                  <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {computeEfficiencyJPerTh(totalPower, totalHashrate)}{' '}
                    <span className="text-sm font-normal text-slate-500 dark:text-slate-400">J/TH</span>
                  </div>
                </div>
              </div>

              {/* Time-Series Telemetry Graph */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Leistungs- & Telemetrieverlauf
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Zeitliche Nachverfolgung aller Miner-Messwerte im 2-Sekunden-Intervall
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      aria-label="Miner für Graph filtern"
                      value={chartMinerId}
                      onChange={(e) =>
                        setChartMinerId(e.target.value === 'all' ? 'all' : Number(e.target.value))
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                    >
                      <option value="all">Alle Miner (Summe / Durchschnitt)</option>
                      {miners.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>

                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-transparent dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setChartMetric('hashrate')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          chartMetric === 'hashrate'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        Hashrate (TH/s)
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMetric('power')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          chartMetric === 'power'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        Leistung (W)
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMetric('temp')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          chartMetric === 'temp'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        Temperatur (°C)
                      </button>
                    </div>
                  </div>
                </div>

                <TelemetryChart
                  samples={filteredSamples}
                  metric={chartMetric}
                  aggregateByTimestamp={chartMinerId === 'all'}
                  height={250}
                />
              </section>

              {/* Admin Default Pool & Hauptschalter */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                  <form onSubmit={handleSaveSettings} className="lg:col-span-2 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Admin Default-Konfiguration (Pool &amp; Auszahlungsadresse)
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Wird automatisch für neue Benutzer vorbelegt, nach Ablauf eines Zeitlimits wiederhergestellt und kann direkt auf alle ungenutzten Miner übernommen werden.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-1">
                        <label
                          htmlFor="admin-default-pool-url"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Default Pool-URL
                        </label>
                        <input
                          id="admin-default-pool-url"
                          type="text"
                          required
                          value={defaultPoolUrl}
                          onChange={(e) => setDefaultPoolUrl(e.target.value)}
                          placeholder="stratum+tcp://eu.stratum.braiins.com:3333"
                          className={`${inputCls} font-mono text-xs`}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="admin-default-pool-worker"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Standard Worker-Präfix
                        </label>
                        <input
                          id="admin-default-pool-worker"
                          type="text"
                          required
                          value={defaultPoolWorker}
                          onChange={(e) => setDefaultPoolWorker(e.target.value)}
                          placeholder="fleet"
                          className={`${inputCls} font-mono text-xs`}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="admin-default-pool-pass"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Pool-Passwort
                        </label>
                        <input
                          id="admin-default-pool-pass"
                          type="text"
                          value={defaultPoolPassword}
                          onChange={(e) => setDefaultPoolPassword(e.target.value)}
                          placeholder="x"
                          className={`${inputCls} font-mono text-xs`}
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="admin-default-payout"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Admin Default-Auszahlungsadresse (Bitcoin / Lightning)
                      </label>
                      <input
                        id="admin-default-payout"
                        type="text"
                        value={defaultPayoutAddress}
                        onChange={(e) => setDefaultPayoutAddress(e.target.value)}
                        placeholder="bc1q... oder name@wallet.de (optional)"
                        className={`${inputCls} font-mono text-xs`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="submit"
                        disabled={busySettings}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        Default-Einstellungen speichern
                      </button>
                      <button
                        type="button"
                        disabled={busySettings || Boolean(settings?.webappControlPaused)}
                        onClick={() => void handleApplyDefaultsToIdle()}
                        className="rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-3.5 py-2 text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        Auf ungenutzte Miner übernehmen ({freeMiners.length})
                      </button>
                    </div>
                  </form>

                  <div className="lg:border-l lg:border-slate-200 dark:lg:border-slate-800 lg:pl-6 space-y-3">
                    <div className="flex items-center gap-2">
                      <Power className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Hauptschalter (Braiins OS Direkt)
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Setzt auf <strong>allen {miners.length} Minern</strong> Ihren Default-Pool mit dem jeweiligen{' '}
                      <strong>Gerätenamen als Worker</strong> und pausiert die Web-App-Steuerung für die direkte Steuerung über Braiins OS.
                    </p>
                    {settings?.webappControlPaused ? (
                      <button
                        type="button"
                        disabled={busySettings}
                        onClick={() => void handleDisableMasterSwitch()}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Power className="h-4 w-4" aria-hidden="true" />
                        <span>Web-App-Steuerung fortsetzen</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busySettings || miners.length === 0}
                        onClick={() => void handleEnableMasterSwitch()}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Power className="h-4 w-4" aria-hidden="true" />
                        <span>Hauptschalter aktivieren</span>
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* Fleet Table */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Miner-Flotte (Live-Überwachung)
                  </h2>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {settings?.webappControlPaused
                      ? 'Hauptschalter aktiv · Direkte Steuerung über die Braiins OS Weboberfläche'
                      : 'Zugewiesene Miner sind für Administratoren im reinen Lesemodus'}
                  </span>
                </div>

                {loading ? (
                  <div className="p-6 text-sm text-slate-500 dark:text-slate-400">Lade Flottendaten…</div>
                ) : miners.length === 0 ? (
                  <div className="p-8 text-center">
                    <p className="text-sm text-slate-600 dark:text-slate-400">Noch keine Miner registriert.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('miners')}
                      className="mt-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2 text-xs font-semibold"
                    >
                      Ersten Miner hinzufügen
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Miner / Firmware</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Hashrate</th>
                          <th className="px-4 py-3 text-right">Leistung</th>
                          <th className="px-4 py-3 text-right">Chip-Temp</th>
                          <th className="px-4 py-3">Pool / Worker</th>
                          <th className="px-4 py-3">Zuweisung / Kontrolle</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {miners.map((m) => {
                          const st = STATE_LABELS[m.state] || STATE_LABELS.paused;
                          const remaining = m.activeAssignment?.expiresAt
                            ? computeRemainingSeconds(m.activeAssignment.expiresAt, nowMs)
                            : null;
                          return (
                            <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100">{m.name}</div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                  {m.ipAddress}:{m.apiPort} · BOS {m.braiinsVersion} ·{' '}
                                  {m.connectionMode === 'simulator' ? 'Simulator' : 'Live'}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <span className={`text-xs font-semibold ${st.colorClass}`}>{st.label}</span>
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                {m.currentHashrateThs.toFixed(2)} TH/s
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {Math.round(m.currentPowerW)} W
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {m.tempChipC.toFixed(1)} °C
                              </td>
                              <td className="px-4 py-3 max-w-[220px]">
                                <div className="truncate text-xs font-mono text-slate-700 dark:text-slate-300">
                                  {m.poolUrl}
                                </div>
                                <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                                  {m.poolWorker}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                {settings?.webappControlPaused ? (
                                  <a
                                    href={`http://${m.ipAddress}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 dark:border-sky-700 bg-amber-50 dark:bg-sky-950/40 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-sky-300 hover:bg-amber-100 dark:hover:bg-sky-900/50 whitespace-nowrap"
                                  >
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                    <span>Braiins OS ({m.ipAddress})</span>
                                  </a>
                                ) : m.activeAssignment ? (
                                  <div className="text-xs">
                                    <div className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-sky-400">
                                      <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>Nur Überwachung · {m.activeAssignment.displayName}</span>
                                    </div>
                                    <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                                      {m.activeAssignment.status === 'pending'
                                        ? `Bereit (${m.activeAssignment.durationMinutes} Min.)`
                                        : `Restzeit: ${formatDurationHMS(remaining ?? 0)}`}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2">
                                    {m.state === 'hashing' ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleAdminAction(m.id, 'pause')}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                                      >
                                        <Pause className="h-3 w-3" aria-hidden="true" />
                                        <span>Pause</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => void handleAdminAction(m.id, 'start')}
                                        className="inline-flex items-center gap-1 rounded-md bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-2.5 py-1 text-xs font-semibold whitespace-nowrap"
                                      >
                                        <Play className="h-3 w-3" aria-hidden="true" />
                                        <span>Start</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {/* TAB 2: MINERS & BRAIINS OS APIS */}
          {activeTab === 'miners' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Add Miner Form */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 lg:col-span-1">
                <div className="flex items-center gap-2 mb-4">
                  <Plus className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Braiins OS Miner hinzufügen
                  </h2>
                </div>

                <form onSubmit={handleAddMiner} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="m-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Bezeichnung
                    </label>
                    <input
                      id="m-name"
                      type="text"
                      required
                      value={minerName}
                      onChange={(e) => setMinerName(e.target.value)}
                      placeholder="z. B. Rack C-01 · S21"
                      className={inputCls}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="col-span-2">
                      <label
                        htmlFor="m-ip"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        IP-Adresse / Host
                      </label>
                      <input
                        id="m-ip"
                        type="text"
                        required
                        value={minerIp}
                        onChange={(e) => setMinerIp(e.target.value)}
                        placeholder="192.168.1.50"
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="m-port"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        API-Port
                      </label>
                      <input
                        id="m-port"
                        type="number"
                        required
                        min={1}
                        max={65535}
                        value={minerPort}
                        onChange={(e) => setMinerPort(Number(e.target.value))}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="m-ver"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Braiins OS Version
                      </label>
                      <select
                        id="m-ver"
                        value={minerVersion}
                        onChange={(e) => handleVersionChange(e.target.value as BraiinsVersion)}
                        className={selectCls}
                      >
                        <option value="v25">Version 25 (REST + gRPC)</option>
                        <option value="v23">Version 23 (gRPC 50051)</option>
                        <option value="v22">Version 22 (TCP 4028)</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="m-mode"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Verbindungsmodus
                      </label>
                      <select
                        id="m-mode"
                        value={minerMode}
                        onChange={(e) => setMinerMode(e.target.value as MinerConnectionMode)}
                        className={selectCls}
                      >
                        <option value="live">Live-Netzwerk</option>
                        <option value="simulator">Simulator</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="m-user"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Miner Login (User)
                      </label>
                      <input
                        id="m-user"
                        type="text"
                        value={minerUsername}
                        onChange={(e) => setMinerUsername(e.target.value)}
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="m-pass"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Miner Passwort
                      </label>
                      <input
                        id="m-pass"
                        type="password"
                        value={minerPassword}
                        onChange={(e) => setMinerPassword(e.target.value)}
                        placeholder="optional"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label
                        htmlFor="m-model"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Modell
                      </label>
                      <input
                        id="m-model"
                        type="text"
                        value={minerModel}
                        onChange={(e) => setMinerModel(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="m-watt"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Max Watt
                      </label>
                      <input
                        id="m-watt"
                        type="number"
                        min={500}
                        max={15000}
                        value={minerMaxPower}
                        onChange={(e) => setMinerMaxPower(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="m-ths"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Nenn-TH/s
                      </label>
                      <input
                        id="m-ths"
                        type="number"
                        min={10}
                        max={1000}
                        value={minerNominalHr}
                        onChange={(e) => setMinerNominalHr(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    Miner speichern
                  </button>
                </form>
              </section>

              {/* Miner List + Protocol Compatibility Info */}
              <div className="lg:col-span-2 space-y-6">
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Registrierte Hardware
                    </h2>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {miners.map((m) => {
                      const proto = getBraiinsProtocolInfo(m.braiinsVersion);
                      return (
                        <div key={m.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{m.name}</div>
                            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {m.ipAddress}:{m.apiPort} · {proto.protocolName} ·{' '}
                              {m.connectionMode === 'simulator' ? 'Simulator' : 'Live-Netzwerk'}
                            </div>
                            {testResults[m.id] && (
                              <div className="mt-1 text-xs font-mono text-amber-700 dark:text-sky-300">
                                {testResults[m.id]}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleTestMiner(m)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Verbindung testen</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMiner(m)}
                              aria-label={`Miner '${m.name}' löschen`}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                    Braiins OS API-Schnittstellen (v22 · v23 · v25)
                  </h2>
                  <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400">
                    {(['v22', 'v23', 'v25'] as BraiinsVersion[]).map((ver) => {
                      const info = getBraiinsProtocolInfo(ver);
                      return (
                        <div
                          key={ver}
                          className="pb-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0 last:pb-0"
                        >
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            Braiins OS {ver} — {info.protocolName}
                          </div>
                          <div className="mt-0.5 font-mono text-slate-600 dark:text-sky-300/90">
                            Transport: {info.transport} · Auth: {info.authMethod}
                          </div>
                          <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                            Befehle: {info.endpointsSummary}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* TAB 3: USERS & TIME LIMITS */}
          {activeTab === 'users' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Create User */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                    Neuen Benutzer anlegen
                  </h2>
                  <form onSubmit={handleCreateUser} className="space-y-3.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="u-name"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Benutzername (Login)
                        </label>
                        <input
                          id="u-name"
                          type="text"
                          required
                          value={newUsername}
                          onChange={(e) => setNewUsername(e.target.value)}
                          placeholder="max.mustermann"
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="u-display"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Anzeigename
                        </label>
                        <input
                          id="u-display"
                          type="text"
                          value={newDisplayName}
                          onChange={(e) => setNewDisplayName(e.target.value)}
                          placeholder="Max Mustermann"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="u-pass"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Passwort
                      </label>
                      <input
                        id="u-pass"
                        type="password"
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Mindestens 4 Zeichen"
                        className={inputCls}
                      />
                    </div>
                    <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Voreingestellte Pool- &amp; Auszahlungsdaten (leer = Admin-Default)
                      </div>
                      <input
                        id="u-default-pool"
                        aria-label="Default-Pool für Benutzer"
                        type="text"
                        value={newUserPoolUrl}
                        onChange={(e) => setNewUserPoolUrl(e.target.value)}
                        placeholder={settings?.defaultPoolUrl || 'stratum+tcp://eu.stratum.braiins.com:3333'}
                        className={`${inputCls} font-mono text-xs`}
                      />
                      <div className="grid grid-cols-2 gap-2.5">
                        <input
                          id="u-default-worker"
                          aria-label="Default-Worker für Benutzer"
                          type="text"
                          value={newUserPoolWorker}
                          onChange={(e) => setNewUserPoolWorker(e.target.value)}
                          placeholder="Worker (Standard: Präfix.User)"
                          className={`${inputCls} font-mono text-xs`}
                        />
                        <input
                          id="u-default-pass"
                          aria-label="Default-Pool-Passwort für Benutzer"
                          type="text"
                          value={newUserPoolPassword}
                          onChange={(e) => setNewUserPoolPassword(e.target.value)}
                          placeholder={`Passwort (${settings?.defaultPoolPassword || 'x'})`}
                          className={`${inputCls} font-mono text-xs`}
                        />
                      </div>
                      <input
                        id="u-default-payout"
                        aria-label="Default-Auszahlungsadresse für Benutzer"
                        type="text"
                        value={newUserPayoutAddress}
                        onChange={(e) => setNewUserPayoutAddress(e.target.value)}
                        placeholder={
                          settings?.defaultPayoutAddress
                            ? `Admin-Default: ${settings.defaultPayoutAddress}`
                            : 'Auszahlungsadresse (optional)'
                        }
                        className={`${inputCls} font-mono text-xs`}
                      />
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      Benutzer erstellen
                    </button>
                  </form>
                </section>

                {/* Assign Miner(s) with Time Limit */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                    Miner zuweisen & Zeitlimit festlegen
                  </h2>
                  <form onSubmit={handleCreateAssignments} className="space-y-4">
                    <div>
                      <label
                        htmlFor="assign-user"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Benutzer auswählen
                      </label>
                      <select
                        id="assign-user"
                        value={assignUserId}
                        onChange={(e) => setAssignUserId(e.target.value ? Number(e.target.value) : '')}
                        className={selectCls}
                      >
                        <option value="">— Benutzer wählen —</option>
                        {assignableUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.displayName} ({u.username})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Freie Miner auswählen (Mehrfachauswahl möglich)
                      </span>
                      {freeMiners.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 p-3">
                          Aktuell sind alle Miner zugewiesen. Beenden Sie zuerst eine aktive Zuweisung oder fügen Sie einen neuen Miner hinzu.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-950/60 p-2.5">
                          {freeMiners.map((m) => {
                            const checked = assignMinerIds.includes(m.id);
                            return (
                              <label
                                key={m.id}
                                className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 cursor-pointer text-sm"
                              >
                                <span className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setAssignMinerIds((prev) =>
                                        e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id)
                                      );
                                    }}
                                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-amber-500 dark:accent-sky-400"
                                  />
                                  <span className="font-medium text-slate-900 dark:text-slate-100">{m.name}</span>
                                </span>
                                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                  {m.state === 'hashing' ? 'Aktiv (wird gestoppt) · ' : ''}
                                  {m.nominalHashrateThs} TH/s · BOS {m.braiinsVersion}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                        Aktive Miner werden bei der Zuweisung zwingend gestoppt (0 W). Der Benutzer muss vor dem Start Pool & Auszahlungsadresse übernehmen.
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor="assign-duration"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Zeitlimit (Minuten ab Miner-Start)
                      </label>
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          id="assign-duration"
                          type="number"
                          min={1}
                          max={43200}
                          required
                          value={assignDuration}
                          onChange={(e) => setAssignDuration(Number(e.target.value))}
                          className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                        />
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {[5, 60, 240, 1440].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setAssignDuration(mins)}
                              className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              {mins < 60 ? `${mins}m` : `${mins / 60}h`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={freeMiners.length === 0 || !assignUserId || Boolean(settings?.webappControlPaused)}
                      className="w-full rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-sm font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      Miner zuweisen
                    </button>
                  </form>
                </section>
              </div>

              {/* User Management: Saved Pool & Payout Settings Inspection */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Benutzerverwaltung &amp; gespeicherte Einstellungen ({filteredUsers.length} / {users.length})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Übersicht aller Systemkonten (inklusive Admin) sowie der hinterlegten Pool- und Auszahlungsdaten
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="user-search-filter"
                      type="search"
                      aria-label="Benutzer suchen"
                      value={userSearchFilter}
                      onChange={(e) => setUserSearchFilter(e.target.value)}
                      placeholder="Konto suchen…"
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                    />
                    <select
                      id="user-role-filter"
                      aria-label="Konten nach Rolle filtern"
                      value={userRoleFilter}
                      onChange={(e) => setUserRoleFilter(e.target.value as 'all' | 'user' | 'admin')}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                    >
                      <option value="all">Alle Konten ({users.length})</option>
                      <option value="user">Nur Benutzer</option>
                      <option value="admin">Nur Admin</option>
                    </select>
                  </div>
                </div>
                {filteredUsers.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                    Keine passenden Systemkonten für diesen Filter gefunden.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Benutzer / Rolle</th>
                          <th className="px-4 py-3">Pool-URL</th>
                          <th className="px-4 py-3">Worker / Passwort</th>
                          <th className="px-4 py-3">Auszahlungsadresse</th>
                          <th className="px-4 py-3 text-right">Aktion</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {filteredUsers.map((u) => {
                          const isAdminAccount = u.role === 'admin';
                          const displayPoolUrl = isAdminAccount
                            ? settings?.defaultPoolUrl || u.savedPoolUrl
                            : u.savedPoolUrl;
                          const displayWorker = isAdminAccount
                            ? settings?.defaultPoolWorker || u.savedPoolWorker
                            : u.savedPoolWorker;
                          const displayPoolPass = isAdminAccount
                            ? settings?.defaultPoolPassword || u.savedPoolPassword
                            : u.savedPoolPassword;
                          const displayPayout = isAdminAccount
                            ? settings?.defaultPayoutAddress || u.savedPayoutAddress
                            : u.savedPayoutAddress;

                          return (
                            <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-slate-900 dark:text-slate-100">
                                    {u.displayName}
                                  </span>
                                  {isAdminAccount ? (
                                    <span className="rounded bg-amber-100 dark:bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-sky-300">
                                      Admin
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                                      User
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                  @{u.username}
                                </div>
                              </td>
                              <td className="px-4 py-3 max-w-[260px]">
                                <div className="truncate font-mono text-xs text-slate-700 dark:text-slate-300">
                                  {displayPoolUrl || <span className="text-slate-400">— nicht gesetzt —</span>}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="font-mono text-xs text-slate-700 dark:text-slate-300">
                                  {displayWorker || '—'}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  Passwort: {displayPoolPass || 'x'}
                                </div>
                              </td>
                              <td className="px-4 py-3 max-w-[260px]">
                                <div className="truncate font-mono text-xs text-amber-700 dark:text-sky-300">
                                  {displayPayout || (
                                    <span className="text-slate-400 font-sans">Noch keine hinterlegt</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right">
                                {isAdminAccount ? (
                                  <span className="text-xs font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                    System-Admin
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteUser(u)}
                                    aria-label={`Benutzer '${u.username}' löschen`}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-400 transition-colors"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Löschen</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Assignments List */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Aktive &amp; vergangene Zuweisungen
                  </h2>
                </div>
                {assignments.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                    Noch keine Miner-Zuweisungen vorhanden.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Benutzer</th>
                          <th className="px-4 py-3">Miner</th>
                          <th className="px-4 py-3">Pool &amp; Auszahlung</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Zeitlimit / Restzeit</th>
                          <th className="px-4 py-3 text-right">Ø Hashrate</th>
                          <th className="px-4 py-3 text-right">Energie</th>
                          <th className="px-4 py-3 text-right">Aktion</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {assignments.map((a) => {
                          const rem = a.expiresAt ? computeRemainingSeconds(a.expiresAt, nowMs) : null;
                          return (
                            <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100">{a.displayName}</div>
                                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{a.username}</div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="text-slate-900 dark:text-slate-100">{a.minerName}</div>
                                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                  BOS {a.braiinsVersion}
                                </div>
                              </td>
                              <td className="px-4 py-3 max-w-[240px]">
                                <div className="truncate font-mono text-xs text-slate-700 dark:text-slate-300">
                                  {a.poolUrl} ({a.poolWorker})
                                </div>
                                <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {a.payoutAddress || 'Auszahlung noch offen'}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-xs font-semibold">
                                {a.status === 'active' && (
                                  <span className="text-emerald-700 dark:text-emerald-400">Aktiv</span>
                                )}
                                {a.status === 'pending' && (
                                  <span className="text-amber-700 dark:text-sky-400">Bereit</span>
                                )}
                                {a.status === 'expired' && (
                                  <span className="text-slate-500 dark:text-slate-400">Abgelaufen</span>
                                )}
                                {a.status === 'revoked' && (
                                  <span className="text-red-700 dark:text-red-400">Beendet</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                {a.status === 'active' && rem !== null
                                  ? formatDurationHMS(rem)
                                  : `${a.durationMinutes} Min.`}
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {a.avgHashrateThs.toFixed(2)} TH/s
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {a.totalEnergyKwh.toFixed(3)} kWh
                              </td>
                              <td className="px-4 py-3 text-right">
                                {(a.status === 'active' || a.status === 'pending') && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRevokeAssignment(a.id)}
                                    className="rounded-md border border-red-200 dark:border-red-800/70 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 whitespace-nowrap"
                                  >
                                    Beenden
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: AUDIT LOGS */}
          {activeTab === 'logs' && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Benutzer-Logs & Nachverfolgung
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Chronologisches Protokoll aller Anmeldungen, Miner-Starts, Pool- & Leistungsänderungen
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    id="log-user-filter"
                    aria-label="Logs nach Benutzer filtern"
                    value={logUserIdFilter}
                    onChange={(e) =>
                      setLogUserIdFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                    }
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                  >
                    <option value="all">Alle Benutzer</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({u.username}){u.role === 'admin' ? ' · Admin' : ''}
                      </option>
                    ))}
                  </select>

                  <select
                    id="log-action-filter"
                    aria-label="Logs nach Aktion filtern"
                    value={logActionFilter}
                    onChange={(e) => setLogActionFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                  >
                    <option value="all">Alle Aktionen</option>
                    {Object.entries(ACTION_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={downloadingLog}
                    onClick={() => void handleDownloadLogs()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{downloadingLog ? 'Exportiere…' : 'Log herunterladen'}</span>
                  </button>
                </div>
              </div>

              {logs.length === 0 ? (
                <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                  Keine Log-Einträge für diesen Filter vorhanden.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Zeitpunkt</th>
                        <th className="px-4 py-3">Benutzer</th>
                        <th className="px-4 py-3">Aktion</th>
                        <th className="px-4 py-3">Miner</th>
                        <th className="px-4 py-3">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {logs.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2.5 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {new Date(entry.createdAt).toLocaleString('de-DE')}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {entry.username}
                          </td>
                          <td className="px-4 py-2.5 text-xs font-semibold text-amber-700 dark:text-sky-400 whitespace-nowrap">
                            {ACTION_LABELS[entry.action] || entry.action}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {entry.minerName || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                            {entry.details}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* TAB 5: INSTALL / UPDATE (PROXMOX) */}
          {activeTab === 'install' && <ProxmoxInstallGuide />}
        </main>
      </div>
    </div>
  );
};
