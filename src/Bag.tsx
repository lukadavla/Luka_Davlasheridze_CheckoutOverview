import { ArrowRight, Check, ShoppingBag, Trash2 } from 'lucide-react';
import { money } from './cart.js';
import { Stepper } from './Catalog.js';
import type { Shop } from './useShop.js';

export function Bag({ shop, close, track }: { shop: Shop; close: () => void; track: () => void }) {
  const { order, count, subtotal, entries, retry, error, placing } = shop;
  if (order) {
    return (
      <div className="drawer-body receipt" role="status">
        <div className="check"><Check size={32} /></div>
        <h2>Order placed</h2>
        <p className="muted">Order #{String(order.id).padStart(5, '0')} · {order.status === 'pending' ? 'Awaiting confirmation' : order.status}</p>
        <div className="receipt-lines">
          {order.items.map(item =>
            <div className="spread" key={item.productId}>
              <span>{item.name} × {item.quantity}</span>
              <span>{money(item.unitPriceCents * item.quantity)}</span>
            </div>
          )}
          <div className="spread total"><span>Total</span><span>{money(order.totalCents)}</span></div>
        </div>
        <button className="primary" onClick={track}>Track order <ArrowRight size={19} /></button>
        <button className="text-action" onClick={close}>Continue shopping</button>
      </div>
    );
  }
  if (!count) {
    return (
      <div className="empty">
        <ShoppingBag size={36} />
        <h3>Your bag is empty</h3>
        {error && <p role="alert" className="notice">{error}</p>}
        <button className="primary" onClick={close}>Continue shopping <ArrowRight size={18} /></button>
      </div>
    );
  }
  return (
    <>
      <div className="drawer-body bag-items">
        {entries.map(({ productId, product, available, price, quantity }) => {
          const name = product?.name ?? ('Product #' + productId);
          return (
            <div className="bag-line" key={productId}>
              {product ? <img src={product.image} alt="" /> : <div className="photo" />}
              <div className="line-detail">
                <div className="spread"><h3>{name}</h3><strong>{money(price * quantity)}</strong></div>
                <p className="muted">{money(price)} each</p>
                <div className="spread">
                  <Stepper id={productId} name={name} quantity={quantity} max={available} shop={shop} />
                  <button disabled={retry} className="icon remove" aria-label={'Remove ' + name}
                    onClick={() => shop.change(productId, 0)}><Trash2 size={17} /></button>
                </div>
                {!shop.loading && !shop.catalogError && !retry && quantity > available &&
                  <p className="warning">{available ? 'Only ' + available + ' available. Reduce the quantity.' : 'Unavailable. Remove to continue.'}</p>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="drawer-foot">
        {error && <p role="alert" className="notice">{error}</p>}
        {!error && retry && !placing && <p className="notice">Retry to confirm your previous checkout.</p>}
        {shop.catalogError && !retry &&
          <p className="notice">Prices couldn’t be verified. <button onClick={shop.refresh}>Refresh</button></p>}
        <div className="spread"><span>Subtotal ({count} {count === 1 ? 'item' : 'items'})</span><span>{money(subtotal)}</span></div>
        <div className="spread"><span>Shipping</span><span>Free</span></div>
        <div className="spread total"><span>Total</span><span>{money(subtotal)}</span></div>
        <button className="primary" onClick={shop.checkout}
          disabled={placing || (!retry && (!shop.valid || shop.loading || shop.catalogError))}>
          {placing ? 'Placing order…' : retry ? 'Retry checkout' : 'Place order'} <ArrowRight size={19} />
        </button>
        {retry && !placing &&
          <button className="text-action" onClick={shop.abandon}>Cancel checkout and edit bag</button>}
        <p className="small muted">Demo checkout · No payment or delivery</p>
      </div>
    </>
  );
}
