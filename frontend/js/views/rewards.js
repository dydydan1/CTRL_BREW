import { h, fill } from '../dom.js';
import { get, post } from '../api.js';
import { when } from '../format.js';
import { empty, toast, skeletons, openSheet } from '../ui.js';
import { go } from '../router.js';
import qrcode from '../../vendor/qrcode.mjs';

const REASON = { earn: 'Order', redeem: 'Reward used', adjust: 'Adjustment', reverse: 'Points taken back' };
const STATUS_TEXT = { active: 'Ready to show', redeemed: 'Used', expired: 'Expired', cancelled: 'Cancelled' };

// Draws the code as an SVG built from rectangles in the browser, so it works offline and the token goes nowhere.
function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + quiet * 2} ${n + quiet * 2}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code to show at the counter');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%'); bg.setAttribute('class', 'qr-bg');
  svg.append(bg);
  const path = document.createElementNS(NS, 'path');
  let d = '';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
  path.setAttribute('d', d);
  path.setAttribute('class', 'qr-fg');
  svg.append(path);
  return svg;
}

export function rewardsView() {
  const root = h('div', null,
    h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Loyalty'), h('h1', null, 'Rewards')),
    skeletons(2));

  const load = async () => {
    const [summary, rewards, codes, history] = await Promise.all([
      get('/loyalty'), get('/rewards', { auth: false }), get('/loyalty/redemptions'), get('/loyalty/transactions', { query: { limit: 20 } }),
    ]);
    const held = codes.filter((c) => c.status === 'active').reduce((sum, c) => sum + c.points, 0);
    const free = summary.balance - held;

    const redeem = (reward) => {
      const button = h('button', { class: 'btn btn-primary', type: 'button' }, 'Get my code');
      const sheet = openSheet({
        title: reward.name,
        subtitle: `${reward.requiredPoints} points`,
        body: [
          reward.description && h('p', null, reward.description),
          h('p', { class: 'muted' }, 'You get a QR code to show at the counter. Your points are used only when the staff scan it, and the code works for 24 hours.')],
        footer: [button],
      });
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const code = await post('/loyalty/redemptions', { rewardId: reward.id });
          sheet.close();
          go(`#/rewards/code/${code.id}`);
        } catch (error) { toast(error.message); button.disabled = false; }
      });
    };

    const next = rewards.filter((r) => r.requiredPoints > free).sort((a, b) => a.requiredPoints - b.requiredPoints)[0];
    fill(root,
      h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Loyalty'), h('h1', null, 'Rewards')),
      h('section', { class: 'points-card' },
        h('p', { class: 'eyebrow' }, 'Your points'),
        h('p', { class: 'points-big money' }, summary.balance),
        next && h('div', { class: 'points-progress' },
          h('progress', { max: next.requiredPoints, value: Math.min(free, next.requiredPoints), 'aria-label': `Progress to ${next.name}` }),
          h('p', { class: 'points-note' }, `${next.requiredPoints - free} more points to ${next.name}`)),
        held > 0 && h('p', { class: 'points-note' }, `${held} held for codes you have not used yet · ${free} free`),
        h('p', { class: 'points-note' }, 'Earn points on every completed, paid order.')),
      codes.some((c) => c.status === 'active') && h('section', { class: 'section stack' }, h('h2', { class: 'section-title' }, 'Your codes'),
        codes.filter((c) => c.status === 'active').map((c) => h('a', { class: 'card order-card', href: `#/rewards/code/${c.id}` },
          h('div', { class: 'row' }, h('strong', null, c.rewardName), h('span', { class: 'status', 'data-status': 'confirmed' }, STATUS_TEXT[c.status])),
          h('p', { class: 'muted small' }, `Expires ${when(c.expiresAt)} · tap to show the QR code`)))),
      h('div', { class: 'split' },
      h('section', { class: 'stack' }, h('h2', { class: 'section-title' }, 'Choose a reward'),
        rewards.length ? h('div', { class: 'grid' }, rewards.map((r) => h('div', { class: 'card reward' },
          h('h3', null, r.name),
          r.description && h('p', { class: 'muted small' }, r.description),
          h('p', { class: 'price money' }, `${r.requiredPoints} points`),
          h('button', { class: 'btn btn-primary', type: 'button', disabled: free < r.requiredPoints, onclick: () => redeem(r) },
            free >= r.requiredPoints ? 'Redeem' : `${r.requiredPoints - free} more points`))))
          : empty('No rewards yet', 'The shop has not added rewards. Check back soon.')),
      h('section', { class: 'stack' }, h('h2', { class: 'section-title' }, 'Points history'),
        history.length ? h('div', { class: 'card switch-list' }, history.map((x) => h('div', { class: 'switch-row' },
          h('span', { class: 'stack-xs' }, h('strong', null, REASON[x.type] ?? x.type), h('span', { class: 'muted small' }, [x.orderNumber && `#${x.orderNumber}`, x.note, when(x.createdAt)].filter(Boolean).join(' · '))),
          h('strong', { class: `money ${x.points < 0 ? 'minus' : 'plus'}` }, `${x.points > 0 ? '+' : ''}${x.points}`))))
          : h('p', { class: 'muted card' }, 'No points yet. They show up here after your first completed order.'))));
  };
  load().catch((error) => fill(root, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  return root;
}

export function codeView({ params }) {
  const id = Number(params.id);
  const root = h('div', null, skeletons(1));
  let last = null;
  const load = async () => {
    const code = await get(`/loyalty/redemptions/${id}`);
    const json = JSON.stringify(code);
    if (json === last) return;
    last = json;
    const live = code.status === 'active';
    fill(root,
      h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#/rewards' }, '← Rewards'),
        h('p', { class: 'eyebrow' }, STATUS_TEXT[code.status]), h('h1', null, code.rewardName)),
      h('section', { class: 'card qr-card' },
        live ? qrSvg(code.qrToken) : h('div', { class: `qr-done ${code.status}` }, code.status === 'redeemed' ? '✓' : '–'),
        live
          ? [h('p', { class: 'big' }, 'Show this at the counter'), h('p', { class: 'muted' }, `${code.points} points will be used when the staff scan it. Valid until ${when(code.expiresAt)}.`)]
          : h('p', { class: 'muted' }, code.status === 'redeemed' ? `Enjoy! Used ${when(code.redeemedAt)}.` : code.status === 'expired' ? 'This code has expired. Your points were not used.' : 'This code was cancelled. Your points are free again.')),
      live && h('button', {
        class: 'btn btn-ghost btn-block', type: 'button',
        async onclick(event) {
          event.currentTarget.disabled = true;
          try { await post(`/loyalty/redemptions/${id}/cancel`); toast('Code cancelled. Your points are free again.'); await load(); } catch (error) { toast(error.message); event.currentTarget.disabled = false; }
        },
      }, 'Cancel this code'));
  };
  load().catch((error) => fill(root, h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));
  // Staff scan it on their side; this page turns to "Used" within a few seconds.
  const timer = setInterval(() => {
    if (!root.isConnected) return clearInterval(timer);
    if (document.visibilityState === 'visible') load().catch(() => {});
  }, 5000);
  return root;
}
