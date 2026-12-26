import { h } from '../dom.js';
import { get } from '../api.js';
import { go } from '../router.js';
import { setTable } from '../cart.js';

// Where a table or counter QR code lands: remember the table, then show the menu.
export async function scanTableView({ params }) {
  const table = await get(`/service-points/${encodeURIComponent(params.token)}`, { auth: false });
  setTable({ ...table, token: params.token });
  go('#/menu');
  return h('p', { class: 'muted' }, 'Opening the menu…');
}
