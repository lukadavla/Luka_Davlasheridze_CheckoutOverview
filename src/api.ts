export class ApiError extends Error {
  readonly status: number;
  readonly productId?: number;

  constructor(status: number, message: string, productId?: number) {
    super(message);
    this.status = status;
    this.productId = productId;
  }
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Guest order token or staff token. Accounts use a cookie instead. */
  token?: string;
  checkoutKey?: string;
  signal?: AbortSignal;
  timeout?: number;
}

interface Failure { error?: { message?: string; productId?: number } }

/** Resolve with the JSON response, or throw an ApiError the UI can show. */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const { method = 'GET', body, token, checkoutKey, signal, timeout = 10_000 } = options;
  const limit = AbortSignal.timeout(timeout);
  const res = await fetch('/api' + path, {
    method,
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(checkoutKey && { 'Idempotency-Key': checkoutKey }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
    cache: 'no-store',
  });
  if (res.status === 204) return undefined as T;
  if (res.ok) return await res.json() as T;
  const { error } = await res.json().catch(() => ({})) as Failure;
  throw new ApiError(res.status, error?.message ?? 'Something went wrong. Please try again.', error?.productId);
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'Connection interrupted. Please try again.';
}
