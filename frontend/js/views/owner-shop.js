import { h, fill } from '../dom.js';
import { get, post, put, api, ApiError } from '../api.js';
import { empty, toast, skeletons, openSheet, alertBox, field, submitWith } from '../ui.js';
import { refreshNav } from '../layout.js';
import { formSheet, select, check } from './owner.js';
import { customersTab, refundsTab, auditTab } from './owner-admin.js';
import { announcementsTab, faqsTab, reviewsTab } from './owner-content.js';
import { qrTab } from './owner-qr.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const err = (error) => h('p', { class: 'alert alert-error', role: 'alert' }, error.message);
const pad = (n) => String(n).padStart(2, '0');
const manilaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());

const TABS = [['hours', 'Hours'], ['special', 'Special days'], ['staff', 'Staff'], ['location', 'Location'], ['qr', 'QR codes'], ['news', 'Announcements'], ['faqs', 'FAQs'], ['reviews', 'Reviews'], ['customers', 'Customers'], ['refunds', 'Refunds'], ['audit', 'Audit log']];

export function businessView({ query }) {
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Owner'), h('h1', null, 'Business')));
  let tab = TABS.some(([key]) => key === query.tab) ? query.tab : 'hours';
  const tabs = h('div', { class: 'chips', role: 'group', 'aria-label': 'Business section' });
  const body = h('div', { class: 'section' });
  root.append(tabs, body);
  const draw = () => {
    fill(tabs, TABS.map(([key, text]) =>
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(tab === key), onclick() { tab = key; history.replaceState(null, '', `#/owner/business?tab=${key}`); refreshNav(); draw(); } }, text)));
    fill(body, skeletons(3));
    ({ hours: hoursTab, special: specialTab, staff: staffTab, location: locationTab, qr: qrTab, news: announcementsTab, faqs: faqsTab, reviews: reviewsTab, customers: customersTab, refunds: refundsTab, audit: auditTab })[tab](body, draw).catch((error) => fill(body, err(error)));
  };
  draw();
  return root;
}

// ---- Hours and general settings ----
async function hoursTab(body, redraw) {
  const s = await get('/settings');
  const days = s.hours.map((d) => ({ ...d, row: null }));
  const rows = days.map((d) => {
    const on = check(`d${d.weekday}-on`, DAYS[d.weekday], d.isOpen);
    const from = h('input', { type: 'time', class: 'input', 'aria-label': `${DAYS[d.weekday]} opens`, value: d.openTime ?? '09:00', id: `d${d.weekday}-from` });
    const to = h('input', { type: 'time', class: 'input', 'aria-label': `${DAYS[d.weekday]} closes`, value: d.closeTime ?? '21:00', id: `d${d.weekday}-to` });
    const sync = () => { from.disabled = to.disabled = !on.input.checked; };
    on.input.addEventListener('change', sync); sync();
    return { weekday: d.weekday, on: on.input, from, to, el: h('div', { class: 'hours-row' }, on.el, h('div', { class: 'hours-times' }, from, h('span', { class: 'muted' }, 'to'), to)) };
  });
  const name = field({ id: 'b-name', label: 'Business name', value: s.businessName, maxlength: 100 });
  const lead = field({ id: 'b-lead', label: 'Minimum minutes before a scheduled order', value: String(s.minLeadMinutes), inputmode: 'numeric' });
  const ahead = field({ id: 'b-ahead', label: 'Days ahead customers can schedule', value: String(s.maxDaysAhead), inputmode: 'numeric' });
  const alert = alertBox();
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'button' }, 'Save hours and settings');
  const fields = { businessName: name, minLeadMinutes: lead, maxDaysAhead: ahead };
  save.addEventListener('click', () => submitWith({ button: save, alertBox: alert, fields }, async () => {
    const bad = (f, message) => { throw new ApiError(400, { error: { code: 'VALIDATION_ERROR', message, details: [{ path: f, message }] } }); };
    const minutes = Number(lead.input.value), dayCount = Number(ahead.input.value);
    if (!Number.isInteger(minutes) || minutes < 0) bad('minLeadMinutes', 'Enter a whole number of minutes, 0 or more.');
    if (!Number.isInteger(dayCount) || dayCount < 0) bad('maxDaysAhead', 'Enter a whole number of days, 0 or more.');
    await api('PATCH', '/settings', { body: { businessName: name.input.value.trim(), minLeadMinutes: minutes, maxDaysAhead: dayCount } });
    await put('/settings/hours', { days: rows.map((r) => ({ weekday: r.weekday, isOpen: r.on.checked, openTime: r.on.checked ? r.from.value : null, closeTime: r.on.checked ? r.to.value : null })) });
    toast('Saved'); redraw();
  }));
  fill(body, h('form', { class: 'stack settings-form', novalidate: true, onsubmit: (e) => e.preventDefault() },
    h('section', { class: 'card stack' }, h('h2', null, 'Opening hours'), h('p', { class: 'muted small' }, 'Closing earlier than opening means it closes after midnight.'), rows.map((r) => r.el)),
    h('section', { class: 'card stack' }, h('h2', null, 'Ordering rules'), name.el, lead.el, ahead.el),
    alert, save));
}

// ---- Special days ----
async function specialTab(body, redraw) {
  const s = await get('/settings');
  const year = Number(manilaToday().slice(0, 4));
  const add = h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => specialSheet(null, redraw) }, 'Add a special day');
  const importBtn = h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick() {
    try {
      const res = await post('/settings/special-days/import-holidays', { year });
      toast(`${res.added?.length ?? 0} holidays added`); redraw();
    } catch (error) { toast(error.message); }
  } }, `Import ${year} Philippine holidays`);
  const list = s.specialDays.length
    ? h('div', { class: 'card rows' }, s.specialDays.map((d) => h('button', { class: 'list-row', type: 'button', onclick: () => specialSheet(d, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, `${d.date} · ${d.reason}`), h('span', { class: 'muted small' }, d.isOpen ? `Special hours ${d.openTime}–${d.closeTime}` : 'Closed all day')))))
    : empty('No special days', 'Holidays and one-off hours show here.');
  fill(body, add, importBtn, list);
}
function specialSheet(d, redraw) {
  const date = h('input', { type: 'date', id: 'sd-date', class: 'input', value: d?.date ?? manilaToday(), min: manilaToday(), required: true });
  const dateRow = { el: h('div', { class: 'field' }, h('label', { for: 'sd-date' }, 'Date'), date) };
  const reason = field({ id: 'sd-reason', label: 'Reason, for example "Christmas Day"', value: d?.reason ?? '', maxlength: 255 });
  const kind = select('sd-kind', 'What happens that day?', [['closed', 'Closed all day'], ['hours', 'Special hours']], d && !d.isOpen ? 'closed' : d ? 'hours' : 'closed');
  const from = h('input', { type: 'time', id: 'sd-from', class: 'input', value: d?.openTime ?? '10:00', 'aria-label': 'Opens' });
  const to = h('input', { type: 'time', id: 'sd-to', class: 'input', value: d?.closeTime ?? '18:00', 'aria-label': 'Closes' });
  const times = h('div', { class: 'hours-times' }, from, h('span', { class: 'muted' }, 'to'), to);
  const sync = () => { times.hidden = kind.input.value !== 'hours'; };
  kind.input.addEventListener('change', sync); sync();
  const remove = d && h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick() {
    try { await api('DELETE', `/settings/special-days/${d.date}`); toast('Removed'); sheet.close(); redraw(); } catch (error) { toast(error.message); }
  } }, 'Remove this special day');
  const sheet = formSheet({
    title: d ? 'Edit special day' : 'Add a special day', rows: [dateRow, reason, kind, { el: times }], fields: { reason },
    extra: remove,
    async save() {
      if (!date.value) throw new ApiError(400, { error: { code: 'VALIDATION_ERROR', message: 'Pick a date.', details: [{ path: 'date', message: 'Pick a date.' }] } });
      const isOpen = kind.input.value === 'hours';
      await put(`/settings/special-days/${date.value}`, { isOpen, openTime: isOpen ? from.value : null, closeTime: isOpen ? to.value : null, reason: reason.input.value.trim() });
      toast('Saved'); redraw();
    },
  });
}

// ---- Staff accounts ----
async function staffTab(body, redraw) {
  const { items } = await get('/owner/staff', { query: { limit: 100 } });
  const add = h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => staffSheet(redraw) }, 'Add a staff account');
  fill(body, add, items.length
    ? h('div', { class: 'card rows' }, items.map((s) => h('button', { class: 'list-row', type: 'button', onclick: () => staffDetail(s, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, s.fullName), h('span', { class: 'muted small' }, s.email)),
      h('span', { class: 'status', 'data-status': s.status === 'active' ? 'confirmed' : 'cancelled' }, s.status === 'active' ? 'Active' : 'Deactivated'))))
    : empty('No staff yet', 'Add the people who work the queue and scan rewards.'));
}
function staffSheet(redraw) {
  const name = field({ id: 's-name', label: 'Full name', maxlength: 120 });
  const mail = field({ id: 's-email', label: 'Email', type: 'email', autocomplete: 'off' });
  const pass = field({ id: 's-pass', label: 'Temporary password', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters. Give it to them; they can change it later.' });
  formSheet({
    title: 'Add a staff account', rows: [name, mail, pass], fields: { fullName: name, email: mail, password: pass },
    async save() {
      await post('/owner/staff', { fullName: name.input.value.trim(), email: mail.input.value.trim(), password: pass.input.value });
      toast('Staff account added'); redraw();
    },
  });
}
function staffDetail(s, redraw) {
  const active = s.status === 'active';
  const reason = field({ id: 'st-reason', label: 'Reason (optional)', required: false });
  const newPass = field({ id: 'st-pass', label: 'New password', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters.', required: false });
  const alert = alertBox();
  const toggle = h('button', { class: `btn ${active ? 'btn-light' : 'btn-primary'} btn-block`, type: 'button' }, active ? 'Deactivate this account' : 'Reactivate this account');
  const resetBtn = h('button', { class: 'btn btn-light btn-block', type: 'button' }, 'Set a new password');
  toggle.addEventListener('click', () => submitWith({ button: toggle, alertBox: alert, fields: { reason } }, async () => {
    const why = reason.input.value.trim();
    if (active) await post(`/owner/staff/${s.id}/deactivate`, { reason: why || 'Deactivated by the owner' });
    else await post(`/owner/staff/${s.id}/reactivate`, why ? { reason: why } : {});
    toast(active ? 'Deactivated' : 'Reactivated'); sheet.close(); redraw();
  }));
  resetBtn.addEventListener('click', () => submitWith({ button: resetBtn, alertBox: alert, fields: { newPassword: newPass } }, async () => {
    if (!newPass.input.value) throw new ApiError(400, { error: { code: 'VALIDATION_ERROR', message: 'Enter the new password.', details: [{ path: 'newPassword', message: 'Enter the new password.' }] } });
    await post(`/owner/staff/${s.id}/reset-password`, { newPassword: newPass.input.value });
    toast('Password changed. Their old sessions are signed out.'); newPass.input.value = '';
  }));
  const sheet = openSheet({
    title: s.fullName, subtitle: s.email,
    body: h('div', { class: 'stack' }, alert, reason.el, newPass.el, resetBtn, toggle),
  });
}

// ---- Shop location (for nearby promotions) ----
async function locationTab(body, redraw) {
  const { location } = await get('/settings');
  const lat = field({ id: 'loc-lat', label: 'Latitude', value: location ? String(location.latitude) : '', inputmode: 'decimal' });
  const lng = field({ id: 'loc-lng', label: 'Longitude', value: location ? String(location.longitude) : '', inputmode: 'decimal' });
  const radius = field({ id: 'loc-radius', label: 'Nearby distance (metres, 50 to 1000)', value: String(location?.radiusMeters ?? 200), inputmode: 'numeric' });
  const here = h('button', { class: 'btn btn-light btn-block', type: 'button' }, 'Use this device’s location');
  here.addEventListener('click', () => {
    if (!navigator.geolocation) return toast('This browser cannot share its location. Type the numbers instead.');
    here.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => { lat.input.value = pos.coords.latitude.toFixed(6); lng.input.value = pos.coords.longitude.toFixed(6); here.disabled = false; },
      () => { toast('Could not get the location. Allow it in the browser, or type the numbers.'); here.disabled = false; },
      { enableHighAccuracy: true, timeout: 10_000 });
  });
  const alert = alertBox();
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'button' }, 'Save location');
  save.addEventListener('click', () => submitWith({ button: save, alertBox: alert, fields: { latitude: lat, longitude: lng, radiusMeters: radius } }, async () => {
    const bad = (path, message) => { throw new ApiError(400, { error: { code: 'VALIDATION_ERROR', message, details: [{ path, message }] } }); };
    const latitude = Number(lat.input.value), longitude = Number(lng.input.value), radiusMeters = Number(radius.input.value);
    if (lat.input.value.trim() === '' || !Number.isFinite(latitude) || Math.abs(latitude) > 90) bad('latitude', 'Enter a latitude between -90 and 90, e.g. 14.5995.');
    if (lng.input.value.trim() === '' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) bad('longitude', 'Enter a longitude between -180 and 180, e.g. 120.9842.');
    if (!Number.isInteger(radiusMeters) || radiusMeters < 50 || radiusMeters > 1000) bad('radiusMeters', 'Enter a whole number between 50 and 1000.');
    await put('/settings/location', { latitude, longitude, radiusMeters });
    toast('Saved'); redraw();
  }));
  fill(body, h('form', { class: 'stack', novalidate: true, onsubmit: (e) => e.preventDefault() },
    h('section', { class: 'card stack' }, h('p', { class: 'eyebrow' }, 'Where the shop is'),
      h('p', { class: 'muted small' }, location ? 'Customers within the distance below can get the nearby promotions.' : 'Not set yet. Nearby promotions stay hidden until you set it.'),
      here, lat.el, lng.el, radius.el), alert, save));
}
