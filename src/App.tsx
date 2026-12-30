import { useState } from 'react';
import { ArrowDown, ArrowUp, Heart, Package, Search, ShoppingBag } from 'lucide-react';
import { useShop } from './useShop.js';
import { Drawer, type Panel } from './Drawer.js';
import { Catalog } from './Catalog.js';

function Logo() {
  return <a href="#top" className="logo" aria-label="Forma home"><img src="/mark.svg" alt="" />Forma</a>;
}

export default function App() {
  const shop = useShop();
  const countLabel = shop.count + (shop.count === 1 ? ' item' : ' items');
  const [panel, setPanel] = useState<Panel | null>(null);

  return (
    <div id="top">
      <header>
        <div className="wrap nav">
          <Logo />
          <nav aria-label="Main">
            <a className="active" href="#collection">Shop</a>
            <button onClick={() => setPanel('orders')}>My orders</button>
            <button onClick={() => setPanel('about')}>About</button>
          </nav>
          <div className="actions">
            <button className="icon" aria-label="Search" onClick={() => setPanel('search')}><Search /></button>
            <button className="icon mobile-orders" aria-label="My orders" onClick={() => setPanel('orders')}><Package /></button>
            <button className="icon favorites" aria-label="Saved items" onClick={() => setPanel('saved')}>
              <Heart />{shop.saved.length > 0 && <span className="dot" />}
            </button>
            <button className="bag-toggle" aria-label={'Open bag, ' + countLabel} onClick={() => setPanel('bag')}>
              <ShoppingBag size={19} /> <span>Bag ({shop.count})</span>
            </button>
            <span className="sr-only" role="status">{countLabel} in your bag</span>
          </div>
        </div>
      </header>
      <main className="wrap">
        <section className="hero" aria-label="Forma collection">
          <h1>Objects for<br /><em>everyday living.</em></h1>
          <a href="#collection" className="hero-link">Shop collection <ArrowDown size={17} /></a>
        </section>
        {shop.retry && !shop.placing && !panel &&
          <div className="notice">Checkout needs confirmation. <button onClick={() => setPanel('bag')}>Open bag</button></div>}
        {shop.order && !panel &&
          <div className="notice" role="status">Your order was placed and awaits payment. <button onClick={() => setPanel('bag')}>Continue</button></div>}
        <Catalog shop={shop} view={setPanel} />
      </main>
      <footer className="wrap">
        <Logo />
        <button onClick={() => setPanel('about')}>About Forma</button>
        <button onClick={() => setPanel('staff')}>Manage orders</button>
        <a href="#top">Back to top <ArrowUp size={16} /></a>
      </footer>
      {panel && <Drawer shop={shop} panel={panel} setPanel={setPanel} />}
    </div>
  );
}
