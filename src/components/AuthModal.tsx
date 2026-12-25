import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../utils/api';
import type { AuthUser } from '../types';

interface AuthModalProps {
  open: boolean;
  needsAdminSetup: boolean;
  envAdminConfigured: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthUser, expiresAt: string) => void;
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

  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setPassword(''); setError(null); return; }
    const previous = document.activeElement;
    const id = requestAnimationFrame(() => dialog.current?.querySelector<HTMLInputElement>('#auth-username')?.focus());
    return () => { cancelAnimationFrame(id); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [open]);
  if (!open) return null;

  const handleDialogKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !submitting) { event.preventDefault(); onClose(); }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]') ?? []);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length-1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsAdminSetup) {
        const res = await apiRequest<{ token: string; user: AuthUser; expiresAt: string }>('/api/auth/bootstrap-admin', {
          method: 'POST',
          body: { username, fullName, badgeNumber, password },
        });
        onAuthenticated(res.token, res.user, res.expiresAt);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser; expiresAt: string }>('/api/auth/login', {
          method: 'POST',
          body: { username, password },
        });
        onAuthenticated(res.token, res.user, res.expiresAt);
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
      ref={dialog}
      onKeyDown={handleDialogKey}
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
            disabled={submitting}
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
              autoComplete="username"
              maxLength={needsAdminSetup ? 32 : 128}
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
                  maxLength={80}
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
                  maxLength={32}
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
              Password {needsAdminSetup ? '(min 15 characters)' : ''}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={needsAdminSetup ? 15 : 1}
              maxLength={1024}
              autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter local workstation password"
              className="w-full border border-[#223047] bg-[#080d16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {error && (
            <div role="alert" className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
            disabled={submitting}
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
