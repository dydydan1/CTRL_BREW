import { h, fill } from '../dom.js';
import { get, post, ApiError } from '../api.js';
import { when } from '../format.js';
import { empty, toast, skeletons, openSheet, alertBox, submitWith } from '../ui.js';

const KIND = { shop_update: 'Shop update', event: 'Event', new_product: 'New product', important_notice: 'Important notice' };
export const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

// Public page: shop news, questions people ask, and what customers say.
export function helpView() {
  const root = h('div', null, h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Top G Fog and Brew'), h('h1', null, 'News and help')));
  const body = h('div', { class: 'stack-lg' }, skeletons(2));
  root.append(body);
  Promise.all([get('/announcements', { auth: false, query: { limit: 10 } }), get('/faqs', { auth: false }), get('/reviews', { auth: false, query: { limit: 10 } })])
    .then(([news, faqs, reviews]) => fill(body,
      news.items.length > 0 && section('News', news.items.map((a) => h('article', { class: 'card stack' },
        h('p', { class: 'eyebrow' }, `${KIND[a.kind] ?? a.kind} · ${a.publishedAt ? when(a.publishedAt) : ''}`), h('h2', null, a.title), h('p', null, a.body)))),
      section('Questions people ask', faqs.length
        ? h('div', { class: 'card rows' }, faqs.map((f) => h('details', { class: 'faq' }, h('summary', null, f.question), h('p', null, f.answer))))
        : h('p', { class: 'muted' }, 'No questions yet.')),
      section(`What customers say${reviews.summary.count ? ` · ${reviews.summary.average.toFixed(1)} ★ from ${reviews.summary.count}` : ''}`, reviews.items.length
        ? reviews.items.map((r) => h('article', { class: 'card stack-xs' }, h('div', { class: 'row' }, h('strong', null, r.reviewer), h('span', { 'aria-label': `${r.rating} out of 5` }, stars(r.rating))), r.comment && h('p', null, r.comment)))
        : h('p', { class: 'muted' }, 'No reviews yet. Finish an order and be the first.'))))
    .catch((error) => fill(body, h('p', { class: 'alert alert-error', role: 'alert' }, error.message)));
  return root;
}
const section = (title, content) => h('section', { class: 'stack' }, h('p', { class: 'eyebrow' }, title), content);

// A sheet to rate a completed order.
export function reviewSheet(orderId, done) {
  const alert = alertBox();
  const picks = [5, 4, 3, 2, 1].map((n) => h('label', null, h('input', { type: 'radio', name: 'rating', value: String(n), checked: n === 5, 'aria-label': `${n} star${n > 1 ? 's' : ''}` }), h('span', null, `${n} ★`)));
  const comment = h('textarea', { class: 'input', id: 'rv-comment', rows: 3, maxlength: 1000 });
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Send review');
  const form = h('form', { class: 'stack', novalidate: true }, alert, h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Rating' }, picks),
    h('div', { class: 'field' }, h('label', { for: 'rv-comment' }, 'Comment (optional)'), comment), button);
  const sheet = openSheet({ title: 'How was your order?', subtitle: 'The shop checks reviews before they show to others.', body: form });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitWith({ button, alertBox: alert }, async () => {
      const rating = Number(form.querySelector('input[name=rating]:checked').value);
      const text = comment.value.trim();
      await post('/reviews', { orderId, rating, ...(text ? { comment: text } : {}) });
      sheet.close(); toast('Thank you for your review'); done?.();
    });
  });
}
