import React, { useState } from 'react';
import { Lock, QrCode, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { AdminUser, AuthStatus } from '../types';

interface AdminAuthScreenProps {
  authStatus: AuthStatus;
  onAuthenticated: (token: string, admin: AdminUser) => void;
}

export function AdminAuthScreen({ authStatus, onAuthenticated }: AdminAuthScreenProps) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('Klyia Super Admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isBootstrap = authStatus.needsBootstrap;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isBootstrap && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = isBootstrap
        ? await api.bootstrapAdmin({ email: email.trim(), name: name.trim(), password })
        : await api.loginAdmin({ email: email.trim(), password });
      onAuthenticated(result.token, result.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between px-4 py-8 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <QrCode className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Klyia Scan &amp; Connect
          </span>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">
          Private Console · {authStatus.istDate} IST
        </span>
      </div>

      <main className="my-auto py-10">
        <div className="max-w-md w-full mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-2.5 text-slate-700 mb-3">
            {isBootstrap ? (
              <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0" />
            ) : (
              <Lock className="w-5 h-5 text-slate-700 shrink-0" />
            )}
            <span className="text-xs font-medium text-slate-500">
              {isBootstrap ? 'First-Run Super Admin Setup' : 'Restricted Super Admin Access'}
            </span>
          </div>

          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            {isBootstrap ? 'Create Super Admin Account' : 'Sign in to Klyia Console'}
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            {isBootstrap
              ? 'No Super Admin account exists yet. Set your primary administrator email and password to lock this portal.'
              : 'Manage candidate profiles, permanent QR codes, merchant offers, and coupon redemptions.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {isBootstrap && (
              <div>
                <label htmlFor="admin-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Administrator Name
                </label>
                <input
                  id="admin-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="Klyia Super Admin"
                />
              </div>
            )}

            <div>
              <label htmlFor="admin-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                placeholder="admin@klyiatechnology.com"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                required
                minLength={isBootstrap ? 8 : 1}
                autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                placeholder={isBootstrap ? 'Minimum 8 characters' : 'Enter your password'}
              />
            </div>

            {isBootstrap && (
              <div>
                <label
                  htmlFor="admin-confirm-password"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="admin-confirm-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="Re-enter password"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? isBootstrap
                  ? 'Creating Account...'
                  : 'Signing In...'
                : isBootstrap
                ? 'Initialize Super Admin'
                : 'Sign In'}
            </button>
          </form>

          <p className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500">
            Private access only. Public registration, candidate login, and merchant login are disabled.
          </p>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
        <span>Klyia Scan &amp; Connect · Developed by Klyia Technology</span>
        <span>Database engine: {authStatus.dialect === 'mysql' ? 'MySQL 8' : 'Embedded SQLite'}</span>
      </footer>
    </div>
  );
}
