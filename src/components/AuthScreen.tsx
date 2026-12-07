import React, { useState } from 'react';
import { Cpu, Lock, ShieldCheck } from 'lucide-react';
import { api, setAuthToken } from '../api/client';
import type { AuthUser } from '../shared/types';
import { ThemeToggleButton } from './ThemeProvider';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ needsAdminSetup, onAuthenticated }) => {
  const [username, setUsername] = useState(needsAdminSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsAdminSetup) {
      if (password !== confirmPassword) {
        setError('Passwörter stimmen nicht überein.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.bootstrapAdmin({ username, displayName, password });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.login(username, password);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between px-4 py-6 transition-colors">
      <div className="flex justify-end max-w-5xl w-full mx-auto">
        <ThemeToggleButton />
      </div>

      <div className="mx-auto w-full max-w-md my-auto">
        <div className="mb-8">
          <div className="flex items-center gap-2.5 text-slate-900 dark:text-slate-100">
            <Cpu className="h-6 w-6 text-amber-500 dark:text-sky-400" aria-hidden="true" />
            <span className="text-xl font-bold tracking-tight">Fleet Control</span>
          </div>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {needsAdminSetup
              ? 'Erst-Einrichtung: Legen Sie das Administrator-Konto für Ihren Server fest.'
              : 'Melden Sie sich als Administrator oder Benutzer an, um ASIC-Miner zu überwachen oder zu steuern.'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="mb-5 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {needsAdminSetup ? (
              <>
                <ShieldCheck className="h-4 w-4 text-amber-500 dark:text-sky-400" aria-hidden="true" />
                <span>Administrator-Konto einrichten</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
                <span>Anmeldung</span>
              </>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-username"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Benutzername
              </label>
              <input
                id="auth-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={needsAdminSetup ? 'admin' : 'Benutzername eingeben'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 dark:focus:ring-sky-400/20"
              />
            </div>

            {needsAdminSetup && (
              <div>
                <label
                  htmlFor="auth-displayname"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Anzeigename
                </label>
                <input
                  id="auth-displayname"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 dark:focus:ring-sky-400/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Passwort
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 dark:focus:ring-sky-400/20"
              />
            </div>

            {needsAdminSetup && (
              <div>
                <label
                  htmlFor="auth-password-confirm"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Passwort bestätigen
                </label>
                <input
                  id="auth-password-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-amber-500 dark:focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 dark:focus:ring-sky-400/20"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-slate-950 px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting
                ? 'Wird verarbeitet…'
                : needsAdminSetup
                  ? 'Administrator-Konto erstellen'
                  : 'Anmelden'}
            </button>
          </form>
        </div>

        <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Unterstützte Firmware-Schnittstellen: Braiins OS v22 (CGMiner TCP 4028) · v23 (gRPC 50051) · v25 (REST /api/v1 & gRPC)
        </p>
      </div>

      <div />
    </div>
  );
};
