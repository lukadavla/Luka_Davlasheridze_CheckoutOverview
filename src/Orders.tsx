import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, LockKeyhole, Package, RefreshCw, X } from 'lucide-react';
import { canTransition, fulfillment, paymentWindowMinutes, statuses } from '../shared/lifecycle.js';
import type { Order, OrderPage, OrderStatus } from '../shared/types.js';
import { AccountForm } from './AccountForm.js';
import { api, ApiError, errorMessage } from './api.js';
import { money } from './cart.js';
import type { Shop } from './useShop.js';
import './orders.css';

const label: Record<OrderStatus, string> = {
  pending: 'Pending', paid: 'Paid', confirmed: 'Confirmed', shipped: 'Shipped',
  delivered: 'Delivered', cancelled: 'Cancelled', refunded: 'Refunded',
};

const staffAction: Partial<Record<OrderStatus, string>> = {
  confirmed: 'Confirm order', shipped: 'Mark as shipped', delivered: 'Mark as delivered', refunded: 'Mark as refunded',
};

const date = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
export const orderNumber = (id: number) => 'Order #' + String(id).padStart(5, '0');

function Timeline({ order }: { order: Order }) {
  const closed = order.status === 'cancelled' || order.status === 'refunded';
  const upcoming = closed ? [] : fulfillment.slice(fulfillment.findIndex(step => step === order.status) + 1);
  return (
    <ol className="timeline" aria-label="Order history">
      {order.history.map(event => (
        <li key={event.status} className={event.status}>
          <span>{event.status === 'cancelled' ? <X size={14} /> : <Check size={14} />}</span>
          {label[event.status]}
          <time dateTime={event.changedAt}>{date.format(new Date(event.changedAt))}</time>
        </li>
      ))}
      {upcoming.map(status => (
        <li key={status} className="upcoming"><span />{label[status]}<small>Not yet</small></li>
      ))}
    </ol>
  );
}

function statusNote(order: Order) {
  const paid = order.history.some(event => event.status === 'paid');
  if (order.status === 'pending') {
    const deadline = new Date(Date.parse(order.createdAt) + paymentWindowMinutes * 60_000);
    return `Your items are reserved until ${time.format(deadline)}. Unpaid orders are then cancelled.`;
  }
  if (order.status === 'cancelled') {
    return 'This order was cancelled. All items were returned to stock.' + (paid ? ' Your refund is on its way.' : '');
  }
  if (order.status === 'refunded') return 'This order was cancelled and refunded.';
  return '';
}

interface DetailProps {
  shop: Shop;
  id: number;
  token?: string;
  staff: boolean;
  back: () => void;
}

function OrderDetail({ shop, id, token, staff, back }: DetailProps) {
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const { user, refreshAccount } = shop;
  const path = '/orders/' + id;

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError('');
    setConfirming(false);
    try {
      const data = await api<{ order: Order }>(path, { token, signal });
      if (!signal?.aborted) setOrder(data.order);
    } catch (e) {
      if (signal?.aborted) return;
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 401 && !staff) void refreshAccount();
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [path, token, staff, refreshAccount]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, user]);

  async function update(request: () => Promise<{ order: Order }>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await request();
      setOrder(data.order);
      if (data.order.status === 'cancelled') void shop.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  const change = (status: OrderStatus) =>
    void update(() => api(path + '/status', { method: 'PATCH', body: { status }, token }));
  const pay = () => void update(() => api(path + '/payment', { method: 'POST' }));

  const past = order?.history.map(event => event.status) ?? [];
  const next = staff ? statuses.find(status => staffAction[status] && canTransition(past, status)) : undefined;
  const canCancel = canTransition(past, 'cancelled');
  const unpaid = !staff && order?.status === 'pending';

  return (
    <>
      <div className="drawer-body order-detail">
        <div className="spread">
          <button className="minor" disabled={busy} onClick={back}><ArrowLeft size={17} /> All orders</button>
          <button className="minor" disabled={busy} onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
        </div>
        <div className="spread order-heading">
          <h2>{orderNumber(id)}</h2>
          {order && <span role="status" aria-label="Current status" className={'badge ' + order.status}>{label[order.status]}</span>}
        </div>
        {error && <p role="alert" className="notice">{error}</p>}
        {!order && busy && <p role="status">Loading order…</p>}
        {order && <>
          {statusNote(order) && <p className="muted status-note">{statusNote(order)}</p>}
          {unpaid && !user &&
            <section className="account-step" aria-labelledby="pay-step">
              <h3 id="pay-step">Create your account to pay</h3>
              <AccountForm shop={shop} />
            </section>}
          <Timeline order={order} />
          <h3>Items</h3>
          <div className="order-lines">
            {order.items.map(item =>
              <div className="spread" key={item.productId}>
                <span>{item.name} × {item.quantity}</span>
                <span>{money(item.unitPriceCents * item.quantity)}</span>
              </div>
            )}
            <div className="spread total"><span>Order total</span><span>{money(order.totalCents)}</span></div>
          </div>
        </>}
      </div>
      {order && (next || canCancel) && !error &&
        <div className="drawer-foot order-actions">
          {confirming ? <>
            <p>Cancel this order and return all items to stock? This can’t be undone.</p>
            <button className="primary danger" disabled={busy} onClick={() => change('cancelled')}>Confirm cancellation</button>
            <button className="text-action" disabled={busy} onClick={() => setConfirming(false)}>Keep order</button>
          </> : <>
            {unpaid && user && <>
              <button className="primary" disabled={busy} onClick={pay}>Pay {money(order.totalCents)} <ArrowRight size={18} /></button>
              <p className="small muted">Demo payment · No card is charged</p>
            </>}
            {next && <button className="primary" disabled={busy} onClick={() => change(next)}>
              {staffAction[next]} <ArrowRight size={18} />
            </button>}
            {canCancel && <button className="text-action cancel" disabled={busy} onClick={() => setConfirming(true)}>Cancel order</button>}
          </>}
        </div>}
    </>
  );
}

type Row = Pick<Order, 'id' | 'createdAt' | 'totalCents'> & { status?: OrderStatus };

function OrderRows({ rows, open }: { rows: Row[]; open: (id: number) => void }) {
  if (!rows.length) return <div className="empty"><Package size={36} /><h3>No orders yet</h3></div>;
  return rows.map(row => (
    <button key={row.id} className="order-row" onClick={() => open(row.id)}>
      <span>
        <strong>{orderNumber(row.id)}</strong>
        <time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time>
      </span>
      {row.status && <span className={'badge ' + row.status}>{label[row.status]}</span>}
      <span>{money(row.totalCents)}</span>
      <ChevronRight size={18} />
    </button>
  ));
}

/** Every order for staff, or the signed-in shopper's own. */
function OrderList({ path, token, heading, open }: {
  path: string; token?: string; heading: string; open: (id: number) => void;
}) {
  const [orders, setOrders] = useState<Order[]>();
  const [cursor, setCursor] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (before?: number, signal?: AbortSignal) => {
    setBusy(true);
    setError('');
    try {
      const page = await api<OrderPage>(path + (before ? '?before=' + before : ''), { token, signal });
      if (signal?.aborted) return;
      setOrders(current => before && current ? [...current, ...page.orders] : page.orders);
      setCursor(page.nextCursor);
    } catch (e) {
      if (!signal?.aborted) setError(errorMessage(e));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [path, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <>
      <div className="spread">
        <span>{heading}</span>
        <button className="minor" disabled={busy} onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      {!orders && busy && <p role="status">Loading orders…</p>}
      {orders && <OrderRows rows={orders} open={open} />}
      {cursor && <button className="text-action" disabled={busy} onClick={() => void load(cursor)}>Load more</button>}
    </>
  );
}

export function StaffOrders({ shop }: { shop: Shop }) {
  const [token, setToken] = useState('');
  const [selected, setSelected] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn(candidate: string) {
    setBusy(true);
    setError('');
    try {
      await api<OrderPage>('/orders?limit=1', { token: candidate });
      setToken(candidate);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <form className="drawer-body staff-login account-form" onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const value = new FormData(e.currentTarget).get('token');
        if (typeof value === 'string') void signIn(value.trim());
      }}>
        <LockKeyhole size={30} />
        <h3>Staff access</h3>
        <p className="muted">Use the staff token shown in the server terminal or set in your local environment.</p>
        <label>Staff token
          <input type="password" name="token" autoComplete="off" required maxLength={128} />
        </label>
        {error && <p className="notice" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'View orders'} <ArrowRight size={18} /></button>
      </form>
    );
  }
  if (selected) return <OrderDetail shop={shop} id={selected} token={token} staff back={() => setSelected(undefined)} />;
  return (
    <div className="drawer-body orders">
      <OrderList path="/orders" token={token} heading="All orders" open={setSelected} />
    </div>
  );
}

export function MyOrders({ shop }: { shop: Shop }) {
  const [selected, setSelected] = useState(shop.order?.id);
  const [error, setError] = useState('');
  const { user, receipts } = shop;

  // A guest needs the token kept in this browser. An account needs only its cookie.
  const token = receipts.find(receipt => receipt.id === selected)?.accessToken;
  if (selected && (user || token)) {
    return <OrderDetail shop={shop} id={selected} token={token} staff={false} back={() => setSelected(undefined)} />;
  }

  if (user) {
    return (
      <div className="drawer-body orders">
        <div className="spread account">
          <span>{user.name}<span className="muted">{user.email}</span></span>
          <button className="minor" onClick={() => {
            shop.signOut().catch((e: unknown) => setError(errorMessage(e)));
          }}>Sign out</button>
        </div>
        {error && <p role="alert" className="notice">{error}</p>}
        <OrderList path="/account/orders" heading="Your orders" open={setSelected} />
      </div>
    );
  }
  return (
    <div className="drawer-body orders">
      {receipts.length > 0 && <>
        <p className="muted">Orders placed in this browser</p>
        <OrderRows rows={receipts} open={setSelected} />
      </>}
      <section className="account-step" aria-labelledby="sign-in">
        <h3 id="sign-in">Your account</h3>
        <p className="muted">Sign in to see all of your orders on any device.</p>
        <AccountForm shop={shop} initial="signIn" />
      </section>
    </div>
  );
}
