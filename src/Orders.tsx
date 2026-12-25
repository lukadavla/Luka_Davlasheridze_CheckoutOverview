import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, LockKeyhole, Package, RefreshCw, X } from 'lucide-react';
import { canTransition, statuses } from '../shared/lifecycle.js';
import type { Order, OrderStatus } from '../shared/types.js';
import { money } from './cart.js';
import type { Shop } from './useShop.js';
import './orders.css';

const label: Record<OrderStatus, string> = {
  pending: 'Pending', confirmed: 'Confirmed', shipped: 'Shipped',
  delivered: 'Delivered', cancelled: 'Cancelled',
};

const action: Partial<Record<OrderStatus, string>> = {
  confirmed: 'Confirm order', shipped: 'Mark as shipped', delivered: 'Mark as delivered',
};

const date = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});
const orderNumber = (id: number) => 'Order #' + String(id).padStart(5, '0');

async function requestOrders<T>(path: string, token: string, status?: OrderStatus, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(10000);
  const res = await fetch('/api/orders' + path, {
    method: status ? 'PATCH' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(status && { 'Content-Type': 'application/json' }) },
    body: status && JSON.stringify({ status }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
  });
  if (res.status === 401) throw new Error('Check your staff token and try again.');
  if (res.status === 404) throw new Error('This order is no longer accessible.');
  if (res.status === 409) throw new Error('The order changed. Refresh its status before trying again.');
  if (!res.ok) throw new Error('Couldn’t load the order. Please try again.');
  return res.json();
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.name === 'Error'
    ? error.message : 'Connection interrupted. Refresh to see the latest status.';
}

function Timeline({ order }: { order: Order }) {
  return (
    <ol className="timeline" aria-label="Order history">
      {order.history.map(event => (
        <li key={event.status} className={event.status}>
          <span>{event.status === 'cancelled' ? <X size={14} /> : <Check size={14} />}</span>
          {label[event.status]}
          <time dateTime={event.changedAt}>{date.format(new Date(event.changedAt))}</time>
        </li>
      ))}
    </ol>
  );
}

interface DetailProps {
  id: number;
  token: string;
  staff: boolean;
  back: () => void;
  onChange: (order: Order) => void;
}

function OrderDetail({ id, token, staff, back, onChange }: DetailProps) {
  const [order, setOrder] = useState<Order>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    setConfirming(false);
    requestOrders<{ order: Order }>('/' + id, token, undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setOrder(data.order); })
      .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [id, token, revision]);

  async function change(status: OrderStatus) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await requestOrders<{ order: Order }>('/' + id + '/status', token, status);
      setOrder(data.order);
      onChange(data.order);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  const next = order && staff && statuses.find(s => action[s] && canTransition(order.status, s));
  const canCancel = order && canTransition(order.status, 'cancelled');

  return (
    <>
      <div className="drawer-body order-detail">
        <div className="spread">
          <button className="minor" disabled={busy} onClick={back}><ArrowLeft size={17} /> All orders</button>
          <button className="minor" disabled={busy} onClick={() => setRevision(n => n + 1)}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
        <div className="spread order-heading">
          <h2>{orderNumber(id)}</h2>
          {order && <span role="status" aria-label="Current status" className={'badge ' + order.status}>{label[order.status]}</span>}
        </div>
        {error && <p role="alert" className="notice">{error}</p>}
        {!order && busy && <p role="status">Loading order…</p>}
        {order && <>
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
          {order.status === 'cancelled' && <p className="muted">This order was cancelled. All items were returned to stock.</p>}
        </>}
      </div>
      {(next || canCancel) && !error &&
        <div className="drawer-foot order-actions">
          {confirming ? <>
            <p>Cancel this order and return all items to stock? This can’t be undone.</p>
            <button className="primary danger" disabled={busy} onClick={() => change('cancelled')}>Confirm cancellation</button>
            <button className="text-action" disabled={busy} onClick={() => setConfirming(false)}>Keep order</button>
          </> : <>
            {next && <button className="primary" disabled={busy} onClick={() => change(next)}>
              {action[next]} <ArrowRight size={18} />
            </button>}
            {canCancel && <button className="text-action cancel" disabled={busy} onClick={() => setConfirming(true)}>Cancel order</button>}
          </>}
        </div>}
    </>
  );
}

export function Orders({ shop, staff }: { shop: Shop; staff: boolean }) {
  const [selected, setSelected] = useState<number | undefined>(shop.order?.id);
  const [staffOrders, setStaffOrders] = useState<Order[]>([]);
  const [staffToken, setStaffToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(token: string) {
    setBusy(true);
    setError('');
    try {
      const data = await requestOrders<{ orders: Order[] }>('', token);
      setStaffToken(token);
      setStaffOrders(data.orders);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = new FormData(e.currentTarget).get('token');
    if (typeof token === 'string') void load(token.trim());
  }

  if (staff && !staffToken) {
    return (
      <form className="drawer-body staff-login" onSubmit={signIn}>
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

  const token = staff ? staffToken : shop.receipts.find(r => r.id === selected)?.accessToken;
  if (selected && token) {
    return <OrderDetail id={selected} token={token} staff={staff}
      back={() => {
        setSelected(undefined);
        if (staff) void load(staffToken);
      }}
      onChange={order => {
        if (order.status === 'cancelled') void shop.refresh();
      }} />;
  }

  const rows = staff ? staffOrders : shop.receipts;
  return (
    <div className="drawer-body orders">
      {staff ?
        <div className="spread">
          <span>All orders</span>
          <button className="minor" disabled={busy} onClick={() => load(staffToken)}><RefreshCw size={15} /> Refresh</button>
        </div> :
        <p className="muted">Orders placed in this browser</p>}
      {error && <p role="alert" className="notice">{error}</p>}
      {!rows.length &&
        <div className="empty"><Package size={36} /><h3>No orders yet</h3></div>}
      {rows.map(row => (
        <button key={row.id} className="order-row" onClick={() => setSelected(row.id)}>
          <span>
            <strong>{orderNumber(row.id)}</strong>
            <time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time>
          </span>
          {'status' in row && <span className={'badge ' + row.status}>{label[row.status]}</span>}
          <span>{money(row.totalCents)}</span>
          <ChevronRight size={18} />
        </button>
      ))}
    </div>
  );
}
