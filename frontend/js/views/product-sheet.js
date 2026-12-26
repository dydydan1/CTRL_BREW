import { h } from '../dom.js';
import { get } from '../api.js';
import { peso } from '../format.js';
import { openSheet, toast } from '../ui.js';
import { addToCart } from '../cart.js';

const fetchProduct = ({ id }) => get(`/menu/products/${id}`, { auth: false }).then((d) => d.product);

// The + button: straight into the order, unless the product has options to choose first.
export async function quickAdd(summary) {
  const product = await fetchProduct(summary);
  if (product.optionGroups.length || !product.isAvailable) return openProduct(product);
  addToCart({ productId: product.id, name: product.name, baseCentavos: product.basePriceCentavos, quantity: 1, note: null, selections: [] });
  return toast(`${product.name} added`);
}

// The sheet where a customer picks options, quantity and a note, then adds the item to the cart.
export async function openProduct(summary) {
  const product = await fetchProduct(summary);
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
