import { getUser } from '/js/api.js';
import { cartCount, cartSubtotal, getTable, lastGuestOrder } from '/js/cart.js';
import { peso } from '/js/format.js';
import { useCart, useMenu } from './hooks.js';
import { ProductGrid } from './ProductGrid.jsx';
import { OrderPanel } from './OrderPanel.jsx';

// Wide screens show the menu and the order side by side; smaller ones show the page that was asked for.
export function OrderingScreen({ page, user, shop, visit }) {
  const items = useCart();
  const menu = useMenu(visit);
  const table = getTable();
  const last = !getUser() && lastGuestOrder();
  return (
    <div className="pos" data-page={page}>
      <section className="pos-menu" aria-label="Menu">
        <h1 className="sr-only">Menu</h1>
        {(table || last) && (
          <div className="banner" role="status">
            {table && <strong>Ordering for {table.label}. </strong>}
            {last && <a href={`#/track/${last}`}>Track your last order</a>}
          </div>
        )}
        {shop && !shop.isOpenNow && (
          <div className="banner" role="status"><strong>The shop is closed right now. </strong>You can browse the menu and order again when we open.</div>
        )}
        <ProductGrid menu={menu} />
        {items.length > 0 && (
          <a className="order-bar" href="#/cart">
            <span>View order · {cartCount()} {cartCount() === 1 ? 'item' : 'items'}</span>
            <strong className="money">{peso(cartSubtotal())}</strong>
          </a>
        )}
      </section>
      <OrderPanel items={items} menu={menu} user={user} table={table} visit={visit} />
    </div>
  );
}
