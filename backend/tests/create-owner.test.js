import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { createOwnerAccount } from '../src/modules/users/createOwner.js';

const db = createDatabase();
const owner = { fullName: 'Shop Owner', email: 'Owner@TopG.ph', password: 'a-long-owner-password' };

beforeEach(async () => {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
});
afterAll(() => db.destroy());

describe('createOwnerAccount', () => {
  it('creates a verified owner who can log in, and records it in the audit log', async () => {
    const created = await createOwnerAccount(db, owner);
    expect(created.email).toBe('owner@topg.ph');

    const res = await request(createApp({ db, mailer: { async send() {} } }))
      .post('/api/v1/auth/login').send({ email: 'owner@topg.ph', password: owner.password });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('owner');

    const audit = await db('audit_logs').where({ action: 'owner.create' }).first();
    expect(audit).toMatchObject({ actor_role: 'system', entity_id: String(created.id) });
    expect(JSON.stringify(audit.metadata)).not.toContain(owner.password);
  });

  it('refuses a second owner', async () => {
    await createOwnerAccount(db, owner);
    await expect(createOwnerAccount(db, { ...owner, email: 'second@topg.ph' }))
      .rejects.toMatchObject({ code: 'OWNER_EXISTS' });
  });

  it('refuses an email that another account uses, and a short password', async () => {
    const role = await db('roles').where({ code: 'customer' }).first('id');
    await db('users').insert({ role_id: role.id, full_name: 'C', email: 'owner@topg.ph', password_hash: 'x' });
    await expect(createOwnerAccount(db, owner)).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
    await expect(createOwnerAccount(db, { ...owner, email: 'x@topg.ph', password: 'short' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
