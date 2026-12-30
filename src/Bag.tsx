import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Check, ShoppingBag, Trash2 } from 'lucide-react';
import { money } from './cart.js';
import { Stepper } from './Catalog.js';
import type { Order } from '../shared/types.js';
import { AccountForm } from './AccountForm.js';
import { orderNumber } from './Orders.js';
import type { Shop } from './useShop.js';

// Each checkout step replaces the button that led to it. Move focus to the step.
function StepHeading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <h2 ref={heading} tabIndex={-1}>{children}</h2>;
}

function AccountStep({ shop }: { shop: Shop }) {
  const ordering = shop.accountStep === 'checkout';
  return (
    <div className="drawer-body checkout-account">
      <button className="minor" onClick={shop.leaveCheckout}><ArrowLeft size={17} /> Back to bag</button>
      <StepHeading>Create your account</StepHeading>
      <p className="muted">{ordering ? 'Register or sign in to place your order.' : 'Register or sign in to cancel this checkout.'}</p>
      {ordering && <div className="spread total"><span>Order total</span><span>{money(shop.subtotal)}</span></div>}
      <AccountForm shop={shop} next={ordering ? ' and place order' : ''}
        onDone={() => void (ordering ? shop.checkout() : shop.abandon())} />
    </div>
  );
}

function Receipt({ order, track }: { order: Order; track: () => void }) {
  return (
    <div className="drawer-body receipt">
      <div className="check"><Check size={32} /></div>
      <StepHeading>Order placed</StepHeading>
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
      <button className="primary" onClick={track}>Continue to payment <ArrowRight size={19} /></button>
    </div>
  );
}

export function Bag({ shop, close, track }: { shop: Shop; close: () => void; track: () => void }) {
  const { order, count, subtotal, entries, retry, error, placing } = shop;
  if (order) return <Receipt order={order} track={track} />;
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
  if (shop.accountStep) return <AccountStep shop={shop} />;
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
        <p className="small muted">Demo store · No card is charged and nothing is delivered</p>
      </div>
    </>
  );
}
