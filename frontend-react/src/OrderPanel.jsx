import { useEffect, useRef, useState } from 'react';
import { get, post } from '/js/api.js';
import { cartSubtotal, clearCart, lineTotal, newId, setLastGuestOrder, setQuantity, setTable } from '/js/cart.js';
import { manilaInput, peso } from '/js/format.js';
import { go } from '/js/router.js';
import { toast } from '/js/ui.js';
import { orderBody, useQuote } from './hooks.js';
import { Icon, Thumb } from './Icon.jsx';

const TYPES = [['takeout', 'Takeout'], ['dine_in', 'Dine in']];
const TIMES = [['now', 'As soon as possible'], ['later', 'Schedule']];

const Segmented = ({ name, label, options, value, onChange }) => (
  <div className="segmented" role="radiogroup" aria-label={label}>
    {options.map(([key, text]) => (
      <label key={key}><input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} /><span>{text}</span></label>
    ))}
  </div>
);

const Field = ({ id, label, ...input }) => (
  <div className="field"><label htmlFor={id}>{label}</label><input className="input" id={id} {...input} /></div>
);

function OrderLine({ item, imageUrl }) {
  const options = item.selections.flatMap((g) => g.choices.map((c) => c.name)).join(', ');
  return (
    <li className="order-line">
      <Thumb url={imageUrl} className="thumb thumb-sm" />
      <div className="stack-xs">
        <strong className="item-name">{item.name}</strong>
        {options && <span className="muted small">{options}</span>}
        {item.note && <span className="small note">“{item.note}”</span>}
        <span className="money small">{peso(lineTotal(item))}</span>
      </div>
      <div className="order-line-end">
        <div className="stepper" role="group" aria-label={`Quantity of ${item.name}`}>
          <button type="button" aria-label="One less" onClick={() => setQuantity(item.key, item.quantity - 1)}>−</button>
          <output>{item.quantity}</output>
          <button type="button" aria-label="One more" onClick={() => setQuantity(item.key, item.quantity + 1)}>+</button>
        </div>
        <button className="link-btn" type="button" aria-label={`Remove ${item.name}`} onClick={() => setQuantity(item.key, 0)}>Remove</button>
      </div>
    </li>
  );
}

function SchedulePicker({ draft, set }) {
  const [range, setRange] = useState({});
  useEffect(() => {
    get('/business', { auth: false }).then((shop) => setRange({
      min: manilaInput(new Date(Date.now() + shop.minLeadMinutes * 60_000)),
      max: manilaInput(new Date(Date.now() + shop.maxDaysAhead * 86_400_000)),
    })).catch(() => {});
  }, []);
  return (
    <>
      <Field id="when" label="Pickup time" type="datetime-local" {...range} value={draft.scheduled} onChange={(e) => set({ scheduled: e.target.value })} />
      <p className="hint">Philippine time. The shop confirms scheduled orders.</p>
    </>
  );
}

function Offers({ offers, applied, draft, set, promoMessage, canUseCode }) {
  const [code, setCode] = useState('');
  if (!offers.length && !canUseCode) return null;
  const apply = (event) => { event.preventDefault(); set({ promoCode: code.trim() }); };
  return (
    <section className="panel-part">
      <h3>Discounts and offers</h3>
      {offers.length > 0 && (
        <ul className="offers">
          {offers.map((o) => <li key={o.id} className={`badge ${o.id === applied?.id ? 'badge-on' : 'badge-ok'}`}>{o.title}{o.id === applied?.id ? ' · applied' : o.requiresCode ? ' · needs code' : ''}</li>)}
        </ul>
      )}
      {canUseCode && (
        <form className="inline-form" onSubmit={apply}>
          <input className="input upper" aria-label="Promo code" placeholder="Promo code" maxLength={30} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn btn-light">Apply</button>
        </form>
      )}
      <p className="hint" role="status">{promoMessage || (draft.promoCode && applied ? 'Promo applied.' : '')}</p>
    </section>
  );
}

export function OrderPanel({ items, menu, user, table, visit }) {
  const guest = !user && Boolean(table);
  const [draft, setDraft] = useState({ orderType: null, timing: 'now', scheduled: '', promoCode: '', name: '', phone: '', email: '' });
  const [promoMessage, setPromoMessage] = useState('');
  const [error, setError] = useState('');
  const [placing, setPlacing] = useState(false);
  const set = (change) => { setDraft((d) => ({ ...d, ...change })); setError(''); if ('promoCode' in change) setPromoMessage(''); };

  // Guests order for now only and cannot use codes, whatever was picked before signing out.
  const order = {
    ...draft,
    orderType: draft.orderType ?? (table?.kind === 'table' ? 'dine_in' : 'takeout'),
    ...(user ? {} : { timing: 'now', promoCode: '' }),
  };
  const needsTime = order.timing === 'later' && !order.scheduled;
  const body = orderBody(items, order);
  const { quote, error: quoteError } = useQuote({
    items, body, paused: needsTime, userId: user?.id, visit,
    onPromoRefused: (message) => { set({ promoCode: '' }); setPromoMessage(message); },
  });

  // One id per version of the order: tapping twice, or retrying after a dropped connection, creates one order.
  const request = useRef({});
  const version = JSON.stringify(body);
  if (request.current.version !== version) request.current = { version, id: newId() };

  async function place(event) {
    event.preventDefault();
    if (!quote || placing) return;
    setPlacing(true);
    setError('');
    try {
      const sent = { ...body, clientRequestId: request.current.id, ...(table ? { servicePointToken: table.token } : {}) };
      const placed = guest
        ? await post('/orders/guest', { ...sent, guestName: order.name.trim(), guestPhone: order.phone.replace(/[\s-]/g, ''), guestEmail: order.email.trim() || undefined })
        : await post('/orders', sent);
      if (guest) setLastGuestOrder(placed.guestToken);
      setTable(null);
      clearCart();
      setDraft((d) => ({ ...d, orderType: null, timing: 'now', scheduled: '', promoCode: '' }));
      setPromoMessage('');
      toast(`Order ${placed.orderNumber} placed`);
      go(guest ? `#/track/${placed.guestToken}` : `#/orders/${placed.id}`);
    } catch (e) {
      setError(e.details?.[0]?.message ?? e.message);
    } finally {
      setPlacing(false);
    }
  }

  const title = [table?.label, TYPES.find(([key]) => key === order.orderType)[1]].filter(Boolean).join(' · ');
  if (!items.length) {
    return (
      <aside className="order-panel" aria-label="Current order">
        <header className="panel-head"><p className="eyebrow">Current order</p><h2>{title}</h2></header>
        <div className="panel-empty">
          <div className="empty-icon"><Icon name="cart" /></div>
          <strong>Your order is empty</strong>
          <p className="muted small">Pick something from the menu to get started.</p>
          <a className="btn btn-primary panel-browse" href="#/menu">Browse the menu</a>
        </div>
      </aside>
    );
  }

  const images = new Map(menu.products.map((p) => [p.id, p.imageUrl]));
  const problem = error || quoteError;
  return (
    <aside className="order-panel" aria-label="Current order">
      <header className="panel-head row">
        <div><p className="eyebrow">Current order</p><h2>{title}</h2></div>
        <button className="link-btn" type="button" onClick={clearCart}>Clear</button>
      </header>
      <div className="panel-scroll">
        <Segmented name="orderType" label="Order type" options={TYPES} value={order.orderType} onChange={(orderType) => set({ orderType })} />
        <ul className="order-lines">{items.map((i) => <OrderLine key={i.key} item={i} imageUrl={images.get(i.productId)} />)}</ul>
        {user && (
          <section className="panel-part">
            <h3>When</h3>
            <Segmented name="timing" label="When" options={TIMES} value={order.timing} onChange={(timing) => set({ timing })} />
            {order.timing === 'later' && <SchedulePicker draft={order} set={set} />}
          </section>
        )}
        <Offers offers={menu.offers} applied={quote?.promotion} draft={order} set={set} promoMessage={promoMessage} canUseCode={Boolean(user)} />
        {guest && (
          <section className="panel-part">
            <h3>Your details</h3>
            <Field id="guest-name" label="Your name" autoComplete="name" maxLength={60} value={order.name} onChange={(e) => set({ name: e.target.value })} />
            <Field id="guest-phone" label="Mobile number" type="tel" autoComplete="tel" placeholder="09171234567" value={order.phone} onChange={(e) => set({ phone: e.target.value })} />
            <p className="hint">Staff use these to call out your order.</p>
            <Field id="guest-email" label="Email for a receipt (optional)" type="email" autoComplete="email" maxLength={254} value={order.email} onChange={(e) => set({ email: e.target.value })} />
            <p className="hint">Sent once your payment is received.</p>
          </section>
        )}
        <section className="panel-part">
          <h3>Payment methods</h3>
          <ul className="pay-methods"><li>Cash</li><li>GCash</li><li>Maya</li></ul>
          <p className="hint">Pay once the shop confirms your order: cash at the counter, or GCash or Maya on your order page.</p>
        </section>
      </div>
      <form className="panel-foot totals" onSubmit={place}>
        <div aria-live="polite" className="totals">
          <div className="row"><span>Subtotal</span><span className="money">{peso(quote?.subtotalCentavos ?? cartSubtotal())}</span></div>
          {quote?.items.filter((i) => i.isFree).map((i) => <div className="row discount" key={i.productId}><span>{i.quantity} × {i.name}</span><span>Free</span></div>)}
          {quote?.discountCentavos > 0 && <div className="row discount"><span>{quote.promotion?.title ?? 'Discount'}</span><span className="money">−{peso(quote.discountCentavos)}</span></div>}
          <div className="row grand"><span>Total</span><span className="money">{quote ? peso(quote.totalCentavos) : '…'}</span></div>
          {quote?.requiresReview && <p className="hint">Scheduled orders are checked by the shop before they are confirmed.</p>}
          {needsTime && <p className="hint">Pick a time to see your total.</p>}
        </div>
        {problem && <div className="alert alert-error" role="alert">{problem}</div>}
        {(user || guest) && (
          <button className="btn btn-primary btn-block btn-lg" disabled={!quote || placing}>
            {placing ? 'Placing your order…' : quote ? `Place order · ${peso(quote.totalCentavos)}` : 'Place order'}
          </button>
        )}
        {guest && <a className="btn btn-block btn-light" href="#/register">Create an account to earn rewards</a>}
        {!user && <a className={`btn btn-block ${guest ? 'btn-ghost' : 'btn-primary btn-lg'}`} href="#/login?next=%23%2Fcheckout">{guest ? 'I already have an account' : 'Sign in to checkout'}</a>}
      </form>
    </aside>
  );
}
