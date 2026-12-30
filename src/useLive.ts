import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from './api.js';

const interval = 5000;

type Task<T> = (signal: AbortSignal, current?: T) => Promise<T>;

/**
 * Load data and keep it current while the page is visible. `load` must be stable,
 * because a new one starts over. `settled` data can no longer change.
 */
export function useLive<T>(load: Task<T>, { onSignedOut, settled }: {
  onSignedOut: () => void; settled?: (data: T) => boolean;
}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const request = useRef<AbortController | undefined>(undefined);
  const latest = useRef({ data, onSignedOut, settled });
  useEffect(() => { latest.current = { data, onSignedOut, settled }; });

  const start = useCallback(async (task: Task<T>) => {
    // Only the newest request may update the page.
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    try {
      const next = await task(signal, latest.current.data);
      if (signal.aborted) return;
      setData(next);
      setError('');
    } catch (e) {
      if (signal.aborted) return;
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 401) latest.current.onSignedOut();
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setBusy(false);
      }
    }
  }, []);

  /** Run something the user asked for. It replaces a background check. */
  const run = useCallback((task: Task<T>) => {
    setBusy(true);
    return start(task);
  }, [start]);

  useEffect(() => {
    void run(load);
    function check() {
      const { data, settled } = latest.current;
      if (document.hidden || request.current || (data && settled?.(data))) return;
      void start(load);
    }
    const timer = setInterval(check, interval);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      request.current?.abort();
      request.current = undefined;
    };
  }, [load, run, start]);

  return { data, error, busy, run, reload: () => void run(load) };
}
