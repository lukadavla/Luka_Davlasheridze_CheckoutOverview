import { useCallback, useEffect, useState } from 'react';
import type { User } from '../shared/types.js';
import { api } from './api.js';

export interface Claim { id: number; accessToken: string }
export interface AccountFields { name?: string; email: string; password: string }

/** The session lives in an HttpOnly cookie, so the server is asked who is signed in. */
export function useAccount() {
  const [user, setUser] = useState<User | null>(null);

  const refresh = useCallback(async () => {
    try {
      setUser((await api<{ user: User | null }>('/session')).user);
    } catch { /* Keep the last known state. The API still checks every request. */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Register or sign in, and move this browser's guest orders to the account. */
  async function enter(path: '/account' | '/session', fields: AccountFields, claims: Claim[]) {
    const { user } = await api<{ user: User }>(path, { method: 'POST', body: { ...fields, claims } });
    setUser(user);
  }

  async function signOut() {
    await api('/session', { method: 'DELETE' });
    setUser(null);
  }

  return { user, refresh, enter, signOut };
}
