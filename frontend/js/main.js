import { restoreSession, onSessionChange } from './api.js';
import { defineRoutes, configureRouter, start, render } from './router.js';
import { mount, loadShop, loadUnread, refreshNav } from './layout.js';
import { menuView } from './views/menu.js';
import { cartView } from './views/cart.js';
import { accountView } from './views/account.js';
import { ownerHomeView, menuAdminView } from './views/owner.js';
import { businessView } from './views/owner-shop.js';
import { reportsView } from './views/owner-admin.js';
import { rewardsView, codeView } from './views/rewards.js';
import { helpView } from './views/help.js';
import { notificationsView } from './views/notifications.js';
import { checkoutView } from './views/checkout.js';
import { queueView, availabilityView, scanView } from './views/staff.js';
import { ordersView, orderDetailView } from './views/orders.js';
import { loginView, registerView, verifyView, forgotView, resetView } from './views/auth.js';

defineRoutes([
  { path: '/menu', view: menuView, nav: 'menu' },
  { path: '/cart', view: cartView, nav: 'cart' },
  { path: '/checkout', view: checkoutView, nav: 'cart', access: ['customer'] },
  { path: '/orders', view: ordersView, nav: 'orders', access: ['customer'] },
  { path: '/orders/:id', view: orderDetailView, nav: 'orders', access: ['customer'] },
  { path: '/rewards', view: rewardsView, nav: 'rewards', access: ['customer'] },
  { path: '/rewards/code/:id', view: codeView, nav: 'rewards', access: ['customer'] },
  { path: '/notifications', view: notificationsView, nav: 'notifications', access: ['customer'] },
  { path: '/help', view: helpView, nav: 'account' },
  { path: '/account', view: accountView, nav: 'account' },
  { path: '/staff', view: queueView, nav: 'queue', access: ['staff', 'owner'] },
  { path: '/staff/availability', view: availabilityView, nav: 'availability', access: ['staff', 'owner'] },
  { path: '/staff/scan', view: scanView, nav: 'scan', access: ['staff', 'owner'] },
  { path: '/owner', view: ownerHomeView, nav: 'home', access: ['owner'] },
  { path: '/owner/menu', view: menuAdminView, nav: 'menu', access: ['owner'] },
  { path: '/owner/reports', view: reportsView, nav: 'home', access: ['owner'] },
  { path: '/owner/business', view: businessView, nav: 'business', access: ['owner'] },
  { path: '/login', view: loginView, layout: 'auth', access: 'guest' },
  { path: '/register', view: registerView, layout: 'auth', access: 'guest' },
  { path: '/verify', view: verifyView, layout: 'auth', access: 'guest' },
  { path: '/forgot', view: forgotView, layout: 'auth', access: 'guest' },
  { path: '/reset', view: resetView, layout: 'auth', access: 'guest' },
]);
configureRouter({ mount });

// Signing out (or an expired session) while on a page that needs a login sends the user back to the menu.
let signedIn = false;
onSessionChange((user) => {
  const was = signedIn;
  signedIn = Boolean(user);
  if (was && !user) location.hash = '#/menu';
  refreshNav();
  loadUnread();
});

await Promise.all([restoreSession(), loadShop()]);
await start();
