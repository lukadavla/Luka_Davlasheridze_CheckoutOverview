import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, ChevronDown, Heart, Minus, Plus } from 'lucide-react';
import type { Product } from '../shared/types.js';
import { money, quantityOf } from './cart.js';
import type { Shop } from './useShop.js';

type ItemProps = { product: Product; shop: Shop };

export function SaveButton({ product, shop }: ItemProps) {
  const saved = shop.saved.includes(product.id);
  return (
    <button type="button" aria-pressed={saved} className="icon save"
      aria-label={'Save ' + product.name} onClick={() => shop.toggleSaved(product.id)}>
      <Heart size={21} fill={saved ? 'currentColor' : 'none'} />
    </button>
  );
}

export function Stepper({ id, name, quantity, max, shop }: {
  id: number; name: string; quantity: number; max: number; shop: Shop;
}) {
  return (
    <div className="stepper">
      <button aria-label={'Decrease ' + name + ' quantity'} disabled={shop.retry}
        onClick={() => shop.change(id, quantity - 1)}><Minus size={16} /></button>
      <span>{quantity}</span>
      <button aria-label={'Increase ' + name + ' quantity'} disabled={quantity >= max || shop.retry}
        onClick={() => shop.change(id, quantity + 1)}><Plus size={16} /></button>
    </div>
  );
}

function Card({ product, shop, view }: ItemProps & { view: () => void }) {
  const { id, name, image, stock, priceCents, category } = product;
  const quantity = quantityOf(shop.items, id);
  const inBag = quantity > 0;
  const tools = useRef<HTMLDivElement>(null);
  const changed = useRef(false);
  // Adding swaps the button for a stepper, and removing swaps it back. Keep
  // keyboard focus on the control that replaced the one just used.
  useEffect(() => {
    if (changed.current && document.activeElement === document.body) {
      tools.current?.querySelector<HTMLButtonElement>('.quick-add, .stepper button')?.focus();
    }
    changed.current = false;
  }, [inBag]);
  return (
    <article className="product-card">
      <button className="product-link" onClick={view} aria-label={'View ' + name}>
        <div className="photo">
          <img src={image} alt={name} width="627" height="627" />
        </div>
        <div className="product-info">
          <h3>{name}</h3><span className="price">{money(priceCents)}</span>
        </div>
        <p className="category">{category}</p>
      </button>
      <div className="card-tools" ref={tools} onClick={() => { changed.current = true; }}>
        <SaveButton product={product} shop={shop} />
        {stock === 0 ? <span className="stock-label">Sold out</span> :
          inBag ?
            <Stepper id={id} name={name} quantity={quantity} max={Math.min(stock, 99)} shop={shop} /> :
            <button className="quick-add" aria-label={'Add ' + name + ' to bag'}
              disabled={shop.retry} onClick={() => shop.change(id, 1)}>
              <Plus size={23} />
            </button>
        }
      </div>
    </article>
  );
}

const sorts: Record<string, (a: Product, b: Product) => number> = {
  'Featured': (a, b) => a.id - b.id,
  'Price low to high': (a, b) => a.priceCents - b.priceCents,
  'Price high to low': (a, b) => b.priceCents - a.priceCents,
  'Name A–Z': (a, b) => a.name.localeCompare(b.name),
};

export function Catalog({ shop, view }: { shop: Shop; view: (p: Product) => void }) {
  const [filter, setFilter] = useState('All products');
  const [sort, setSort] = useState('Featured');
  const categories = ['All products', ...new Set(shop.products.map(p => p.category))];
  const products = shop.products.filter(p => filter === 'All products' || p.category === filter).sort(sorts[sort]);

  return (
    <section id="collection" aria-label="Product catalog">
      <div className="toolbar">
        <div className="filters" aria-label="Product categories" role="group">
          {categories.map(category =>
            <button key={category} className="pill" aria-pressed={category === filter}
              onClick={() => setFilter(category)}>{category}</button>
          )}
        </div>
        <label className="mobile-category">
          {filter}<ChevronDown size={16} />
          <select aria-label="Category" value={filter} onChange={e => setFilter(e.target.value)}>
            {categories.map(category => <option key={category}>{category}</option>)}
          </select>
        </label>
        <label className="sort">
          <ArrowUpDown size={17} />
          <span>{sort === 'Featured' ? 'Sort by' : sort}</span>
          <ChevronDown size={16} />
          <select aria-label="Sort products" value={sort} onChange={e => setSort(e.target.value)}>
            {Object.keys(sorts).map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>
      {shop.catalogError &&
        <div className="notice" role="alert">
          Couldn’t refresh the collection. <button onClick={() => void shop.refresh()}>Try again</button>
        </div>}
      {shop.loading && !shop.products.length ?
        <div className="grid" aria-label="Loading products" aria-busy="true">
          {[1, 2, 3, 4].map(i => <div className="photo skeleton" key={i} />)}
        </div> :
        <div className="grid">
          {products.map(p => <Card key={p.id} product={p} shop={shop} view={() => view(p)} />)}
        </div>}
      {!shop.loading && !shop.catalogError && products.length === 0 &&
        <p className="muted">No products in this collection right now.</p>}
    </section>
  );
}
