import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { recordAudit } from '../src/modules/audit/audit.service.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const email = `${role}@example.com`;
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

const get = (who, path = '') => request(app).get(`/api/v1/owner/audit-logs${path}`).set(who.headers);

describe('audit log viewer', () => {
  it('is owner only', async () => {
    expect((await request(app).get('/api/v1/owner/audit-logs')).status).toBe(401);
    expect((await get(await loginAs('staff'))).status).toBe(403);
    expect((await get(await loginAs('customer'))).status).toBe(403);
  });

  it('searches by action, entity, actor and Manila day, newest first', async () => {
    const owner = await loginAs('owner');
    const staff = await loginAs('staff');
    await recordAudit(db, { actor: { id: staff.id, role: 'staff' }, action: 'payment.cash_verified', entityType: 'order', entityId: 7, metadata: { amountCentavos: 5000, password: 'oops' }, ipAddress: '10.0.0.1', requestId: 'r1' });
    await recordAudit(db, { actor: { id: owner.id, role: 'owner' }, action: 'product.update', entityType: 'product', entityId: 3 });
    await recordAudit(db, { actor: { id: null, role: 'system' }, action: 'backup.completed', entityType: 'backup', entityId: 'x' });
    await db('audit_logs').where({ action: 'product.update' }).update({ created_at: new Date('2026-12-10T17:00:00Z') }); // 01:00 on the 11th in Manila

    const all = (await get(owner)).body.data;
    expect(all.total).toBe(3);
    expect(all.items[0].action).toBe('backup.completed');
    expect(all.items[0].actor).toEqual({ id: null, role: 'system', name: null });

    const cash = (await get(owner, '?action=payment.cash_verified')).body.data.items[0];
    expect(cash).toMatchObject({ actor: { id: staff.id, role: 'staff', name: 'Test staff' }, entityType: 'order', entityId: '7', ipAddress: '10.0.0.1', requestId: 'r1' });
    expect(cash.metadata).toEqual({ amountCentavos: 5000, password: '[REDACTED]' });

    expect((await get(owner, '?entityType=product&entityId=3')).body.data.total).toBe(1);
    expect((await get(owner, `?actorId=${staff.id}`)).body.data.total).toBe(1);
    expect((await get(owner, '?actorRole=system')).body.data.total).toBe(1);
    expect((await get(owner, '?from=2026-12-11&to=2026-12-11')).body.data.items.map((i) => i.action)).toEqual(['product.update']);
    expect((await get(owner, '?from=2026-12-10&to=2026-12-10')).body.data.total).toBe(0);
    expect((await get(owner, '?limit=1&offset=1')).body.data.items).toHaveLength(1);
    expect((await get(owner, '?from=2026-12-12&to=2026-12-01')).status).toBe(400);
    expect((await get(owner, '?bogus=1')).status).toBe(400);
  });

  it('lists action names and opens one entry', async () => {
    const owner = await loginAs('owner');
    const id = await recordAudit(db, { actor: { id: owner.id, role: 'owner' }, action: 'faq.create', entityType: 'faq', entityId: 1 });
    await recordAudit(db, { actor: { id: owner.id, role: 'owner' }, action: 'faq.create', entityType: 'faq', entityId: 2 });
    expect((await get(owner, '/actions')).body.data).toEqual(['faq.create']);
    expect((await get(owner, `/${id}`)).body.data).toMatchObject({ id, action: 'faq.create' });
    expect((await get(owner, '/999999')).status).toBe(404);
  });

  it('offers no way to change or delete entries', async () => {
    const owner = await loginAs('owner');
    const id = await recordAudit(db, { actor: { id: owner.id, role: 'owner' }, action: 'faq.create', entityType: 'faq', entityId: 1 });
    expect((await request(app).delete(`/api/v1/owner/audit-logs/${id}`).set(owner.headers)).status).toBe(404);
    expect((await request(app).patch(`/api/v1/owner/audit-logs/${id}`).set(owner.headers).send({})).status).toBe(404);
    expect(await db('audit_logs').where({ id }).first()).toBeTruthy();
  });
});
