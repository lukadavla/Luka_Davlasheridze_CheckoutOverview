import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Heart, Search, ShoppingBag, X } from 'lucide-react';
import type { Product } from '../shared/types.js';
import type { Shop } from './useShop.js';
import { money, quantityOf } from './cart.js';
import { SaveButton } from './Catalog.js';
import { Bag } from './Bag.js';
import { MyOrders, StaffOrders } from './Orders.js';

export type Panel = 'saved' | 'bag' | 'search' | 'about' | 'orders' | 'staff' | Product;
const headings = { saved: 'Saved items', bag: 'Shopping bag', search: 'Search', about: 'About Forma',
  orders: 'My orders', staff: 'Manage orders' };

function Details({ product, shop, bag }: { product: Product; shop: Shop; bag: () => void }) {
  const { id, name, priceCents, stock } = product;
  const quantity = quantityOf(shop.items, id);
  const limit = quantity >= Math.min(99, stock);
  return (
    <>
      <div className="drawer-body detail">
        <img src={product.image} alt={name} />
        <div className="spread"><h2>{name}</h2><strong>{money(priceCents)}</strong></div>
        <p>{product.description}</p>
        <dl>
          <div className="spread"><dt>Material</dt><dd>{product.material}</dd></div>
          <div className="spread"><dt>Dimensions</dt><dd>{product.dimensions}</dd></div>
          <div className="spread"><dt>Availability</dt><dd>{stock ? stock + ' in stock' : 'Sold out'}</dd></div>
        </dl>
      </div>
      <div className="drawer-foot detail-actions">
        <button className="primary" disabled={!stock && !shop.retry}
          onClick={() => {
            if (!limit && !shop.retry) shop.change(id, quantity + 1);
            bag();
          }}>
          <ShoppingBag size={19} />
          {shop.retry ? 'View bag' : !stock ? 'Sold out' : limit ? 'View bag' : quantity ? 'Add another to bag' : 'Add to bag'}
        </button>
        <SaveButton product={product} shop={shop} />
      </div>
    </>
  );
}

function About() {
  return (
    <div className="drawer-body about">
      <img src="/interior.webp" alt="An orange lamp beside an olive lounge chair" />
      <h2>Our collection</h2>
      <p>Forma brings together furniture, lighting and small objects for the home. A curved chair, a bright glaze or a pool of warm light can change how a familiar room feels.</p>
      <h3>How shopping works</h3>
      <p>Use the heart to save a favorite, or the plus button to add a piece to your bag. Both lists stay in this browser.</p>
      <h3>About checkout</h3>
      <p>This is a demo store. Placing an order reserves its stock for 30 minutes. Create an account to pay and track it. Payment is simulated and nothing is delivered. Prices are in US dollars.</p>
    </div>
  );
}

export function Drawer({ shop, panel, setPanel }: {
  shop: Shop; panel: Panel; setPanel: (panel: Panel | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [back, setBack] = useState<'saved' | 'search' | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (panel === 'search') search.current?.focus();
    else dialog.current?.querySelector<HTMLButtonElement>('.close')?.focus();
  }, [panel]);

  const title = typeof panel === 'string' ? headings[panel] : panel.category;
  const close = () => {
    shop.clearReceipt();
    setPanel(null);
  };
  const matches = shop.products.filter(p => panel === 'saved' ? shop.saved.includes(p.id) :
    [p.name, p.category, p.material, p.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <dialog ref={dialog} className="drawer" aria-label={title}
      // The browser can close a dialog without a cancelable event. Follow its state,
      // but ignore the queued event when StrictMode closes and reopens the dialog.
      onClose={e => { if (!e.currentTarget.open) close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="drawer-shell">
        <div className="drawer-head">
          {back && typeof panel === 'object' &&
            <button className="icon" aria-label="Back" onClick={() => setPanel(back)}><ChevronLeft /></button>}
          <h2>{title}</h2>
          <button className="icon close" onClick={close} aria-label="Close"><X /></button>
        </div>
        {typeof panel === 'object' && <Details product={panel} shop={shop} bag={() => setPanel('bag')} />}
        {panel === 'bag' && <Bag shop={shop} close={close} track={() => setPanel('orders')} />}
        {panel === 'orders' && <MyOrders shop={shop} />}
        {panel === 'staff' && <StaffOrders shop={shop} />}
        {panel === 'about' && <About />}
        {(panel === 'search' || panel === 'saved') && <>
          {panel === 'search' &&
            <label className="search-bar">
              <Search size={20} />
              <input ref={search} value={query} onChange={e => setQuery(e.target.value)} type="search"
                aria-label="Search products" placeholder="Search the collection" />
            </label>}
          {!matches.length ?
            <div className="empty">
              {panel === 'saved' ? <Heart size={34} /> : <Search size={34} />}
              <h3>{panel === 'saved' ? 'No saved items yet' : 'No matches found'}</h3>
              <p className="muted">{panel === 'saved' ? 'Tap a heart to save an item here.' : 'Try another product or material.'}</p>
              <button className="primary" onClick={close}>Back to shop <ArrowRight size={18} /></button>
            </div> :
            <div className="drawer-body results">
              {matches.map(p =>
                <div key={p.id} className="result">
                  <button onClick={() => { setBack(panel); setPanel(p); }}>
                    <img src={p.image} alt="" />
                    <span>{p.name}<span className="muted">{money(p.priceCents)}</span></span>
                    {panel === 'search' && <ChevronRight size={19} />}
                  </button>
                  {panel === 'saved' && <SaveButton product={p} shop={shop} />}
                </div>
              )}
            </div>}
        </>}
      </div>
    </dialog>
  );
}
