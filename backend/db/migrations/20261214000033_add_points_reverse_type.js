// 'reverse' takes back the points of a fully refunded order (once per order, thanks to the unique (order_id, type)).
// 'adjust' (already there) is the owner's manual correction, with a reason in `note`.
export async function up(knex) {
  await knex.raw("ALTER TABLE points_transactions MODIFY COLUMN type ENUM('earn','redeem','adjust','reverse') NOT NULL");
}

export async function down(knex) {
  await knex('points_transactions').where({ type: 'reverse' }).del();
  await knex.raw("ALTER TABLE points_transactions MODIFY COLUMN type ENUM('earn','redeem','adjust') NOT NULL");
}
