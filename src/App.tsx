import { useEffect, useState } from 'react';
import { api } from './api';
import { AdminAuthScreen } from './components/AdminAuthScreen';
import { AdminDashboard } from './components/AdminDashboard';
import { VisitorPage } from './components/VisitorPage';
import type { AdminUser, AuthStatus } from './types';

function extractVisitorSlug(pathname: string): string | null {
  const match = pathname.match(/^\/p\/([^/]+)\/?$/i);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Security: Bearer session token stored strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const visitorSlug = extractVisitorSlug(pathname);

  useEffect(() => {
    if (visitorSlug) return;
    api
      .getAuthStatus()
      .then((status) => {
        setAuthStatus(status);
        setAuthError(null);
      })
      .catch((err) => {
        setAuthError(err instanceof Error ? err.message : 'Unable to reach server.');
      });
  }, [visitorSlug]);

  function navigateTo(nextPath: string) {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
    }
  }

  if (visitorSlug) {
    return (
      <VisitorPage
        slug={visitorSlug}
        onBackToAdmin={token && admin ? () => navigateTo('/') : undefined}
      />
    );
  }

  if (authError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
          <h1 className="font-display text-lg font-bold text-slate-900">Connection Error</h1>
          <p className="text-sm text-slate-600">{authError}</p>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">Loading Klyia Scan &amp; Connect...</div>
      </div>
    );
  }

  if (!token || !admin) {
    return (
      <AdminAuthScreen
        authStatus={authStatus}
        onAuthenticated={(newToken, newAdmin) => {
          setToken(newToken);
          setAdmin(newAdmin);
        }}
      />
    );
  }

  return (
    <AdminDashboard
      token={token}
      admin={admin}
      authStatus={authStatus}
      onLogout={() => {
        setToken(null);
        setAdmin(null);
      }}
      onNavigateVisitor={(slug) => navigateTo(`/p/${slug}`)}
    />
  );
}
