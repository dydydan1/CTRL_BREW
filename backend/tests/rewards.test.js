import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({
    role_id: roleRow.id, full_name: `Test ${role}`, email: `${role}@example.com`, password_hash: passwordHash, email_verified_at: new Date(),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}

async function clean() {
  await db('audit_logs').del();
  await db('reward_redemptions').del();
  await db('rewards').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.destroy();
});

const create = (headers, body) => request(app).post('/api/v1/owner/rewards').set(headers).send(body);

describe('who may manage rewards', () => {
  it('is the owner only; the public list needs no login', async () => {
    expect((await request(app).get('/api/v1/owner/rewards')).status).toBe(401);
    expect((await request(app).get('/api/v1/owner/rewards').set(await loginAs('customer'))).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/rewards').set(await loginAs('staff'))).status).toBe(403);
    expect((await request(app).get('/api/v1/owner/rewards').set(await loginAs('owner'))).status).toBe(200);
    expect((await request(app).get('/api/v1/rewards')).status).toBe(200);
  });
});

describe('owner rewards', () => {
  it('creates a reward and writes an audit entry', async () => {
    const owner = await loginAs('owner');
    const res = await create(owner, { name: 'Free latte', description: 'Any size', imageUrl: 'https://img.example/latte.png', requiredPoints: 50 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Free latte', requiredPoints: 50, isAvailable: true, description: 'Any size' });
    expect(await db('audit_logs').where({ action: 'reward.create' })).toHaveLength(1);
  });

  it('validates the body', async () => {
    const owner = await loginAs('owner');
    expect((await create(owner, { name: 'X', requiredPoints: 0 })).status).toBe(400);
    expect((await create(owner, { name: 'X', requiredPoints: 1.5 })).status).toBe(400);
    expect((await create(owner, { name: '  ', requiredPoints: 5 })).status).toBe(400);
    expect((await create(owner, { name: 'X', requiredPoints: 5, imageUrl: 'http://insecure.example/a.png' })).status).toBe(400);
    expect((await create(owner, { name: 'X', requiredPoints: 5, cost: 1 })).status).toBe(400);
  });

  it('keeps names unique, ignoring case', async () => {
    const owner = await loginAs('owner');
    await create(owner, { name: 'Free latte', requiredPoints: 50 });
    const dup = await create(owner, { name: 'free LATTE', requiredPoints: 60 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('REWARD_NAME_TAKEN');
  });

  it('updates a reward and records the old and new point price', async () => {
    const owner = await loginAs('owner');
    const { id } = (await create(owner, { name: 'Free latte', requiredPoints: 50 })).body.data;
    const res = await request(app).patch(`/api/v1/owner/rewards/${id}`).set(owner).send({ requiredPoints: 40, description: '' });
    expect(res.body.data).toMatchObject({ requiredPoints: 40, description: null });
    const log = await db('audit_logs').where({ action: 'reward.update' }).first();
    expect(log.metadata.requiredPoints).toEqual({ from: 50, to: 40 });
    expect((await request(app).patch(`/api/v1/owner/rewards/${id}`).set(owner).send({})).status).toBe(400);
    expect((await request(app).patch('/api/v1/owner/rewards/999999').set(owner).send({ requiredPoints: 5 })).status).toBe(404);
    expect((await request(app).get(`/api/v1/owner/rewards/${id}`).set(owner)).body.data.name).toBe('Free latte');
  });
});

describe('what customers see', () => {
  it('lists only available rewards, cheapest first, without admin fields', async () => {
    const owner = await loginAs('owner');
    await create(owner, { name: 'Big prize', requiredPoints: 100 });
    await create(owner, { name: 'Small prize', requiredPoints: 10 });
    await create(owner, { name: 'Hidden', requiredPoints: 5, isAvailable: false });
    const res = await request(app).get('/api/v1/rewards');
    expect(res.body.data.map((r) => r.name)).toEqual(['Small prize', 'Big prize']);
    expect(res.body.data[0]).not.toHaveProperty('isAvailable');
    const hide = res.body.data[1].id;
    await request(app).patch(`/api/v1/owner/rewards/${hide}`).set(owner).send({ isAvailable: false });
    expect((await request(app).get('/api/v1/rewards')).body.data.map((r) => r.name)).toEqual(['Small prize']);
    expect((await request(app).get('/api/v1/owner/rewards').set(owner)).body.data).toHaveLength(3);
  });
});
