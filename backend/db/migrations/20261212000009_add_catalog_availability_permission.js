const CODE = 'catalog.availability';

// Lets staff mark products and choices sold out during the day, without access to the rest of the catalog.
export async function up(knex) {
  await knex('permissions').insert({ code: CODE, description: 'Mark products and choices as available or sold out' });
  const permission = await knex('permissions').where({ code: CODE }).first('id');
  const roles = await knex('roles').whereIn('code', ['owner', 'staff']).select('id');
  await knex('role_permissions').insert(roles.map((role) => ({ role_id: role.id, permission_id: permission.id })));
}

export async function down(knex) {
  const permission = await knex('permissions').where({ code: CODE }).first('id');
  if (!permission) return;
  await knex('role_permissions').where({ permission_id: permission.id }).del();
  await knex('permissions').where({ id: permission.id }).del();
}
