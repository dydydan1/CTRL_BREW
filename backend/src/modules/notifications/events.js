import { notify } from './notifications.service.js';

// What the customer is told when something happens, in English and Filipino (the customer's own language setting picks one).
// Each function runs inside the transaction of the event itself and uses a fixed key, so a repeated event never sends twice.

const peso = (centavos) => (centavos / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (date) => new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(date);
const withReason = (note, en, fil) => ({ en: note ? `${en} Reason: ${note}` : en, fil: note ? `${fil} Dahilan: ${note}` : fil });

const ORDER_TEXT = {
  confirmed: (n) => ({ title: { en: 'Order confirmed', fil: 'Kumpirmado ang order' }, body: { en: `The shop confirmed order ${n}.`, fil: `Kinumpirma na ng shop ang order ${n}.` } }),
  preparing: (n) => ({ title: { en: 'We are preparing your order', fil: 'Inihahanda na ang order mo' }, body: { en: `Order ${n} is being prepared.`, fil: `Inihahanda na ang order ${n}.` } }),
  ready_for_pickup: (n) => ({ title: { en: 'Your order is ready', fil: 'Handa na ang order mo' }, body: { en: `Order ${n} is ready for pickup.`, fil: `Handa nang kunin ang order ${n}.` } }),
  completed: (n) => ({ title: { en: 'Order completed', fil: 'Tapos na ang order' }, body: { en: `Thank you! Order ${n} is complete.`, fil: `Salamat! Tapos na ang order ${n}.` } }),
  rejected: (n, note) => ({ title: { en: 'Order not accepted', fil: 'Hindi natanggap ang order' }, body: withReason(note, `Sorry, the shop could not accept order ${n}.`, `Paumanhin, hindi natanggap ng shop ang order ${n}.`) }),
  cancelled: (n, note) => ({ title: { en: 'Order cancelled', fil: 'Kinansela ang order' }, body: withReason(note, `The shop cancelled order ${n}.`, `Kinansela ng shop ang order ${n}.`) }),
};

async function send(conn, userId, { category, key, data, text }) {
  const user = await conn('users').where({ id: userId }).first('preferred_language');
  const lang = user?.preferred_language === 'fil' ? 'fil' : 'en';
  return notify(conn, { userId, category, title: text.title[lang], body: text.body[lang], data, dedupeKey: key });
}

const orderOf = (conn, orderId) => conn('orders').where({ id: orderId }).first('id', 'user_id', 'order_number');

export async function orderStatusChanged(conn, orderId, status, note = null) {
  const make = ORDER_TEXT[status];
  if (!make) return;
  const order = await orderOf(conn, orderId);
  await send(conn, order.user_id, {
    category: 'orders', key: `order:${orderId}:${status}`, data: { type: 'order', orderId, status }, text: make(order.order_number, note),
  });
}

export async function timeProposed(conn, orderId, proposalId, proposedFor) {
  const order = await orderOf(conn, orderId);
  const time = when(proposedFor);
  await send(conn, order.user_id, {
    category: 'orders', key: `order:${orderId}:proposal:${proposalId}`, data: { type: 'order', orderId, proposalId },
    text: {
      title: { en: 'New pickup time suggested', fil: 'May iminungkahing bagong oras' },
      body: { en: `The shop suggests ${time} for order ${order.order_number}. Please accept or decline.`, fil: `Iminumungkahi ng shop ang ${time} para sa order ${order.order_number}. Pakitanggap o tanggihan.` },
    },
  });
}

export async function paymentPaid(conn, orderId, paymentId) {
  const order = await orderOf(conn, orderId);
  await send(conn, order.user_id, {
    category: 'payments', key: `payment:${paymentId}:paid`, data: { type: 'payment', orderId, paymentId },
    text: {
      title: { en: 'Payment received', fil: 'Natanggap na ang bayad' },
      body: { en: `We received your payment for order ${order.order_number}.`, fil: `Natanggap na namin ang bayad para sa order ${order.order_number}.` },
    },
  });
}

export async function paymentNotCompleted(conn, orderId, paymentId) {
  const order = await orderOf(conn, orderId);
  await send(conn, order.user_id, {
    category: 'payments', key: `payment:${paymentId}:failed`, data: { type: 'payment', orderId, paymentId },
    text: {
      title: { en: 'Payment not completed', fil: 'Hindi natuloy ang bayad' },
      body: { en: `Your payment for order ${order.order_number} did not go through. You can try again.`, fil: `Hindi natuloy ang bayad para sa order ${order.order_number}. Maaari mong subukan muli.` },
    },
  });
}

export async function refundSucceeded(conn, refund) {
  const order = await orderOf(conn, refund.order_id);
  await send(conn, order.user_id, {
    category: 'payments', key: `refund:${refund.id}:succeeded`, data: { type: 'refund', orderId: order.id, refundId: refund.id },
    text: {
      title: { en: 'Refund completed', fil: 'Naibalik na ang bayad' },
      body: { en: `PHP ${peso(refund.amount_centavos)} was refunded for order ${order.order_number}.`, fil: `Naibalik ang PHP ${peso(refund.amount_centavos)} para sa order ${order.order_number}.` },
    },
  });
}

export async function refundFailed(conn, refund) {
  const order = await orderOf(conn, refund.order_id);
  await send(conn, order.user_id, {
    category: 'payments', key: `refund:${refund.id}:failed`, data: { type: 'refund', orderId: order.id, refundId: refund.id },
    text: {
      title: { en: 'Refund problem', fil: 'May problema sa refund' },
      body: { en: `Your refund for order ${order.order_number} could not be completed. Please ask the shop for help.`, fil: `Hindi nakumpleto ang refund para sa order ${order.order_number}. Magtanong sa shop para sa tulong.` },
    },
  });
}

export async function pointsEarned(conn, orderId, points) {
  const order = await orderOf(conn, orderId);
  await send(conn, order.user_id, {
    category: 'loyalty', key: `points:${orderId}`, data: { type: 'points', orderId, points },
    text: {
      title: { en: 'Points earned', fil: 'Nakakuha ka ng points' },
      body: { en: `You earned ${points} points from order ${order.order_number}.`, fil: `Nakakuha ka ng ${points} points mula sa order ${order.order_number}.` },
    },
  });
}

export async function pointsReversed(conn, orderId, points) {
  const order = await orderOf(conn, orderId);
  await send(conn, order.user_id, {
    category: 'loyalty', key: `points:${orderId}:reversed`, data: { type: 'points', orderId, points: -points },
    text: {
      title: { en: 'Points taken back', fil: 'Binawi ang points' },
      body: { en: `${points} points were taken back because order ${order.order_number} was refunded.`, fil: `Binawi ang ${points} points dahil na-refund ang order ${order.order_number}.` },
    },
  });
}

// `points` is signed: positive added, negative removed. The reason is what the owner wrote.
export async function pointsAdjusted(conn, userId, transactionId, points, reason) {
  const n = Math.abs(points);
  await send(conn, userId, {
    category: 'loyalty', key: `points-adjust:${transactionId}`, data: { type: 'points', points },
    text: {
      title: { en: 'Your points were updated', fil: 'Na-update ang points mo' },
      body: points > 0
        ? withReason(reason, `${n} points were added to your account.`, `Nadagdagan ng ${n} points ang account mo.`)
        : withReason(reason, `${n} points were removed from your account.`, `Nabawasan ng ${n} points ang account mo.`),
    },
  });
}

export async function rewardRedeemed(conn, userId, redemptionId, rewardName, points) {
  await send(conn, userId, {
    category: 'rewards', key: `redemption:${redemptionId}:redeemed`, data: { type: 'reward', redemptionId },
    text: {
      title: { en: 'Reward redeemed', fil: 'Nakuha mo na ang reward' },
      body: { en: `You redeemed ${rewardName} for ${points} points.`, fil: `Nakuha mo ang ${rewardName} gamit ang ${points} points.` },
    },
  });
}

// The offer's own title is the headline; the day makes the key unique, matching the one-per-day rule.
export async function geofenceOffer(conn, userId, localDay, promotion) {
  await notify(conn, {
    userId, category: 'geofence', title: promotion.title,
    body: (await conn('users').where({ id: userId }).first('preferred_language'))?.preferred_language === 'fil'
      ? 'Malapit ka sa Top G Fog and Brew. May espesyal na alok para sa iyo.'
      : 'You are near Top G Fog and Brew. A special offer is waiting for you.',
    data: { type: 'promotion', promotionId: promotion.id }, dedupeKey: `geofence:${localDay}`,
  });
}
