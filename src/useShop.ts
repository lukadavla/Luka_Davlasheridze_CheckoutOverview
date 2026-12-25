import { useCallback, useEffect, useRef, useState } from 'react';
import type { Product, Order } from '../shared/types.js';
import { quantityOf, restoreCart, setQuantity, summarize, type Cart } from './cart.js';

const cartKey = 'forma.cart.v1';
const savedKey = 'forma.saved.v1';

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* In-memory cart still works. */ }
}

function restoreSaved(): number[] {
  try {
    const items = JSON.parse(read(savedKey) ?? '[]');
    return Array.isArray(items) ? items.filter(Number.isSafeInteger) : [];
  } catch { return []; }
}

export function useShop() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [cart, setCart] = useState(() => restoreCart(read(cartKey)));
  const [saved, setSaved] = useState(restoreSaved);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
  const sending = useRef(false);
  const request = useRef<AbortController | undefined>(undefined);
  const summary = summarize(cart, products);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const res = await fetch('/api/products', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      if (!res.ok) throw new Error();
      const { products } = await res.json();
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

  function updateCart(next: Cart) {
    save(cartKey, next);
    setCart(next);
  }

  function change(id: number, quantity: number) {
    if (cart.attempt || sending.current) return;
    const product = products.find(product => product.id === id);
    const old = quantityOf(cart.items, id);
    if (quantity > old && quantity > Math.min(99, product?.stock ?? 0)) return;
    setError('');
    updateCart({ items: setQuantity(cart.items, id, quantity) });
  }

  function toggleSaved(id: number) {
    const next = saved.includes(id) ? saved.filter(i => i !== id) : [...saved, id];
    setSaved(next);
    save(savedKey, next);
  }

  async function checkout() {
    if (sending.current || (!cart.attempt && (!summary.valid || catalogError || loading))) return;
    sending.current = true;
    setPlacing(true);
    setError('');
    // Persist the exact request before sending it. Even a page reload after a
    // lost response must reuse the key and original displayed prices.
    const attempt = cart.attempt ?? {
      key: crypto.randomUUID(),
      prices: summary.entries.map(entry => entry.price),
    };
    const items = cart.items.map((item, i) => ({ ...item, expectedPriceCents: attempt.prices[i] }));
    updateCart({ items: cart.items, attempt });
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
        body: JSON.stringify({ items }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (res.ok && data.order) {
        updateCart({ items: [] });
        setOrder(data.order);
      } else if ([400, 404, 409].includes(res.status) && data.error) {
        updateCart({ items: cart.items });
        const product = products.find(p => p.id === data.error.productId);
        setError([product?.name, data.error.message].filter(Boolean).join(' — '));
      } else {
        throw new Error('Unknown checkout result');
      }
      void refresh();
    } catch {
      // The order may have committed. Leave the attempt intact for a safe retry.
      setError('We couldn’t confirm the result. Retry to check this same order.');
    } finally {
      sending.current = false;
      setPlacing(false);
    }
  }

  return {
    products, refresh, loading, catalogError, saved, toggleSaved,
    ...summary, items: cart.items, change, checkout, order, error, placing,
    retry: Boolean(cart.attempt), clearReceipt: () => setOrder(null),
  };
}

export type Shop = ReturnType<typeof useShop>;
