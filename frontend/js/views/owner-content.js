import { h, fill } from '../dom.js';
import { get, post, api, ApiError } from '../api.js';
import { when, manilaInput, fromManilaInput } from '../format.js';
import { empty, toast, skeletons, field } from '../ui.js';
import { formSheet, select, check } from './owner.js';
import { stars } from './help.js';

const bad = (path, message) => { throw new ApiError(422, { error: { code: 'VALIDATION_ERROR', message, details: [{ path, message }] } }); };
const area = (id, label, value) => {
  const input = h('textarea', { id, class: 'input', rows: 4 }, value ?? '');
  return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
};

// ---- Announcements ----
const KIND = [['shop_update', 'Shop update'], ['event', 'Event'], ['new_product', 'New product'], ['important_notice', 'Important notice']];
const STATE = { draft: 'Draft', scheduled: 'Scheduled', published: 'Published', unpublished: 'Hidden' };
export async function announcementsTab(body, redraw) {
  const { items } = await get('/owner/announcements', { query: { limit: 50 } });
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => announcementSheet(null, redraw) }, 'Write an announcement'),
    items.length ? h('div', { class: 'card rows' }, items.map((a) => h('button', { class: 'list-row', type: 'button', onclick: () => announcementSheet(a, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, a.title), h('span', { class: 'muted small' }, `${KIND.find(([k]) => k === a.kind)?.[1] ?? a.kind}${a.publishAt && a.status === 'scheduled' ? ` · ${when(a.publishAt)}` : ''}`)),
      h('span', { class: 'status', 'data-status': a.status === 'published' ? 'completed' : 'confirmed' }, STATE[a.status] ?? a.status))))
      : empty('No announcements', 'Tell customers about events, new products or changes.'));
}
function announcementSheet(a, redraw) {
  const title = field({ id: 'an-title', label: 'Title', value: a?.title ?? '', maxlength: 100 });
  const text = area('an-body', 'Message', a?.body);
  const kind = select('an-kind', 'Type', KIND, a?.kind ?? 'shop_update');
  const image = field({ id: 'an-img', label: 'Image link (optional, https)', value: a?.imageUrl ?? '', required: false, inputmode: 'url' });
  const push = check('an-push', 'Also send a notification to customers', a?.sendPush ?? false);
  const when_ = h('input', { type: 'datetime-local', id: 'an-when', class: 'input', value: manilaInput(new Date(Date.now() + 3_600_000)) });
  const mode = select('an-mode', 'When to show it', [['draft', 'Keep as a draft'], ['now', 'Publish now'], ['later', 'Schedule it']], 'draft');
  const whenRow = h('div', { class: 'field' }, h('label', { for: 'an-when' }, 'Publish at (Manila time)'), when_);
  const sync = () => { whenRow.hidden = mode.input.value !== 'later'; }; mode.input.addEventListener('change', sync); sync();
  const act = a && h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick(e) {
    e.currentTarget.disabled = true;
    try { await post(`/owner/announcements/${a.id}/${a.status === 'published' ? 'unpublish' : 'publish'}`); toast('Done'); sheet.close(); redraw(); } catch (error) { toast(error.message); e.currentTarget.disabled = false; }
  } }, a.status === 'published' ? 'Hide from customers' : 'Publish now');
  const sheet = formSheet({
    title: a ? 'Edit announcement' : 'Write an announcement', rows: [title, text, kind, image, push, ...(a ? [] : [mode, { el: whenRow }])],
    fields: { title, imageUrl: image }, extra: act,
    async save() {
      const payload = { title: title.input.value.trim(), body: text.input.value.trim(), kind: kind.input.value, imageUrl: image.input.value.trim() || null, sendPush: push.input.checked };
      if (!payload.body) bad('body', 'Enter the message.');
      if (a) await api('PATCH', `/owner/announcements/${a.id}`, { body: payload });
      else await post('/owner/announcements', { ...payload, ...(mode.input.value === 'now' ? { publishNow: true } : mode.input.value === 'later' ? { publishAt: fromManilaInput(when_.value) } : {}) });
      toast('Saved'); redraw();
    },
  });
}

// ---- FAQs ----
export async function faqsTab(body, redraw) {
  const faqs = await get('/owner/faqs');
  fill(body, h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => faqSheet(null, redraw) }, 'Add a question'),
    faqs.length ? h('div', { class: 'card rows' }, faqs.map((f) => h('button', { class: 'list-row', type: 'button', onclick: () => faqSheet(f, redraw) },
      h('span', { class: 'stack-xs' }, h('strong', null, f.question), !f.isPublished && h('span', { class: 'muted small' }, 'Hidden')),
      h('span', { class: 'muted small' }, `#${f.sortOrder}`)))) : empty('No questions yet', 'Add answers to what customers often ask.'));
}
function faqSheet(f, redraw) {
  const question = field({ id: 'fq-q', label: 'Question', value: f?.question ?? '', maxlength: 255 });
  const answer = area('fq-a', 'Answer', f?.answer);
  const order = field({ id: 'fq-order', label: 'Position (smaller shows first)', value: f ? String(f.sortOrder) : '', inputmode: 'numeric', required: false });
  const shown = check('fq-pub', 'Show to customers', f?.isPublished ?? true);
  const del = f && h('button', { class: 'btn btn-light btn-block', type: 'button', async onclick() {
    if (!confirm('Delete this question?')) return;
    try { await api('DELETE', `/owner/faqs/${f.id}`); toast('Deleted'); sheet.close(); redraw(); } catch (error) { toast(error.message); }
  } }, 'Delete this question');
  const sheet = formSheet({
    title: f ? 'Edit question' : 'Add a question', rows: [question, answer, order, shown], fields: { question, sortOrder: order }, extra: del,
    async save() {
      const text = answer.input.value.trim();
      if (!text) bad('answer', 'Enter the answer.');
      const pos = order.input.value.trim();
      if (pos !== '' && (!Number.isInteger(Number(pos)) || Number(pos) < 0)) bad('sortOrder', 'Enter a whole number, 0 or more.');
      const payload = { question: question.input.value.trim(), answer: text, isPublished: shown.input.checked, ...(pos !== '' ? { sortOrder: Number(pos) } : {}) };
      if (f) await api('PATCH', `/owner/faqs/${f.id}`, { body: payload }); else await post('/owner/faqs', payload);
      toast('Saved'); redraw();
    },
  });
}

// ---- Review moderation ----
export async function reviewsTab(body, redraw) {
  let status = 'pending';
  const filter = select('rv-status', 'Show', [['pending', 'Waiting for a decision'], ['approved', 'Approved'], ['rejected', 'Rejected']], status);
  const list = h('div', { class: 'stack' });
  fill(body, filter.el, list);
  const load = async () => {
    fill(list, skeletons(2));
    const { items } = await get('/owner/reviews', { query: { status, limit: 50 } });
    fill(list, items.length ? items.map((r) => h('article', { class: 'card stack' },
      h('div', { class: 'row' }, h('strong', null, r.customer.fullName), h('span', { 'aria-label': `${r.rating} out of 5` }, stars(r.rating))),
      h('p', { class: 'muted small' }, `${r.productName ?? 'Whole order'} · ${when(r.createdAt)}`), r.comment && h('p', null, r.comment),
      status !== 'approved' && h('button', { class: 'btn btn-primary', type: 'button', onclick: () => decide(r, 'approve') }, 'Approve'),
      status !== 'rejected' && h('button', { class: 'btn btn-light', type: 'button', onclick: () => decide(r, 'reject') }, 'Reject'))) : empty('Nothing here'));
  };
  const decide = async (r, action) => { try { await post(`/owner/reviews/${r.id}/${action}`, {}); toast(action === 'approve' ? 'Approved' : 'Rejected'); load(); } catch (error) { toast(error.message); } };
  filter.input.addEventListener('change', () => { status = filter.input.value; load().catch((e) => fill(list, h('p', { class: 'alert alert-error', role: 'alert' }, e.message))); });
  await load();
}
