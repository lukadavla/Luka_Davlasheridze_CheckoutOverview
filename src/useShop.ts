import { useCallback, useEffect, useRef, useState } from 'react';
import type { Product, Order } from '../shared/types.js';
import { api, ApiError } from './api.js';
import { quantityOf, restoreCart, setQuantity, summarize, type Cart } from './cart.js';
import { useAccount, type AccountFields } from './useAccount.js';

const cartKey = 'forma.cart.v1';
const savedKey = 'forma.saved.v1';

// Storage is shared by every tab, so it is the source of truth for writes.
// Fall back to this tab's state only when the browser refuses to store data.
let canStore = true;

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { canStore = false; }
}

function restoreSaved(): number[] {
  try {
    const items = JSON.parse(read(savedKey) ?? '[]') as unknown;
    return Array.isArray(items) ? items.filter((id): id is number => Number.isSafeInteger(id)) : [];
  } catch { return []; }
}

// What the shopper asked for before they had to register or sign in.
type CheckoutStep = 'checkout' | 'abandon';

const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401;

export function useShop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [cart, setCart] = useState(() => restoreCart(read(cartKey)));
  const [saved, setSaved] = useState(restoreSaved);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [accountStep, setAccountStep] = useState<CheckoutStep | null>(null);
  const sending = useRef(false);
  const request = useRef<AbortController | undefined>(undefined);
  const summary = summarize(cart, products);
  const { user, refresh: refreshAccount, enter, signOut } = useAccount();

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const { products } = await api<{ products: Product[] }>('/products', { signal: controller.signal });
      if (!controller.signal.aborted) {
        setProducts(products);
        setCatalogError(false);
      }
    } catch {
      if (!controller.signal.aborted) setCatalogError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [refresh]);

  useEffect(() => {
    function sync({ key }: StorageEvent) {
      // An active checkout settles the cart itself.
      if ((key === cartKey || key === null) && !sending.current) setCart(restoreCart(read(cartKey)));
      if (key === savedKey || key === null) setSaved(restoreSaved());
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const latestCart = () => canStore ? restoreCart(read(cartKey)) : cart;

  function updateCart(next: Cart) {
    save(cartKey, next);
    setCart(next);
  }

  function change(id: number, quantity: number) {
    if (sending.current) return;
    const latest = latestCart();
    if (latest.attempt) return setCart(latest);
    const product = products.find(product => product.id === id);
    const old = quantityOf(latest.items, id);
    if (quantity > old && quantity > Math.min(99, product?.stock ?? 0)) return;
    setError('');
    updateCart({ items: setQuantity(latest.items, id, quantity) });
  }

  function toggleSaved(id: number) {
    const latest = canStore ? restoreSaved() : saved;
    const next = saved.includes(id) ? latest.filter(i => i !== id) : [...new Set([...latest, id])];
    setSaved(next);
    save(savedKey, next);
  }

  function recordOrder(placed: Order) {
    updateCart({ items: [] });
    setOrder(placed);
  }

  // One tab at a time may settle the shared bag, and only the bag the shopper
  // sees. Another tab may have placed or changed it while this one waited.
  // Only accounts can order, so the bag asks for one first and then resumes.
  async function settle(step: CheckoutStep, run: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setPlacing(true);
    setAccountStep(null);
    setError('');
    try {
      await navigator.locks.request('forma.checkout', async () => {
        const latest = latestCart();
        if (JSON.stringify(latest) !== JSON.stringify(cart)) {
          setCart(latest);
          setError('Your bag changed in another tab. Check it and My orders before trying again.');
          return;
        }
        if (!user && !await refreshAccount()) return setAccountStep(step);
        try {
          await run();
        } catch (e) {
          if (!isSignedOut(e)) throw e;
          await refreshAccount();
          setAccountStep(step);
        }
      });
    } finally {
      sending.current = false;
      setPlacing(false);
    }
  }

  async function checkout() {
    if (!cart.attempt && (!summary.valid || catalogError || loading)) return setAccountStep(null);
    await settle('checkout', async () => {
      // Persist the exact request before sending it. Even a page reload after a
      // lost response must reuse the key and original displayed prices.
      const attempt = cart.attempt ?? {
        key: crypto.randomUUID(),
        prices: summary.entries.map(entry => entry.price),
      };
      const items = cart.items.map((item, i) => ({ ...item, expectedPriceCents: attempt.prices[i] }));
      updateCart({ items: cart.items, attempt });
      try {
        const { order: placed } = await api<{ order: Order }>('/orders', {
          method: 'POST', body: { items }, checkoutKey: attempt.key, timeout: 15_000,
        });
        recordOrder(placed);
        void refresh();
      } catch (e) {
        if (isSignedOut(e)) {
          // This request created nothing, but an earlier attempt still might have.
          updateCart(cart);
          throw e;
        }
        if (e instanceof ApiError && [400, 404, 409].includes(e.status)) {
          // The server rejected the order, so the bag can be edited again.
          updateCart({ items: cart.items });
          const product = products.find(p => p.id === e.productId);
          setError([product?.name, e.message].filter(Boolean).join(' — '));
          void refresh();
          return;
        }
        // The order may have committed. Leave the attempt intact for a safe retry.
        updateCart({ items: cart.items, attempt });
        setError('We couldn’t confirm the result. Retry to check this same order.');
      }
    });
  }

  // Unlock the bag only after the server rules out an order for this attempt.
  // If the order did go through, show its receipt instead.
  async function abandon() {
    const { items, attempt } = cart;
    if (!attempt) return;
    await settle('abandon', async () => {
      try {
        const { order: placed } = await api<{ order: Order | null }>('/checkout', {
          method: 'DELETE', checkoutKey: attempt.key, timeout: 15_000,
        });
        if (placed) recordOrder(placed);
        else updateCart({ items });
        void refresh();
      } catch (e) {
        if (isSignedOut(e)) throw e;
        setError('We couldn’t reach the store to cancel this checkout. Please try again.');
      }
    });
  }

  return {
    user, refreshAccount, signOut,
    register: (fields: AccountFields) => enter('/account', fields),
    signIn: (fields: AccountFields) => enter('/session', fields),
    products, refresh, loading, catalogError, saved, toggleSaved,
    ...summary, items: cart.items, change, checkout, abandon, order, error, placing, accountStep,
    retry: Boolean(cart.attempt), leaveCheckout: () => { setOrder(null); setAccountStep(null); },
  };
}

export type Shop = ReturnType<typeof useShop>;
