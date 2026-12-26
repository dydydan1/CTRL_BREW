// The cart lives in this browser only. Prices here are for display; the server prices the order at checkout.
const KEY = 'cb.cart';
const MAX_QTY = 20;
const listeners = new Set();

let items = (() => {
  try { const saved = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(saved) ? saved : []; } catch { return []; }
})();

function save() {
  localStorage.setItem(KEY, JSON.stringify(items));
  listeners.forEach((fn) => fn());
}

export const onCartChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const cartItems = () => items;
export const cartCount = () => items.reduce((n, i) => n + i.quantity, 0);
export const unitPrice = (i) => i.baseCentavos + i.selections.reduce((s, g) => s + g.choices.reduce((t, c) => t + c.priceDeltaCentavos, 0), 0);
export const lineTotal = (i) => unitPrice(i) * i.quantity;
export const cartSubtotal = () => items.reduce((s, i) => s + lineTotal(i), 0);

const signature = (i) => JSON.stringify([i.productId, i.note ?? '', i.selections.map((g) => [g.optionGroupId, g.choices.map((c) => c.id).sort()])]);

export function addToCart(item) {
  const same = items.find((i) => signature(i) === signature(item));
  if (same) same.quantity = Math.min(MAX_QTY, same.quantity + item.quantity);
  else items.push({ ...item, key: newId() });
  save();
}

export function setQuantity(key, quantity) {
  const item = items.find((i) => i.key === key);
  if (!item) return;
  if (quantity < 1) items = items.filter((i) => i.key !== key);
  else item.quantity = Math.min(MAX_QTY, quantity);
  save();
}

export function clearCart() {
  items = [];
  save();
}

// crypto.randomUUID needs https or localhost; a phone testing over Wi-Fi has neither.
export const newId = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,
  (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

// The scanned table or counter lasts as long as the browser tab; the guest's last order is kept for tracking.
export const getTable = () => { try { return JSON.parse(sessionStorage.getItem('cb.table')); } catch { return null; } };
export const setTable = (table) => (table ? sessionStorage.setItem('cb.table', JSON.stringify(table)) : sessionStorage.removeItem('cb.table'));
export const lastGuestOrder = () => localStorage.getItem('cb.guestOrder');
export const setLastGuestOrder = (token) => localStorage.setItem('cb.guestOrder', token);
export const forgetLastGuestOrder = (token) => { if (lastGuestOrder() === token) localStorage.removeItem('cb.guestOrder'); };
