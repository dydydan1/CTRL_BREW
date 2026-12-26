// Table and counter QR codes: add, rename, switch off, print and download.
import { h, fill } from '../dom.js';
import { get, post, api } from '../api.js';
import { empty, toast, field, badge } from '../ui.js';
import { qrSvg, qrPng } from '../qr.js';
import { formSheet, select } from './owner.js';

const BASE_KEY = 'qr-base';
const PATH = '/owner/service-points';

function pointSheet(point, redraw) {
  const label = field({ id: 'qr-label', label: 'Name', value: point?.label ?? '', maxlength: 40, hint: 'For example T1 or Counter.' });
  const kind = !point && select('qr-kind', 'Where the code goes', [['table', 'A table'], ['counter', 'The counter']], 'table');
  formSheet({
    title: point ? `Rename ${point.label}` : 'Add a QR code',
    rows: [label, ...(kind ? [kind] : [])],
    fields: { label },
    save: async () => {
      if (point) await api('PATCH', `${PATH}/${point.id}`, { body: { label: label.input.value } });
      else await post(PATH, { label: label.input.value, kind: kind.input.value });
      toast('Saved');
      redraw();
    },
  });
}

export async function qrTab(body, redraw) {
  const points = await get(PATH);
  const base = field({ id: 'qr-base', label: 'Shop address inside the codes', type: 'url', value: localStorage.getItem(BASE_KEY) || location.origin, required: false });
  const warning = h('p', { class: 'alert alert-info small' }, 'A phone cannot open “localhost”. Use your computer’s Wi-Fi address for testing, and your real web address before printing.');
  const list = h('div', { class: 'qr-sheet' });

  const card = (point) => {
    const url = `${base.input.value.trim().replace(/\/+$/, '')}/#/t/${point.token}`;
    return h('article', { class: 'card qr-card qr-point', 'data-off': !point.isActive },
      h('h2', null, point.label),
      h('p', { class: 'qr-print-only' }, 'Top G Fog and Brew · Scan to order'),
      qrSvg(url, `QR code for ${point.label}`),
      h('p', { class: 'muted small qr-url' }, url),
      !point.isActive && badge('Switched off', 'off'),
      h('div', { class: 'qr-actions' },
        h('button', { class: 'btn btn-light', type: 'button', onclick: () => h('a', { href: qrPng(url), download: `qr-${point.label.replace(/[^\w-]+/g, '-')}.png` }).click() }, 'Download'),
        h('button', { class: 'btn btn-light', type: 'button', onclick: () => pointSheet(point, redraw) }, 'Rename'),
        h('button', {
          class: 'btn btn-ghost', type: 'button',
          onclick: async (event) => {
            event.currentTarget.disabled = true;
            try { await api('PATCH', `${PATH}/${point.id}`, { body: { isActive: !point.isActive } }); } catch (error) { toast(error.message); }
            redraw();
          },
        }, point.isActive ? 'Switch off' : 'Switch on')));
  };
  const draw = () => {
    warning.hidden = !/\/\/(localhost|127\.)/.test(base.input.value);
    fill(list, points.map(card));
  };
  base.input.addEventListener('change', () => { localStorage.setItem(BASE_KEY, base.input.value.trim()); draw(); });
  draw();

  fill(body,
    h('section', { class: 'card stack qr-controls' }, base.el, warning,
      h('div', { class: 'qr-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => pointSheet(null, redraw) }, 'Add a QR code'),
        points.some((p) => p.isActive) && h('button', { class: 'btn btn-light', type: 'button', onclick: () => window.print() }, 'Print all'))),
    points.length ? list : empty('No QR codes yet', 'Add one for each table, and one for the counter.'));
}
