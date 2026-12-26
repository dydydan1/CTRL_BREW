import { createRoot } from 'react-dom/client';
import { getUser } from '/js/api.js';
import { getShop } from '/js/layout.js';
import { OrderingScreen } from './OrderingScreen.jsx';

// The router asks for a page element. Menu, cart and checkout share one, so the order in progress survives moving between them.
const host = document.createElement('div');
const root = createRoot(host);
let visit = 0;

const show = (page) => () => {
  root.render(<OrderingScreen page={page} user={getUser()} shop={getShop()} visit={++visit} />);
  return host;
};
export const menuView = show('menu');
export const orderView = show('order');
