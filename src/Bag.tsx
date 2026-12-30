import { useEffect, useRef } from 'react';
import { ArrowRight, Check, ShoppingBag, Trash2 } from 'lucide-react';
import { money } from './cart.js';
import { Stepper } from './Catalog.js';
import type { Order } from '../shared/types.js';
import { AccountForm } from './AccountForm.js';
import { orderNumber } from './Orders.js';
import type { Shop } from './useShop.js';

function Receipt({ order, shop, track }: { order: Order; shop: Shop; track: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that placed the order is gone. Move focus to its result.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="drawer-body receipt">
      <div className="check"><Check size={32} /></div>
      <h2 ref={heading} tabIndex={-1}>Order placed</h2>
      <p className="muted">{orderNumber(order.id)} · Awaiting payment</p>
      <div className="receipt-lines">
        {order.items.map(item =>
          <div className="spread" key={item.productId}>
            <span>{item.name} × {item.quantity}</span>
            <span>{money(item.unitPriceCents * item.quantity)}</span>
          </div>
        )}
        <div className="spread total"><span>Total</span><span>{money(order.totalCents)}</span></div>
      </div>
      {shop.user ?
        <button className="primary" onClick={track}>Continue to payment <ArrowRight size={19} /></button> :
        <section className="account-step" aria-labelledby="account-step">
          <h3 id="account-step">Create your account</h3>
          <p className="muted">Register to pay for this order and track its delivery.</p>
          <AccountForm shop={shop} onDone={track} />
        </section>}
    </div>
  );
}

export function Bag({ shop, close, track }: { shop: Shop; close: () => void; track: () => void }) {
  const { order, count, subtotal, entries, retry, error, placing } = shop;
  if (order) return <Receipt order={order} shop={shop} track={track} />;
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
          <p className="notice">Prices couldn’t be verified. <button onClick={() => void shop.refresh()}>Refresh</button></p>}
        <div className="spread"><span>Subtotal ({count} {count === 1 ? 'item' : 'items'})</span><span>{money(subtotal)}</span></div>
        <div className="spread"><span>Shipping</span><span>Free</span></div>
        <div className="spread total"><span>Total</span><span>{money(subtotal)}</span></div>
        <button className="primary" onClick={() => void shop.checkout()}
          disabled={placing || (!retry && (!shop.valid || shop.loading || shop.catalogError))}>
          {placing ? 'Placing order…' : retry ? 'Retry checkout' : 'Place order'} <ArrowRight size={19} />
        </button>
        {retry && !placing &&
          <button className="text-action" onClick={() => void shop.abandon()}>Cancel checkout and edit bag</button>}
        <p className="small muted">Demo checkout · No payment or delivery</p>
      </div>
    </>
  );
}
