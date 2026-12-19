import { h } from '../dom.js';
import { get } from '../api.js';
import { peso } from '../format.js';
import { openSheet, skeletons, empty, toast } from '../ui.js';
import { addToCart } from '../cart.js';
import { getShop } from '../layout.js';

const initial = (name) => name.trim().charAt(0).toUpperCase();

function productCard(product, onOpen) {
  const media = h('div', { class: 'product-media' }, product.imageUrl ? h('img', { src: product.imageUrl, alt: '', loading: 'lazy' }) : initial(product.name));
  return h('button', {
    class: 'product', type: 'button', 'aria-disabled': product.isAvailable ? null : 'true',
    'aria-label': `${product.name}, ${peso(product.basePriceCentavos)}${product.isAvailable ? '' : ', sold out'}`,
    onclick: () => onOpen(product),
  }, media, h('div', { class: 'product-body' },
    h('h3', null, product.name),
    product.description && h('p', null, product.description),
    h('span', { class: 'price money' }, peso(product.basePriceCentavos)),
    !product.isAvailable && h('span', { class: 'tag' }, 'Sold out')));
}

// The sheet where a customer picks options, quantity and a note, then adds the item to the cart.
async function openProduct(summary) {
  const product = await get(`/menu/products/${summary.id}`, { auth: false }).then((d) => d.product);
  const chosen = new Map(); // groupId -> Set(choiceId)
  let quantity = 1;
  const note = h('textarea', { class: 'input', id: 'line-note', maxlength: 140, placeholder: 'For example: less ice' });
  const total = h('span', { class: 'money' });
  const addButton = h('button', { class: 'btn btn-primary', type: 'button' });
  const hint = h('p', { class: 'muted' });

  const choiceOf = (group, id) => group.choices.find((c) => c.id === id);
  const unit = () => product.basePriceCentavos + product.optionGroups.reduce((sum, g) => sum + [...(chosen.get(g.id) ?? [])].reduce((t, id) => t + choiceOf(g, id).priceDeltaCentavos, 0), 0);
  const problem = () => {
    for (const g of product.optionGroups) {
      const n = chosen.get(g.id)?.size ?? 0;
      if (n < g.minSelect) return `Choose ${g.minSelect === 1 ? 'an option' : `at least ${g.minSelect}`} for ${g.name}.`;
    }
    return product.isAvailable ? null : 'This item is sold out.';
  };
  const refresh = () => {
    const issue = problem();
    total.textContent = peso(unit() * quantity);
    addButton.disabled = Boolean(issue);
    hint.textContent = issue ?? '';
    // Stop extra boxes once a group's maximum is reached.
    for (const g of product.optionGroups) {
      if (g.selectionType !== 'multiple' || g.maxSelect == null) continue;
      const full = (chosen.get(g.id)?.size ?? 0) >= g.maxSelect;
      for (const box of document.querySelectorAll(`input[data-group="${g.id}"]`)) box.disabled = (full && !box.checked) || box.dataset.soldout === 'true';
    }
  };

  const groups = product.optionGroups.map((g) => {
    chosen.set(g.id, new Set());
    const rule = g.selectionType === 'single' ? (g.isRequired ? 'Choose 1' : 'Optional') : `${g.minSelect ? `Choose ${g.minSelect}–` : 'Up to '}${g.maxSelect ?? 'any'}`;
    return h('fieldset', { class: 'option-group' },
      h('legend', null, g.name, h('span', { class: 'eyebrow' }, rule)),
      g.choices.map((c) => h('label', { class: 'choice' },
        h('input', {
          type: g.selectionType === 'single' ? 'radio' : 'checkbox', name: `group-${g.id}`, 'data-group': g.id,
          'data-soldout': String(!c.isAvailable), disabled: !c.isAvailable,
          onchange(event) {
            const set = chosen.get(g.id);
            if (g.selectionType === 'single') { set.clear(); set.add(c.id); } else if (event.target.checked) set.add(c.id); else set.delete(c.id);
            refresh();
          },
        }),
        h('span', null, c.name, !c.isAvailable && ' (sold out)'),
        c.priceDeltaCentavos > 0 && h('span', { class: 'muted money' }, `+${peso(c.priceDeltaCentavos)}`))));
  });

  const qtyOut = h('output', { 'aria-live': 'polite' }, '1');
  const step = (delta) => { quantity = Math.min(20, Math.max(1, quantity + delta)); qtyOut.textContent = quantity; refresh(); };
  const stepper = h('div', { class: 'stepper', role: 'group', 'aria-label': 'Quantity' },
    h('button', { type: 'button', 'aria-label': 'One less', onclick: () => step(-1) }, '−'), qtyOut,
    h('button', { type: 'button', 'aria-label': 'One more', onclick: () => step(1) }, '+'));

  const sheet = openSheet({
    title: product.name,
    subtitle: peso(product.basePriceCentavos),
    body: [
      product.description && h('p', null, product.description),
      groups,
      h('div', { class: 'field' }, h('label', { for: 'line-note' }, 'Note for the shop (optional)'), note),
      hint,
    ],
    footer: [stepper, addButton],
  });
  addButton.append('Add · ', total);
  addButton.addEventListener('click', () => {
    addToCart({
      productId: product.id, name: product.name, baseCentavos: product.basePriceCentavos, quantity,
      note: note.value.trim() || null,
      selections: product.optionGroups
        .filter((g) => chosen.get(g.id).size)
        .map((g) => ({ optionGroupId: g.id, groupName: g.name, choices: [...chosen.get(g.id)].map((id) => { const c = choiceOf(g, id); return { id: c.id, name: c.name, priceDeltaCentavos: c.priceDeltaCentavos }; }) })),
    });
    sheet.close();
    toast(`${product.name} added to cart`);
  });
  refresh();
}

export function menuView() {
  const root = h('div', null);
  const head = h('div', { class: 'page-head' }, h('p', { class: 'eyebrow' }, 'Today'), h('h1', null, 'Menu'));
  const body = h('div', null, skeletons());
  root.append(head, body);

  Promise.all([get('/menu/categories', { auth: false }), get('/menu/products', { auth: false })]).then(([{ categories }, { products }]) => {
    let selected = null;
    const shop = getShop();
    const banner = shop && !shop.isOpenNow
      ? h('div', { class: 'banner', role: 'status' }, h('strong', null, 'The shop is closed right now. '), 'You can browse the menu and order again when we open.')
      : null;
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Categories' });
    const grid = h('div', { class: 'grid' });
    const draw = () => {
      chips.replaceChildren(...[{ id: null, name: 'All' }, ...categories].map((c) =>
        h('button', { class: 'chip', type: 'button', 'aria-pressed': String(c.id === selected), onclick: () => { selected = c.id; draw(); } }, c.name)));
      const shown = products.filter((p) => selected === null || p.categoryId === selected);
      grid.replaceChildren(...shown.map((p) => productCard(p, (product) => openProduct(product).catch((e) => toast(e.message)))));
      if (!shown.length) grid.replaceChildren(empty('Nothing here yet', 'Check back soon.'));
    };
    draw();
    body.replaceChildren(banner ?? '', chips, h('div', { class: 'section' }, grid));
  }).catch((error) => body.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, error.message)));

  return root;
}
