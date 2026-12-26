import { useEffect, useReducer, useRef, useState } from 'react';
import { get, post, ApiError } from '/js/api.js';
import { cartItems, onCartChange } from '/js/cart.js';
import { getSearch, onSearch } from '/js/search.js';
import { fromManilaInput } from '/js/format.js';

export function useCart() {
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => onCartChange(redraw), []);
  return cartItems();
}

export function useSearch() {
  const [term, setTerm] = useState(getSearch);
  useEffect(() => onSearch(setTerm), []);
  return term;
}

// Categories, products and running offers, fetched again on every visit so sold-out items and prices stay current.
export function useMenu(visit) {
  const [menu, setMenu] = useState({ loading: true, categories: [], products: [], offers: [] });
  useEffect(() => {
    let live = true;
    const open = { auth: false };
    Promise.all([get('/menu/categories', open), get('/menu/products', open), get('/promotions', open).catch(() => [])])
      .then(([{ categories }, { products }, offers]) => live && setMenu({ categories, products, offers }))
      .catch((error) => live && setMenu((old) => ({ ...old, loading: false, error: error.message })));
    return () => { live = false; };
  }, [visit]);
  return menu;
}

// The order in the shape the API takes. Names and prices are not sent: the server prices everything.
export const orderBody = (items, draft) => ({
  orderType: draft.orderType,
  items: items.map((i) => ({
    productId: i.productId,
    quantity: i.quantity,
    selections: i.selections.map((g) => ({ optionGroupId: g.optionGroupId, choiceIds: g.choices.map((c) => c.id) })),
    ...(i.note ? { note: i.note } : {}),
  })),
  ...(draft.timing === 'later' && draft.scheduled ? { scheduledFor: fromManilaInput(draft.scheduled) } : {}),
  ...(draft.promoCode ? { promoCode: draft.promoCode } : {}),
});

// Asks the server for the price after every change. `quote` is null until the answer for the current order is in.
export function useQuote({ items, body, paused, userId, visit, onPromoRefused }) {
  const key = items.length && !paused ? JSON.stringify([body, userId, visit]) : null;
  const [answer, setAnswer] = useState({ key: null });
  const refused = useRef(onPromoRefused);
  refused.current = onPromoRefused;
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    post('/orders/quote', body).then(
      (quote) => live && setAnswer({ key, quote }),
      (error) => {
        if (!live) return;
        // A refused promo code should not block the order: drop it, say why, and price again.
        if (error instanceof ApiError && error.status && body.promoCode) return refused.current(error.message);
        const line = error.details?.find((d) => d.itemIndex !== undefined);
        setAnswer({ key, error: line ? `${items[line.itemIndex]?.name ?? 'An item'}: ${error.message}` : error.message });
      },
    );
    return () => { live = false; };
  }, [key]);
  return answer.key === key ? answer : {};
}
