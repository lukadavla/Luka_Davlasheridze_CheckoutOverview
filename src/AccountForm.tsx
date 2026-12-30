import { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { errorMessage } from './api.js';
import type { Shop } from './useShop.js';

export function AccountForm({ shop, initial = 'register', next = '', onDone }: {
  shop: Shop; initial?: 'register' | 'signIn'; onDone?: () => void;
  /** Completes the button label when submitting also does something else. */
  next?: string;
}) {
  const [mode, setMode] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const registering = mode === 'register';

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const field = (name: string) => { const value = data.get(name); return typeof value === 'string' ? value : ''; };
    const login = { email: field('email'), password: field('password') };
    setBusy(true);
    setError('');
    try {
      await (registering ? shop.register({ name: field('name'), ...login }) : shop.signIn(login));
      onDone?.();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form className="account-form" onSubmit={(e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (!busy) void submit(e.currentTarget);
    }}>
      {registering &&
        <label>Full name<input name="name" autoComplete="name" required maxLength={100} /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
      <label>Password
        <input name="password" type="password" required maxLength={128} minLength={registering ? 8 : 1}
          autoComplete={registering ? 'new-password' : 'current-password'} aria-describedby={registering ? 'password-hint' : undefined} />
      </label>
      {registering && <p id="password-hint" className="small muted">At least 8 characters</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? 'Please wait…' : (registering ? 'Create account' : 'Sign in') + next} <ArrowRight size={18} />
      </button>
      <button type="button" className="text-action" disabled={busy}
        onClick={() => { setError(''); setMode(registering ? 'signIn' : 'register'); }}>
        {registering ? 'I already have an account' : 'Create a new account'}
      </button>
    </form>
  );
}
