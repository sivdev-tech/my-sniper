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
    <div className="min-h-screen flex items-center justify-center bg-[#080E19] p-4 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            'radial-gradient(circle at 20% 20%, rgba(20,184,166,0.28), transparent 42%), radial-gradient(circle at 80% 75%, rgba(139,92,246,0.22), transparent 40%)',
        }}
      />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-sm rounded-2xl bg-[#111C2C] border border-[#243449] shadow-2xl p-6 space-y-5"
      >
        <div className="flex items-center gap-3">
          <BrandLogo size={40} />
          <div>
            <h1 className="text-base font-bold tracking-tight text-[#E2E8F0]" style={{ fontFamily: 'var(--font-display)' }}>
              QuantAxis
            </h1>
            <p className="text-xs text-[#94A3B8]">One Platform. Every Market.</p>
          </div>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[#CBD5E1]">Workspace password</span>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter password"
              className="w-full rounded-lg border border-[#334863] bg-[#0C1524] pl-9 pr-3 py-2 text-sm text-[#E2E8F0] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#14B8A6]/40 focus:border-[#14B8A6]"
            />
          </div>
        </label>
        {error && <p className="text-xs text-[#F43F5E]">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-[#080E19] text-sm font-semibold py-2.5 disabled:opacity-40 cursor-pointer transition-colors"
        >
          {busy ? 'Signing in…' : 'Sign in to QuantAxis'}
        </button>
        <p className="text-[10.5px] text-center text-[#64748B]">
          Multi-Asset Trading Intelligence · Paper-first safe mode
        </p>
      </form>
    </div>
  );
}
