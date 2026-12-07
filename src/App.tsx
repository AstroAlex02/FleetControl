import { useEffect, useState } from 'react';
import { api, setAuthToken } from './api/client';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthScreen } from './components/AuthScreen';
import { ThemeProvider } from './components/ThemeProvider';
import { UserDashboard } from './components/UserDashboard';
import type { AuthUser } from './shared/types';

function AppContent() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let mounted = true;
    api
      .getAuthStatus()
      .then((res) => {
        if (!mounted) return;
        setNeedsAdminSetup(res.needsAdminSetup);
        setUser(res.user);
      })
      .catch(() => {
        if (!mounted) return;
      })
      .finally(() => {
        if (mounted) setCheckingAuth(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Ignore network errors on logout
    }
    setAuthToken(null);
    setUser(null);
    const status = await api.getAuthStatus().catch(() => null);
    if (status) {
      setNeedsAdminSetup(status.needsAdminSetup);
    }
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        Initialisiere Fleet Control…
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsAdminSetup={needsAdminSetup}
        onAuthenticated={(authedUser) => {
          setNeedsAdminSetup(false);
          setUser(authedUser);
        }}
      />
    );
  }

  if (user.role === 'admin') {
    return <AdminDashboard currentUser={user} onLogout={() => void handleLogout()} />;
  }

  return <UserDashboard currentUser={user} onLogout={() => void handleLogout()} />;
}

export default function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}
