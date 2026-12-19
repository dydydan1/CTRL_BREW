// Usage (in backend/): npm run seed:demo
// Adds a small sample menu so the web app has something to show. Development only; does nothing if products exist.
import { db } from '../src/config/database.js';
import { env } from '../src/config/env.js';

const MENU = {
  groups: [
    { name: 'Size', selection_type: 'single', is_required: true, min_select: 1, max_select: 1, choices: [['Regular', 0], ['Large', 2000]] },
    { name: 'Milk', selection_type: 'single', is_required: false, min_select: 0, max_select: 1, choices: [['Whole', 0], ['Oat', 3000], ['Almond', 3000]] },
    { name: 'Extras', selection_type: 'multiple', is_required: false, min_select: 0, max_select: 2, choices: [['Extra shot', 2500], ['Vanilla syrup', 1500], ['Sea salt cream', 2500]] },
  ],
  categories: [
    ['Coffee', [
      ['Spanish Latte', 'Espresso, condensed milk and fresh milk over ice.', 14000, ['Size', 'Milk', 'Extras']],
      ['Americano', 'Double shot over water. Hot or iced.', 11000, ['Size', 'Extras']],
      ['Sea Salt Latte', 'Our house latte under a salted cream cap.', 16000, ['Size', 'Milk']],
      ['Cold Brew', 'Steeped for 18 hours. Smooth, low acid.', 13000, ['Size']],
    ]],
    ['Non-coffee', [
      ['Matcha Latte', 'Ceremonial matcha whisked with milk.', 15000, ['Size', 'Milk']],
      ['Dark Chocolate', 'Rich cocoa, steamed milk.', 12000, ['Size', 'Milk']],
    ]],
    ['Pastries', [
      ['Butter Croissant', 'Baked every morning.', 9500, []],
      ['Ensaymada', 'Soft brioche, butter, sugar and cheese.', 8500, []],
    ]],
  ],
};

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('seed:demo is for development only.');
  const existing = await db('products').count({ n: '*' }).first();
  if (Number(existing.n) > 0) {
    console.log('Products already exist; nothing added.');
    return;
  }
  await db.transaction(async (trx) => {
    const groupIds = {};
    for (const { choices, ...group } of MENU.groups) {
      const [id] = await trx('option_groups').insert(group);
      groupIds[group.name] = id;
      await trx('option_choices').insert(choices.map(([name, delta], i) => ({ option_group_id: id, name, price_delta_centavos: delta, sort_order: i })));
    }
    for (const [i, [category, products]] of MENU.categories.entries()) {
      const [categoryId] = await trx('categories').insert({ name: category, sort_order: i + 1 });
      for (const [name, description, price, groups] of products) {
        const [productId] = await trx('products').insert({ category_id: categoryId, name, description, base_price_centavos: price });
        if (groups.length) await trx('product_option_groups').insert(groups.map((g, j) => ({ product_id: productId, option_group_id: groupIds[g], sort_order: j })));
      }
    }
  });
  console.log('Sample menu added: 3 categories, 8 products, 3 option groups.');
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => db.destroy());
