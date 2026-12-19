const PESO = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

// Money is whole centavos everywhere; only this function turns it into text.
export const peso = (centavos) => PESO.format(centavos / 100);

export const roleHome = (role) => (role === 'owner' ? '#/owner' : role === 'staff' ? '#/staff' : '#/menu');

// The shop runs on Philippine time, whatever the phone's own time zone is.
const TZ = 'Asia/Manila';
const WHEN = new Intl.DateTimeFormat('en-PH', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const when = (iso) => WHEN.format(new Date(iso));

// For <input type="datetime-local">: a Date as Manila wall time "YYYY-MM-DDTHH:mm", and back to an ISO time.
export function manilaInput(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export const fromManilaInput = (value) => new Date(`${value}:00+08:00`).toISOString();

export const STATUS = {
  pending: 'Waiting for the shop',
  confirmed: 'Confirmed',
  preparing: 'Being prepared',
  ready_for_pickup: 'Ready for pickup',
  completed: 'Completed',
  rejected: 'Not accepted',
  cancelled: 'Cancelled',
};
export const PAYMENT = { unpaid: 'Not paid yet', paid: 'Paid', refunded: 'Refunded', partially_refunded: 'Partly refunded' };
export const paymentText = (s) => PAYMENT[s] ?? s.replace(/_/g, ' ');
