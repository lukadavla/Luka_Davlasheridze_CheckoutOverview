import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { Product, Order } from '../shared/types.js';
import { api, ApiError } from './api.js';
import { quantityOf, restoreCart, setQuantity, summarize, type Cart } from './cart.js';
import { useAccount, type AccountFields } from './useAccount.js';

const cartKey = 'forma.cart.v1';
const savedKey = 'forma.saved.v1';
const receiptsKey = 'forma.receipts.v1';

// Storage is shared by every tab, so it is the source of truth for writes.
// Fall back to this tab's state only when the browser refuses to store data.
let canStore = true;

// Guest orders only: the receipt index and per-order access tokens. Signing in
// moves these orders to the account and clears them here.
const receipt = z.object({
  id: z.int32().positive(),
  createdAt: z.iso.datetime(),
  totalCents: z.int().nonnegative(),
  accessToken: z.uuid(),
});

function restoreReceipts(): z.infer<typeof receipt>[] {
  try {
    return receipt.array().parse(JSON.parse(read(receiptsKey) ?? '[]'));
  } catch { return []; }
}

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

interface PlacedOrder { order: Order; accessToken: string | null }

export function useShop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [cart, setCart] = useState(() => restoreCart(read(cartKey)));
  const [saved, setSaved] = useState(restoreSaved);
  const [receipts, setReceipts] = useState(restoreReceipts);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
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
      if (key === receiptsKey || key === null) {
        setReceipts(restoreReceipts());
        // Signing in elsewhere claims these receipts and shares its cookie.
        void refreshAccount();
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [refreshAccount]);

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

  const latestReceipts = () => canStore ? restoreReceipts() : receipts;

  function updateReceipts(next: typeof receipts) {
    save(receiptsKey, next);
    setReceipts(next);
  }

  // The server sends a token only for guest orders. Accounts already own theirs.
  function recordOrder({ order: placed, accessToken }: PlacedOrder) {
    if (accessToken) {
      const link = receipt.parse({ ...placed, accessToken });
      updateReceipts([link, ...latestReceipts().filter(item => item.id !== link.id)]);
    }
    updateCart({ items: [] });
    setOrder(placed);
  }

  // One tab at a time may settle the shared bag, and only the bag the shopper
  // sees. Another tab may have placed or changed it while this one waited.
  async function settle(run: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setPlacing(true);
    setError('');
    try {
      await navigator.locks.request('forma.checkout', async () => {
        const latest = latestCart();
        if (JSON.stringify(latest) === JSON.stringify(cart)) return run();
        setCart(latest);
        setError('Your bag changed in another tab. Check it and My orders before trying again.');
      });
    } finally {
      sending.current = false;
      setPlacing(false);
    }
  }

  async function checkout() {
    if (!cart.attempt && (!summary.valid || catalogError || loading)) return;
    await settle(async () => {
      // Persist the exact request before sending it. Even a page reload after a
      // lost response must reuse the key and original displayed prices.
      const attempt = cart.attempt ?? {
        key: crypto.randomUUID(),
        prices: summary.entries.map(entry => entry.price),
      };
      const items = cart.items.map((item, i) => ({ ...item, expectedPriceCents: attempt.prices[i] }));
      updateCart({ items: cart.items, attempt });
      try {
        recordOrder(await api<PlacedOrder>('/orders', {
          method: 'POST', body: { items }, checkoutKey: attempt.key, timeout: 15_000,
        }));
        void refresh();
      } catch (e) {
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
    await settle(async () => {
      try {
        const result = await api<PlacedOrder | { order: null }>('/checkout', {
          method: 'DELETE', checkoutKey: attempt.key, timeout: 15_000,
        });
        if (result.order) recordOrder(result);
        else updateCart({ items });
        void refresh();
      } catch {
        setError('We couldn’t reach the store to cancel this checkout. Please try again.');
      }
    });
  }

  async function enterAccount(path: '/account' | '/session', fields: AccountFields) {
    const claims = latestReceipts();
    await enter(path, fields, claims.map(({ id, accessToken }) => ({ id, accessToken })));
    // Every token sent is now either claimed or no longer valid.
    updateReceipts(latestReceipts().filter(item => !claims.some(claim => claim.id === item.id)));
  }

  return {
    user, refreshAccount, signOut,
    register: (fields: AccountFields) => enterAccount('/account', fields),
    signIn: (fields: AccountFields) => enterAccount('/session', fields),
    products, refresh, loading, catalogError, saved, toggleSaved,
    ...summary, items: cart.items, change, checkout, abandon, order, receipts, error, placing,
    retry: Boolean(cart.attempt), clearReceipt: () => setOrder(null),
  };
}

export type Shop = ReturnType<typeof useShop>;
