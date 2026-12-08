import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Gauge,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sliders,
} from 'lucide-react';
import { api } from '../api/client';
import {
  computeEfficiencyJPerTh,
  computeRemainingSeconds,
  filterSamplesForAssignment,
  formatDurationHMS,
  satsToBtcString,
} from '../shared/miningMath';
import type { AuthUser, MinerAssignment, TelemetryPoint } from '../shared/types';
import { TelemetryChart, type ChartMetric } from './TelemetryChart';
import { ThemeToggleButton } from './ThemeProvider';

interface UserDashboardProps {
  currentUser: AuthUser;
  onLogout: () => void;
}

export const UserDashboard: React.FC<UserDashboardProps> = ({ currentUser, onLogout }) => {
  const [assignments, setAssignments] = useState<MinerAssignment[]>([]);
  const [samples, setSamples] = useState<TelemetryPoint[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chartMetric, setChartMetric] = useState<ChartMetric>('hashrate');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [webappControlPaused, setWebappControlPaused] = useState(false);
  const [hasSavedProfile, setHasSavedProfile] = useState(false);

  // Pool, Payout & Power Form State synced to selected assignment
  const [poolUrl, setPoolUrl] = useState('');
  const [poolWorker, setPoolWorker] = useState('');
  const [poolPassword, setPoolPassword] = useState('x');
  const [payoutAddress, setPayoutAddress] = useState('');
  const [powerTargetW, setPowerTargetW] = useState(3000);
  const [busyAction, setBusyAction] = useState(false);

  async function loadDashboard() {
    try {
      const res = await api.getUserDashboard();
      setAssignments(res.assignments);
      setSamples(res.samples);
      setWebappControlPaused(Boolean(res.webappControlPaused));
      setHasSavedProfile(Boolean(res.savedConfig?.payoutAddress));
      if (res.assignments.length > 0) {
        setSelectedAssignmentId((prev) => {
          if (prev && res.assignments.some((a) => a.id === prev)) return prev;
          return res.assignments[0].id;
        });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
    const poll = setInterval(() => {
      void loadDashboard();
    }, 2000);
    const ticker = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(poll);
      clearInterval(ticker);
    };
  }, []);

  const selected = useMemo(
    () => assignments.find((a) => a.id === selectedAssignmentId) || assignments[0] || null,
    [assignments, selectedAssignmentId]
  );

  useEffect(() => {
    if (!selected) return;
    setPoolUrl(selected.poolUrl);
    setPoolWorker(selected.poolWorker);
    setPoolPassword(selected.poolPassword || 'x');
    setPayoutAddress(selected.payoutAddress || '');
    setPowerTargetW(selected.powerTargetW);
  }, [selected?.id]);

  const remainingSec = useMemo(() => {
    if (!selected) return null;
    if (selected.status === 'pending') return selected.durationMinutes * 60;
    if (selected.status === 'active') return computeRemainingSeconds(selected.expiresAt, nowMs);
    return 0;
  }, [selected, nowMs]);

  const isExpiredOrRevoked =
    selected !== null &&
    (selected.status === 'expired' ||
      selected.status === 'revoked' ||
      (selected.status === 'active' && remainingSec === 0));

  const minerSamples = useMemo(() => {
    return filterSamplesForAssignment(samples, selected?.id);
  }, [samples, selected?.id]);

  async function handleStart() {
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.startUserMiner(selected.id);
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleStop() {
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.stopUserMiner(selected.id);
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReboot() {
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.rebootUserMiner(selected.id);
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSavePool(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.confirmUserConfig(selected.id, {
        poolUrl,
        poolWorker,
        poolPassword,
        payoutAddress,
      });
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleApplyAndStart() {
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.applyAndStartUserMiner(selected.id, {
        poolUrl,
        poolWorker,
        poolPassword,
        payoutAddress,
      });
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSavePower(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.updateUserPowerTarget(selected.id, powerTargetW);
      setFeedback({ type: 'ok', text: res.message });
      await loadDashboard();
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setBusyAction(false);
    }
  }

  const inputCls =
    'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col transition-colors">
      {/* Top Bar */}
      <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 flex items-center justify-between gap-4 sm:gap-8 shrink-0">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Cpu className="h-5 w-5 text-amber-500 dark:text-sky-400" aria-hidden="true" />
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Fleet Control
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
          <span>Angemeldet als {currentUser.displayName}</span>
          <span aria-hidden="true">·</span>
          <span>{assignments.length} Zuweisung(en)</span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <ThemeToggleButton />
          <button
            type="button"
            onClick={() => void loadDashboard()}
            aria-label="Telemetrie aktualisieren"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Abmelden</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 space-y-6">
        {webappControlPaused && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 dark:border-sky-700 bg-amber-50 dark:bg-sky-950/60 px-5 py-4 flex items-start gap-3"
          >
            <AlertTriangle
              className="h-5 w-5 text-amber-700 dark:text-sky-400 mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Web-App-Steuerung pausiert (Administrator-Hauptschalter aktiv)
              </h2>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                Der Administrator hat die Steuerung über die Web-App vorübergehend pausiert. Änderungen oder Miner-Starts sind aktuell nicht möglich.
              </p>
            </div>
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

        {loading ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-sm text-slate-500 dark:text-slate-400">
            Lade Miner-Zuweisungen…
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Keine Miner zugewiesen</h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Der Administrator hat Ihrem Konto aktuell noch keinen Bitcoin-Miner zugewiesen.
            </p>
          </div>
        ) : (
          <>
            {/* Multi-Miner Selector Tabs */}
            {assignments.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {assignments.map((a) => {
                  const isActiveTab = a.id === selected?.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedAssignmentId(a.id)}
                      className={`rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        isActiveTab
                          ? 'border-amber-500 bg-amber-500 text-slate-950 dark:border-sky-400 dark:bg-sky-400 dark:text-slate-950'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {a.minerName} ·{' '}
                      {a.status === 'active'
                        ? 'Aktiv'
                        : a.status === 'pending'
                          ? 'Bereit'
                          : 'Abgelaufen'}
                    </button>
                  );
                })}
              </div>
            )}

            {selected && isExpiredOrRevoked ? (
              /* SESSION SUMMARY WHEN TIMER EXPIRED OR REVOKED */
              <div className="space-y-6">
                <section className="rounded-xl border border-amber-200 dark:border-sky-800/70 bg-amber-50/70 dark:bg-sky-950/40 p-6 flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <ShieldAlert
                      className="h-5 w-5 text-amber-700 dark:text-sky-400 mt-0.5 shrink-0"
                      aria-hidden="true"
                    />
                    <div>
                      <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        {selected.status === 'revoked'
                          ? 'Sitzung beendet – Steuerung entzogen'
                          : 'Zeitlimit abgelaufen – Miner gestoppt & Steuerung entzogen'}
                      </h2>
                      <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                        Ihre Mietzeit für <strong>{selected.minerName}</strong> ({selected.durationMinutes} Min.) ist beendet. Der Miner wurde automatisch angehalten. Nachfolgend finden Sie Ihre vollständige Sitzungs-Zusammenfassung.
                      </p>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Endzeit: {selected.stoppedAt ? new Date(selected.stoppedAt).toLocaleString('de-DE') : '—'}
                  </span>
                </section>

                {/* Summary KPIs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ø Hashrate</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {selected.avgHashrateThs.toFixed(2)}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">TH/s</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Spitze: {selected.peakHashrateThs.toFixed(2)} TH/s
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Geschätzter Ertrag</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-amber-600 dark:text-sky-400">
                      {selected.estimatedSats < 10
                        ? selected.estimatedSats.toFixed(2)
                        : Math.round(selected.estimatedSats).toLocaleString('de-DE')}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">sats</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      ≈ {satsToBtcString(selected.estimatedSats)} BTC
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Energieverbrauch</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {selected.totalEnergyKwh.toFixed(3)}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">kWh</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Power Target: {selected.powerTargetW} W
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Akzeptierte Shares</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {selected.acceptedShares.toLocaleString('de-DE')}
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Abgelehnt: {selected.rejectedShares}
                    </div>
                  </div>
                </div>

                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Sitzungsdetails & Verlauf
                    </h3>
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
                      Pool: {selected.poolUrl} · Worker: {selected.poolWorker}
                      {selected.payoutAddress ? ` · Auszahlung: ${selected.payoutAddress}` : ''}
                    </div>
                  </div>
                  <TelemetryChart
                    samples={minerSamples}
                    metric="hashrate"
                    height={220}
                    emptyLabel="In dieser Sitzung wurden keine Hashrate-Messpunkte aufgezeichnet."
                  />
                </section>
              </div>
            ) : selected && selected.miner ? (
              /* ACTIVE / PENDING USER MINER COCKPIT */
              <div className="space-y-6">
                {/* Timer & Control Header Card */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{selected.minerModel}</span>
                        <span aria-hidden="true">·</span>
                        <span>Braiins OS {selected.braiinsVersion}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            selected.miner.state === 'hashing'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-sky-400'
                          }`}
                        >
                          {selected.miner.state === 'hashing'
                            ? 'Mining aktiv'
                            : selected.miner.state === 'tuning'
                              ? 'Neustart / Tuning läuft'
                              : selected.miner.state === 'offline'
                                ? 'Offline'
                                : 'Pausiert / Bereit'}
                        </span>
                      </div>
                      <h2 className="mt-1 text-lg font-bold text-slate-900 dark:text-slate-100">
                        {selected.minerName}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-5">
                      <div className="text-right">
                        <div className="flex items-center justify-end gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {selected.status === 'pending'
                              ? 'Gebuchte Laufzeit (startet beim Klick auf Start)'
                              : 'Verbleibende Laufzeit'}
                          </span>
                        </div>
                        <div
                          data-testid="countdown-timer"
                          className="mt-0.5 font-mono tabular-nums text-2xl font-bold text-amber-600 dark:text-sky-400"
                        >
                          {formatDurationHMS(remainingSec ?? 0)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {selected.miner.state !== 'hashing' || selected.status === 'pending' ? (
                          <button
                            type="button"
                            disabled={
                              busyAction ||
                              webappControlPaused ||
                              !selected.configConfirmed ||
                              selected.miner.state === 'tuning'
                            }
                            title={
                              !selected.configConfirmed
                                ? 'Bitte zuerst Pool-Einstellungen und Auszahlungsadresse übernehmen.'
                                : selected.miner.state === 'tuning'
                                  ? 'Miner startet gerade neu und nimmt anschließend den Betrieb wieder auf.'
                                  : undefined
                            }
                            onClick={() => void handleStart()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-sm font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <Play className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {selected.miner.state === 'tuning'
                                ? 'Startet neu…'
                                : selected.status === 'pending'
                                  ? 'Miner starten'
                                  : 'Fortsetzen'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction || webappControlPaused}
                            onClick={() => void handleStop()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <Pause className="h-4 w-4" aria-hidden="true" />
                            <span>Miner pausieren</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={
                            busyAction ||
                            webappControlPaused ||
                            !selected.configConfirmed ||
                            selected.miner.state === 'tuning'
                          }
                          onClick={() => void handleReboot()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <RotateCcw
                            className={`h-4 w-4 ${selected.miner.state === 'tuning' ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{selected.miner.state === 'tuning' ? 'Neustart läuft…' : 'Neustart'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  {selected.miner.state === 'tuning' && (
                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-amber-700 dark:text-sky-400">
                      Der Miner führt aktuell einen Neustart bzw. ein Hochfahren durch und nimmt den Mining-Betrieb danach automatisch wieder auf.
                    </div>
                  )}
                  {!selected.configConfirmed && (
                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-amber-700 dark:text-sky-400">
                      Vor dem Start erforderlich: Bitte übernehmen Sie unten Ihre Pool-Einstellungen und eigene Auszahlungsadresse (oder nutzen Sie direkt „Übernehmen & Starten“).
                    </div>
                  )}
                </section>

                {/* 4 Live Telemetry KPIs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Aktuelle Hashrate</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {selected.miner.currentHashrateThs.toFixed(2)}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">TH/s</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Ø Sitzung: {selected.avgHashrateThs.toFixed(2)} TH/s
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Stromverbrauch</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {Math.round(selected.miner.currentPowerW)}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">W</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Effizienz: {computeEfficiencyJPerTh(selected.miner.currentPowerW, selected.miner.currentHashrateThs)} J/TH
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Temperatur & Lüfter</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
                      {selected.miner.tempChipC.toFixed(1)}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">°C</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Board: {selected.miner.tempBoardC.toFixed(1)} °C · Lüfter: {selected.miner.fanSpeedPct}%
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ertrag & Shares</div>
                    <div className="mt-2 font-mono tabular-nums text-2xl font-bold text-amber-600 dark:text-sky-400">
                      {selected.estimatedSats < 10
                        ? selected.estimatedSats.toFixed(2)
                        : Math.round(selected.estimatedSats).toLocaleString('de-DE')}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">sats</span>
                    </div>
                    <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Shares: {selected.acceptedShares} · {selected.totalEnergyKwh.toFixed(3)} kWh
                    </div>
                  </div>
                </div>

                {/* Live Chart */}
                <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Live-Telemetrie</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Aktiver Pool:{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">{selected.miner.poolUrl}</span>{' '}
                        ({selected.miner.poolWorker})
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-transparent dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setChartMetric('hashrate')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          chartMetric === 'hashrate'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Hashrate
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMetric('power')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          chartMetric === 'power'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Leistung
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMetric('temp')}
                        className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          chartMetric === 'temp'
                            ? 'bg-amber-500 text-slate-950 dark:bg-sky-400 dark:text-slate-950 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Temperatur
                      </button>
                    </div>
                  </div>
                  <TelemetryChart
                    samples={minerSamples}
                    metric={chartMetric}
                    height={220}
                    emptyLabel={
                      selected.status === 'pending'
                        ? 'Noch kein Hashrate-Verlauf – der Graph startet erst, sobald Sie den Miner starten.'
                        : 'Warte auf erste Hashrate-Messpunkte…'
                    }
                  />
                </section>

                {/* Pool & Power Target Controls */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Pool & Payout Config */}
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <Sliders className="h-4 w-4 text-amber-500 dark:text-sky-400" aria-hidden="true" />
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Mining-Pool & Auszahlungsadresse
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          selected.configConfirmed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-sky-400'
                        }`}
                      >
                        {selected.configConfirmed ? 'Konfiguration übernommen' : 'Pflicht vor Start'}
                      </span>
                    </div>

                    {hasSavedProfile && !selected.configConfirmed && (
                      <p className="mb-3 text-xs text-slate-600 dark:text-slate-400">
                        Vorausgefüllte Pool- und Auszahlungseinstellungen geladen. Sie können diese jederzeit anpassen oder direkt „Übernehmen & Starten“ klicken.
                      </p>
                    )}

                    <form onSubmit={handleSavePool} className="space-y-3.5">
                      <div>
                        <label
                          htmlFor="u-pool-url"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Stratum Pool-URL
                        </label>
                        <input
                          id="u-pool-url"
                          type="text"
                          required
                          value={poolUrl}
                          onChange={(e) => setPoolUrl(e.target.value)}
                          placeholder="stratum+tcp://eu.stratum.braiins.com:3333"
                          className={inputCls}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="u-pool-worker"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                          >
                            Worker-Name
                          </label>
                          <input
                            id="u-pool-worker"
                            type="text"
                            required
                            value={poolWorker}
                            onChange={(e) => setPoolWorker(e.target.value)}
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="u-pool-pass"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                          >
                            Pool-Passwort
                          </label>
                          <input
                            id="u-pool-pass"
                            type="text"
                            value={poolPassword}
                            onChange={(e) => setPoolPassword(e.target.value)}
                            className={inputCls}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="u-payout-address"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Eigene Auszahlungsadresse (Bitcoin / Lightning)
                        </label>
                        <input
                          id="u-payout-address"
                          type="text"
                          required
                          value={payoutAddress}
                          onChange={(e) => setPayoutAddress(e.target.value)}
                          placeholder="bc1q... oder name@wallet.de"
                          className={inputCls}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <button
                          type="submit"
                          disabled={busyAction || webappControlPaused}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>Konfiguration übernehmen</span>
                        </button>

                        {(selected.miner.state !== 'hashing' || selected.status === 'pending') && (
                          <button
                            type="button"
                            disabled={busyAction || webappControlPaused}
                            onClick={() => void handleApplyAndStart()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <Play className="h-4 w-4" aria-hidden="true" />
                            <span>Übernehmen & Starten</span>
                          </button>
                        )}
                      </div>
                    </form>
                  </section>

                  {/* Power Target Control */}
                  <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <div className="flex items-center gap-2 mb-4">
                      <Gauge className="h-4 w-4 text-amber-500 dark:text-sky-400" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Leistungslimit (Power Target)
                      </h3>
                    </div>

                    <form onSubmit={handleSavePower} className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between text-xs mb-2">
                          <label htmlFor="u-power-range" className="font-medium text-slate-700 dark:text-slate-300">
                            Ziel-Leistungsaufnahme (Watt)
                          </label>
                          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                            {powerTargetW} W{' '}
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              / max. {selected.miner.maxPowerW} W
                            </span>
                          </span>
                        </div>
                        <input
                          id="u-power-range"
                          type="range"
                          min={500}
                          max={selected.miner.maxPowerW}
                          step={50}
                          value={powerTargetW}
                          onChange={(e) => setPowerTargetW(Number(e.target.value))}
                          className="w-full accent-amber-500 dark:accent-sky-400"
                        />
                      </div>

                      <div className="flex items-center gap-3">
                        <label htmlFor="u-power-num" className="sr-only">
                          Leistung in Watt
                        </label>
                        <input
                          id="u-power-num"
                          type="number"
                          min={500}
                          max={selected.miner.maxPowerW}
                          value={powerTargetW}
                          onChange={(e) => setPowerTargetW(Number(e.target.value))}
                          className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={busyAction || webappControlPaused}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>Leistung setzen</span>
                        </button>
                      </div>
                    </form>
                  </section>
                </div>
              </div>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
};
