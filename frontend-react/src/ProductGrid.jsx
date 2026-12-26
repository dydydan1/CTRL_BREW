import { useState } from 'react';
import { peso } from '/js/format.js';
import { toast } from '/js/ui.js';
import { setSearch } from '/js/search.js';
import { openProduct, quickAdd } from '/js/views/product-sheet.js';
import { useSearch } from './hooks.js';
import { Icon, Thumb } from './Icon.jsx';

function ProductCard({ product, canOrder }) {
  // Without ordering there is nothing to open: the card is read-only.
  const Card = canOrder ? 'button' : 'div';
  const [busy, setBusy] = useState(false);
  const run = (task) => async () => {
    setBusy(true);
    try { await task(product); } catch (error) { toast(error.message); } finally { setBusy(false); }
  };
  return (
    <article className="product" data-soldout={!product.isAvailable}>
      <Card className="product-open" {...(canOrder && { type: 'button', disabled: busy, onClick: run(openProduct), 'aria-label': `${product.name}, ${peso(product.basePriceCentavos)}${product.isAvailable ? '' : ', sold out'}` })}>
        <Thumb url={product.imageUrl} className="product-media" />
        <span className="product-name">{product.name}</span>
        <span className="price money">{peso(product.basePriceCentavos)}</span>
      </Card>
      {!product.isAvailable
        ? <span className="tag">Sold out</span>
        : canOrder && <button className="product-add" type="button" disabled={busy} onClick={run(quickAdd)} aria-label={`Add ${product.name} to the order`}>+</button>}
    </article>
  );
}

export function ProductGrid({ menu, canOrder }) {
  const [category, setCategory] = useState(null);
  const search = useSearch().trim().toLowerCase();
  if (menu.error && !menu.products.length) return <div className="alert alert-error" role="alert">{menu.error}</div>;
  if (menu.loading) return <div className="grid" aria-busy="true" aria-label="Loading">{Array.from({ length: 8 }, (_, i) => <div className="skeleton" key={i} />)}</div>;

  // A search looks through the whole menu, whatever category is picked.
  const shown = menu.products.filter((p) => (search
    ? `${p.name} ${p.description ?? ''}`.toLowerCase().includes(search)
    : category === null || p.categoryId === category));
  const pick = (id) => { setSearch(''); setCategory(id); };
  return (
    <>
      <div className="chips" role="group" aria-label="Categories">
        {[{ id: null, name: 'All' }, ...menu.categories].map((c) => (
          <button className="chip" type="button" key={c.id ?? 'all'} aria-pressed={!search && c.id === category} onClick={() => pick(c.id)}>{c.name}</button>
        ))}
      </div>
      {shown.length
        ? <div className="grid">{shown.map((p) => <ProductCard product={p} canOrder={canOrder} key={p.id} />)}</div>
        : (
          <div className="empty">
            <div className="empty-icon"><Icon name="menu" /></div>
            <h2>{search ? 'No match' : 'Nothing here yet'}</h2>
            <p>{search ? 'Try another word, or pick a category.' : 'Check back soon.'}</p>
          </div>
        )}
    </>
  );
}
