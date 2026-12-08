import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/config/database.js';
import { recordAudit } from '../src/modules/audit/audit.service.js';

const db = createDatabase();

afterEach(async () => {
  await db('audit_logs').del();
  await db('users').del();
});
afterAll(() => db.destroy());

async function createOwner() {
  const role = await db('roles').where({ code: 'owner' }).first('id');
  const [id] = await db('users').insert({
    role_id: role.id, full_name: 'Shop Owner', email: 'owner@example.com', password_hash: 'x',
  });
  return id;
}

describe('recordAudit', () => {
  it('stores actor, action, target and metadata', async () => {
    const ownerId = await createOwner();
    const id = await recordAudit(db, {
      actor: { id: ownerId, role: 'owner' },
      action: 'product.update',
      entityType: 'product',
      entityId: 42,
      metadata: { changes: { base_price_centavos: { from: 12000, to: 13000 } } },
      ipAddress: '203.0.113.5',
      requestId: 'req-1',
    });

    const row = await db('audit_logs').where({ id }).first();
    expect(row).toMatchObject({
      actor_user_id: ownerId,
      actor_role: 'owner',
      action: 'product.update',
      entity_type: 'product',
      entity_id: '42',
      ip_address: '203.0.113.5',
      request_id: 'req-1',
    });
    expect(row.metadata).toEqual({ changes: { base_price_centavos: { from: 12000, to: 13000 } } });
  });

  it('allows system actions with no user', async () => {
    const id = await recordAudit(db, { actor: { role: 'system' }, action: 'promotion.auto_activate', entityType: 'promotion', entityId: 7 });
    const row = await db('audit_logs').where({ id }).first();
    expect(row.actor_user_id).toBeNull();
    expect(row.actor_role).toBe('system');
  });

  it('redacts secrets at any depth in metadata', async () => {
    const id = await recordAudit(db, {
      actor: { role: 'system' },
      action: 'user.update',
      entityType: 'user',
      metadata: {
        password: 'hunter2',
        nested: { refreshToken: 'abc', items: [{ apiKey: 'k', note: 'kept' }] },
        email: 'kept@example.com',
      },
    });

    const row = await db('audit_logs').where({ id }).first();
    expect(row.metadata).toEqual({
      password: '[REDACTED]',
      nested: { refreshToken: '[REDACTED]', items: [{ apiKey: '[REDACTED]', note: 'kept' }] },
      email: 'kept@example.com',
    });
  });

  it('is rolled back together with the change it records', async () => {
    await expect(db.transaction(async (trx) => {
      await recordAudit(trx, { actor: { role: 'system' }, action: 'test.rollback', entityType: 'test' });
      throw new Error('change failed');
    })).rejects.toThrow('change failed');

    expect(await db('audit_logs').where({ action: 'test.rollback' }).first()).toBeUndefined();
  });

  it('refuses an entry without actor role, action or entity type', async () => {
    await expect(recordAudit(db, { actor: {}, action: 'x', entityType: 'y' })).rejects.toThrow();
    await expect(recordAudit(db, { actor: { role: 'owner' }, entityType: 'y' })).rejects.toThrow();
  });
});
