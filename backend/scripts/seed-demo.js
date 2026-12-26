// Usage (in backend/): npm run seed:demo
// Adds a small sample menu so the web app has something to show. Development only; adds only the sample items that are missing (matched by name).
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { db } from '../src/config/database.js';
import { uploadsDir } from '../src/modules/uploads/uploads.routes.js';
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

// Illustrations in scripts/demo-images/. The stored names must look like uploads (36 characters) to stay editable.
const IMAGES = ['Spanish Latte', 'Americano', 'Sea Salt Latte', 'Cold Brew', 'Matcha Latte', 'Dark Chocolate', 'Butter Croissant', 'Ensaymada', 'Pure matcha'];

async function addImages() {
  await mkdir(uploadsDir(), { recursive: true });
  let count = 0;
  for (const [i, name] of IMAGES.entries()) {
    const file = `00000000-0000-4000-8000-00000000000${i + 1}.jpg`;
    await copyFile(new URL(`./demo-images/${name.toLowerCase().replaceAll(' ', '-')}.jpg`, import.meta.url), path.join(uploadsDir(), file));
    // Never replaces a photo you added yourself.
    count += await db('products').where({ name }).whereNull('image_url').update({ image_url: `/uploads/${file}` });
  }
  return count;
}

async function main() {
  if (env.NODE_ENV === 'production') throw new Error('seed:demo is for development only.');
  // Matches by name, so it adds only what is missing and leaves your own items as they are.
  let added = 0;
  await db.transaction(async (trx) => {
    const groupIds = {};
    for (const { choices, ...group } of MENU.groups) {
      let id = (await trx('option_groups').where({ name: group.name }).first())?.id;
      if (!id) {
        [id] = await trx('option_groups').insert(group);
        await trx('option_choices').insert(choices.map(([name, delta], i) => ({ option_group_id: id, name, price_delta_centavos: delta, sort_order: i })));
      }
      groupIds[group.name] = id;
    }
    for (const [i, [category, products]] of MENU.categories.entries()) {
      let categoryId = (await trx('categories').where({ name: category }).first())?.id;
      if (!categoryId) [categoryId] = await trx('categories').insert({ name: category, sort_order: i + 1 });
      for (const [name, description, price, groups] of products) {
        if (await trx('products').where({ name }).first()) continue;
        const [productId] = await trx('products').insert({ category_id: categoryId, name, description, base_price_centavos: price });
        if (groups.length) await trx('product_option_groups').insert(groups.map((g, j) => ({ product_id: productId, option_group_id: groupIds[g], sort_order: j })));
        added += 1;
      }
    }
  });
  console.log(added ? `Added ${added} sample products.` : 'The sample products are already there; nothing added.');
  const pictured = await addImages();
  if (pictured) console.log(`Added pictures to ${pictured} products.`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => db.destroy());
