import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/config/database.js';

const db = createDatabase();

afterEach(async () => {
  await db('customer_profiles').del();
  await db('refresh_tokens').del();
  await db('audit_logs').del();
  await db('users').del();
});
afterAll(() => db.destroy());

async function roleId(code) {
  return (await db('roles').where({ code }).first('id')).id;
}

async function createUser(overrides = {}) {
  const [id] = await db('users').insert({
    role_id: await roleId('customer'),
    full_name: 'Juan Dela Cruz',
    email: 'juan@example.com',
    mobile_number: '09171234567',
    password_hash: 'not-a-real-hash',
    ...overrides,
  });
  return id;
}

describe('roles and permissions', () => {
  it('seeds owner, staff and customer', async () => {
    const codes = (await db('roles').pluck('code')).sort();
    expect(codes).toEqual(['customer', 'owner', 'staff']);
  });

  it('gives the owner every permission and staff only operational ones', async () => {
    const permissionsFor = (code) => db('role_permissions as rp')
      .join('roles as r', 'r.id', 'rp.role_id')
      .join('permissions as p', 'p.id', 'rp.permission_id')
      .where('r.code', code)
      .pluck('p.code');

    const all = await db('permissions').pluck('code');
    expect((await permissionsFor('owner')).sort()).toEqual(all.sort());
    expect((await permissionsFor('staff')).sort())
      .toEqual(['catalog.availability', 'orders.process', 'payments.verify_cash', 'rewards.redeem', 'settings.view']);
    expect(await permissionsFor('customer')).toEqual([]);
  });
});

describe('users', () => {
  it('applies defaults for status, language and timestamps', async () => {
    const id = await createUser();
    const user = await db('users').where({ id }).first();

    expect(user.status).toBe('active');
    expect(user.preferred_language).toBe('en');
    expect(user.created_at).toBeInstanceOf(Date);
    expect(user.email_verified_at).toBeNull();
  });

  it('rejects a duplicate email regardless of letter case', async () => {
    await createUser();
    await expect(createUser({ email: 'JUAN@Example.com', mobile_number: '09170000000' }))
      .rejects.toThrow(/Duplicate entry/);
  });

  it('rejects a duplicate mobile number but allows several users without one', async () => {
    await createUser();
    await expect(createUser({ email: 'other@example.com' })).rejects.toThrow(/Duplicate entry/);

    await createUser({ email: 'staff1@example.com', mobile_number: null });
    await expect(createUser({ email: 'staff2@example.com', mobile_number: null })).resolves.toBeDefined();
  });

  it('rejects an unknown status', async () => {
    await expect(createUser({ status: 'banned' })).rejects.toThrow();
  });

  it('cannot be deleted while it has a customer profile', async () => {
    const id = await createUser();
    await db('customer_profiles').insert({ user_id: id });
    await expect(db('users').where({ id }).del()).rejects.toThrow(/foreign key constraint/);
  });
});

describe('customer_profiles', () => {
  it('never stores a negative points balance', async () => {
    const id = await createUser();
    await db('customer_profiles').insert({ user_id: id });
    await expect(db('customer_profiles').where({ user_id: id }).update({ points_balance: -5 }))
      .rejects.toThrow(/Out of range/);
  });
});

describe('refresh_tokens', () => {
  it('rejects a reused token hash', async () => {
    const userId = await createUser();
    const token = { user_id: userId, token_hash: 'a'.repeat(64), expires_at: new Date(Date.now() + 60_000) };
    await db('refresh_tokens').insert(token);
    await expect(db('refresh_tokens').insert(token)).rejects.toThrow(/Duplicate entry/);
  });
});

describe('timestamps', () => {
  it('are stored and read back in UTC', async () => {
    const instant = new Date('2026-12-08T15:30:00.123Z'); // 11:30 PM in Manila
    const id = await createUser({ email_verified_at: instant });
    const user = await db('users').where({ id }).first('email_verified_at');
    expect(user.email_verified_at.toISOString()).toBe(instant.toISOString());

    const [rows] = await db.raw('SELECT CAST(email_verified_at AS CHAR) AS raw FROM users WHERE id = ?', [id]);
    expect(rows[0].raw).toBe('2026-12-08 15:30:00.123');
  });
});
