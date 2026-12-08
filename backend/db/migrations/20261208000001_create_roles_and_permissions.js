const ROLES = [
  { code: 'owner', name: 'Owner' },
  { code: 'staff', name: 'Staff' },
  { code: 'customer', name: 'Customer' },
];

// Owner has every permission. Staff get operational permissions only.
// Customer-facing actions are checked by role, not by these permissions.
const PERMISSIONS = [
  { code: 'orders.process', description: 'View the order queue and update order status', staff: true },
  { code: 'payments.verify_cash', description: 'Mark cash payments as paid', staff: true },
  { code: 'rewards.redeem', description: 'Scan and claim reward QR codes', staff: true },
  { code: 'settings.view', description: 'View operating hours and business settings', staff: true },
  { code: 'catalog.manage', description: 'Manage categories, products and options' },
  { code: 'refunds.manage', description: 'Create and update refunds' },
  { code: 'rewards.manage', description: 'Manage the rewards catalog' },
  { code: 'promotions.manage', description: 'Manage promotions and promo codes' },
  { code: 'customers.manage', description: 'View and manage customer accounts' },
  { code: 'staff.manage', description: 'Create and manage staff accounts' },
  { code: 'settings.manage', description: 'Change operating hours and business settings' },
  { code: 'reviews.moderate', description: 'Approve or reject reviews' },
  { code: 'content.manage', description: 'Manage FAQs and announcements' },
  { code: 'analytics.view', description: 'View business analytics' },
  { code: 'audit.view', description: 'View audit logs' },
];

export async function up(knex) {
  await knex.schema.createTable('roles', (table) => {
    table.increments('id');
    table.string('code', 32).notNullable().unique();
    table.string('name', 64).notNullable();
  });

  await knex.schema.createTable('permissions', (table) => {
    table.increments('id');
    table.string('code', 64).notNullable().unique();
    table.string('description', 255).notNullable();
  });

  await knex.schema.createTable('role_permissions', (table) => {
    table.integer('role_id').unsigned().notNullable().references('roles.id').onDelete('CASCADE');
    table.integer('permission_id').unsigned().notNullable().references('permissions.id').onDelete('CASCADE');
    table.primary(['role_id', 'permission_id']);
  });

  await knex('roles').insert(ROLES);
  await knex('permissions').insert(PERMISSIONS.map(({ code, description }) => ({ code, description })));

  const roles = Object.fromEntries((await knex('roles').select('id', 'code')).map((r) => [r.code, r.id]));
  const permissions = await knex('permissions').select('id', 'code');
  const staffCodes = new Set(PERMISSIONS.filter((p) => p.staff).map((p) => p.code));

  await knex('role_permissions').insert([
    ...permissions.map((p) => ({ role_id: roles.owner, permission_id: p.id })),
    ...permissions.filter((p) => staffCodes.has(p.code)).map((p) => ({ role_id: roles.staff, permission_id: p.id })),
  ]);
}

export async function down(knex) {
  await knex.schema.dropTable('role_permissions');
  await knex.schema.dropTable('permissions');
  await knex.schema.dropTable('roles');
}
