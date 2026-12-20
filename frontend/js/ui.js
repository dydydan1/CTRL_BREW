import { h, icon } from './dom.js';
import { ApiError } from './api.js';

export function toast(message) {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = h('div', { class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h('div', { class: 'toast' }, message);
  host.append(el);
  while (host.children.length > 2) host.firstElementChild.remove(); // keep the newest two
  setTimeout(() => el.remove(), 2600);
}

// A labelled input with room for a hint and an error. Returns the element plus helpers.
export function field({ id, label, type = 'text', autocomplete, hint, value = '', inputmode, maxlength, required = true, cls = '' }) {
  const input = h('input', { id, name: id, type, class: `input ${cls}`.trim(), autocomplete, inputmode, maxlength, required, value });
  const err = h('p', { class: 'err', id: `${id}-err`, hidden: true });
  const el = h('div', { class: 'field' }, h('label', { for: id }, label), input, hint && h('p', { class: 'hint' }, hint), err);
  return {
    el, input,
    setError(message) {
      err.textContent = message ?? '';
      err.hidden = !message;
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
      if (message) input.setAttribute('aria-describedby', err.id); else input.removeAttribute('aria-describedby');
    },
  };
}

// Runs `task` while the button is disabled; shows any API error in `alertBox` and on the field it names.
export async function submitWith({ button, alertBox, fields = {} }, task) {
  alertBox.hidden = true;
  Object.values(fields).forEach((f) => f.setError(null));
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'One moment…';
  try {
    return await task();
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    let placed = false;
    for (const d of error.details) {
      const target = fields[d.path];
      if (target) { target.setError(d.message); placed = true; }
    }
    if (!placed) {
      alertBox.textContent = error.message;
      alertBox.hidden = false;
    }
    return undefined;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

export const alertBox = () => h('div', { class: 'alert alert-error', role: 'alert', hidden: true });

// Bottom sheet on phones, centred dialog on larger screens. Native <dialog> gives focus trapping and Esc.
export function openSheet({ title, subtitle, body, footer }) {
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'sheet-title' });
  const close = () => dialog.close();
  dialog.append(
    h('div', { class: 'sheet-head' },
      h('div', null, h('h2', { id: 'sheet-title' }, title), subtitle && h('p', { class: 'muted' }, subtitle)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('div', { class: 'sheet-body' }, body),
    ...(footer ? [h('div', { class: 'sheet-foot' }, footer)] : []));
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  return { close, dialog };
}

// Product picture, or a quiet cup icon on sage when there is no photo.
export function thumb(url, cls = 'thumb') {
  return h('div', { class: cls }, url ? h('img', { src: url, alt: '', loading: 'lazy' }) : icon('menu'));
}
// Small status label. tone: ok | warn | off | bad
export const badge = (text, tone = 'ok') => h('span', { class: `badge badge-${tone}` }, text);

export const skeletons = (n = 6) => h('div', { class: 'grid', 'aria-busy': 'true', 'aria-label': 'Loading' }, Array.from({ length: n }, () => h('div', { class: 'skeleton' })));

export function empty(title, text, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-icon' }, icon('menu')), h('h2', null, title), text && h('p', null, text), action);
}

// A labelled on/off switch row. `onChange(isOn)` saves the change; on failure the switch goes back and a toast explains.
// `words` sets the two states and the spoken name, for example { on: 'On', off: 'Off', aria: 'Order updates' }.
export function toggleRow(label, sub, isOn, onChange, words = { on: 'Available', off: 'Sold out' }) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: isOn, 'aria-label': words.aria ?? `${label} available` });
  const state = h('span', { class: 'switch-state' }, isOn ? words.on : words.off);
  input.addEventListener('change', async () => {
    input.disabled = true;
    try {
      await onChange(input.checked);
      state.textContent = input.checked ? words.on : words.off;
      toast(`${label}: ${(input.checked ? words.on : words.off).toLowerCase()}`);
    } catch (error) { input.checked = !input.checked; toast(error.message); }
    input.disabled = false;
  });
  return h('label', { class: 'switch-row' }, h('span', { class: 'stack-xs' }, h('strong', null, label), sub && h('span', { class: 'muted small' }, sub)),
    state, h('span', { class: 'switch' }, input, h('span', { class: 'switch-track', 'aria-hidden': 'true' })));
}
