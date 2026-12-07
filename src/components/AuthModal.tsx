import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../utils/api';
import type { AuthUser } from '../types';

interface AuthModalProps {
  open: boolean;
  needsAdminSetup: boolean;
  envAdminConfigured: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

export function AuthModal({
  open,
  needsAdminSetup,
  envAdminConfigured,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [username, setUsername] = useState(needsAdminSetup ? 'admin' : '');
  const [fullName, setFullName] = useState('');
  const [badgeNumber, setBadgeNumber] = useState('LIC-4BRD-101');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsAdminSetup) {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/bootstrap-admin', {
          method: 'POST',
          body: { username, fullName, badgeNumber, password },
        });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: { username, password },
        });
        onAuthenticated(res.token, res.user);
      }
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md border border-[#223047] bg-[#0f1724] text-slate-100">
        <div className="flex items-center justify-between border-b border-[#223047] px-5 py-3.5">
          <div className="flex items-center gap-2">
            {needsAdminSetup ? (
              <ShieldCheck className="h-4 w-4 text-sky-400" />
            ) : (
              <Lock className="h-4 w-4 text-sky-400" />
            )}
            <h2 id="auth-modal-title" className="text-sm font-semibold">
              {needsAdminSetup
                ? 'First-Run Local Administrator Setup'
                : 'Local Workstation Authentication'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication dialog"
            className="p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-slate-300">
            {needsAdminSetup
              ? 'No local administrator has been claimed on this offline SQLite workstation yet. Create the initial Administrator & Lead Inspector credential to unlock evidence recording, inspector sign-off, and user management.'
              : envAdminConfigured
                ? 'Sign in with a local workstation account or the configured environment administrator credential.'
                : 'Sign in with your local 4 BRD Technician, Certified Inspector, or Administrator credentials.'}
          </p>

          <div>
            <label htmlFor="auth-username" className="mb-1 block text-xs font-medium text-slate-300">
              Username
            </label>
            <input
              id="auth-username"
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. admin or m.deshmukh"
              className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {needsAdminSetup && (
            <>
              <div>
                <label htmlFor="auth-fullname" className="mb-1 block text-xs font-medium text-slate-300">
                  Full Name
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Wg Cdr M. Deshmukh"
                  className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-badge" className="mb-1 block text-xs font-medium text-slate-300">
                  4 BRD License / Badge ID
                </label>
                <input
                  id="auth-badge"
                  type="text"
                  required
                  value={badgeNumber}
                  onChange={(e) => setBadgeNumber(e.target.value)}
                  placeholder="LIC-4BRD-101"
                  className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-medium text-slate-300">
              Password {needsAdminSetup ? '(min 8 characters)' : ''}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={needsAdminSetup ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter local workstation password"
              className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="border border-[#223047] bg-[#151f30] px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {submitting
                ? 'Verifying...'
                : needsAdminSetup
                  ? 'Claim Administrator Account'
                  : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
