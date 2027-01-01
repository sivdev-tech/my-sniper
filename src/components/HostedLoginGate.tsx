import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { setAuthToken } from '../lib/authSession';

interface HostedLoginGateProps {
  onAuthenticated: () => void;
}

export function HostedLoginGate({ onAuthenticated }: HostedLoginGateProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string; token?: string };
      if (!response.ok) {
        setError(data.error ?? 'Login failed.');
        return;
      }
      if (typeof data.token === 'string' && data.token.trim().length > 0) {
        setAuthToken(data.token);
      }
      setPassword('');
      onAuthenticated();
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0D1321] p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-white border border-[#ECEDF0] shadow-xl p-6 space-y-5"
      >
        <div className="flex items-center gap-3">
          <BrandLogo size={36} />
          <div>
            <h1 className="text-base font-semibold text-[#1E2233]">NiftyDesk Access</h1>
            <p className="text-xs text-[#667085]">Sign in to use account and algo features.</p>
          </div>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[#344054]">Application password</span>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#98A2B3] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter password"
              className="w-full rounded-lg border border-[#D0D5DD] pl-9 pr-3 py-2 text-sm text-[#1E2233] focus:outline-none focus:ring-2 focus:ring-[#00B896]/40 focus:border-[#00B896]"
            />
          </div>
        </label>
        {error && <p className="text-xs text-[#C94126]">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full rounded-lg bg-[#0D1321] hover:bg-[#1B2541] text-white text-sm font-semibold py-2.5 disabled:opacity-40 cursor-pointer"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
