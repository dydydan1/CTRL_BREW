import { h, fill } from '../dom.js';
import { get, post } from '../api.js';
import { when } from '../format.js';
import { empty, toast, skeletons } from '../ui.js';
import { go } from '../router.js';
import { loadUnread } from '../layout.js';

// Where a notification leads, from the small `data` object the server attaches.
function target(n) {
  const d = n.data ?? {};
  if (d.orderId) return `#/orders/${d.orderId}`;
  if (d.type === 'reward' && d.redemptionId) return `#/rewards/code/${d.redemptionId}`;
  if (d.type === 'points') return '#/rewards';
  if (d.type === 'promotion') return '#/menu';
  return null;
}

const LABEL = { promotions: 'Promos', geofence: 'Nearby', orders: 'Orders', payments: 'Payments', loyalty: 'Points', rewards: 'Rewards' };

export function notificationsView() {
  const root = h('div', null, skeletons(2));
  const load = async () => {
    const { items, unreadCount } = await get('/notifications', { query: { limit: 50 } });
    const markAll = unreadCount > 0 && h('button', {
      class: 'btn btn-light', type: 'button',
      async onclick(event) { event.currentTarget.disabled = true; await post('/notifications/read-all'); await load(); loadUnread(); },
    }, 'Mark all as read');
    fill(root,
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, unreadCount ? `${unreadCount} new` : 'All caught up'), h('h1', null, 'Notifications')),
      markAll,
      items.length === 0
        ? empty('Nothing yet', 'Order updates, payments and points show up here.')
        : h('div', { class: 'list section' }, items.map((n) => h('button', {
          class: `card notice ${n.isRead ? '' : 'unread'}`.trim(), type: 'button',
          async onclick() {
            if (!n.isRead) { await post(`/notifications/${n.id}/read`).catch(() => {}); loadUnread(); }
            const to = target(n);
            if (to) go(to); else await load();
          },
        }, h('div', { class: 'row' }, h('strong', null, n.title), h('span', { class: 'muted small nowrap' }, when(n.createdAt))),
        h('p', null, n.body),
        h('span', { class: 'eyebrow' }, LABEL[n.category] ?? n.category)))));
  };
  load().catch((error) => fill(root, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  const timer = setInterval(() => { if (!root.isConnected) return clearInterval(timer); if (document.visibilityState === 'visible') load().catch(() => {}); }, 30_000);
  return root;
}

export { LABEL as CATEGORY_LABEL };
