import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { createAnnouncementsService } from '../src/modules/content/announcements.service.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
let passwordHash;

async function loginAs(role, email = `${role}@example.com`) {
  passwordHash ??= await hashPassword(PASSWORD);
  const roleRow = await db('roles').where({ code: role }).first('id');
  const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id, headers: { Authorization: `Bearer ${res.body.data.accessToken}` } };
}
async function clean() {
  await db('audit_logs').del();
  await db('notifications').del();
  await db('notification_preferences').del();
  await db('announcements').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

const admin = (owner, method, path = '', body) => request(app)[method](`/api/v1/owner/announcements${path}`).set(owner.headers).send(body);
const draft = { title: 'New oat latte', body: 'Try our new oat latte this week.', kind: 'new_product' };
const tomorrow = () => new Date(Date.now() + 24 * 3600 * 1000).toISOString();

describe('announcements access', () => {
  it('is owner only to manage', async () => {
    expect((await request(app).get('/api/v1/owner/announcements')).status).toBe(401);
    expect((await admin(await loginAs('staff'), 'get')).status).toBe(403);
    expect((await admin(await loginAs('customer'), 'post', '', draft)).status).toBe(403);
  });
});

describe('publishing', () => {
  it('keeps drafts private, publishes manually, and unpublishes', async () => {
    const owner = await loginAs('owner');
    const made = (await admin(owner, 'post', '', draft)).body.data;
    expect(made).toMatchObject({ status: 'draft', sendPush: false, publishAt: null });
    expect((await request(app).get('/api/v1/announcements')).body.data.total).toBe(0);
    expect((await request(app).get(`/api/v1/announcements/${made.id}`)).status).toBe(404);

    const published = (await admin(owner, 'post', `/${made.id}/publish`)).body.data;
    expect(published.status).toBe('published');
    const list = await request(app).get('/api/v1/announcements?kind=new_product');
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0]).not.toHaveProperty('status');
    expect((await request(app).get(`/api/v1/announcements/${made.id}`)).status).toBe(200);
    expect((await admin(owner, 'post', `/${made.id}/publish`)).body.error.code).toBe('INVALID_ANNOUNCEMENT_STATE');

    expect((await admin(owner, 'patch', `/${made.id}`, { title: 'Oat latte is here' })).body.data.title).toBe('Oat latte is here');
    expect((await admin(owner, 'patch', `/${made.id}`, { sendPush: true })).body.error.code).toBe('ANNOUNCEMENT_PUBLISHED');

    expect((await admin(owner, 'post', `/${made.id}/unpublish`)).body.data.status).toBe('unpublished');
    expect((await request(app).get('/api/v1/announcements')).body.data.total).toBe(0);
    expect((await admin(owner, 'post', `/${made.id}/unpublish`)).status).toBe(409);
    expect((await admin(owner, 'post', `/${made.id}/publish`)).body.data.status).toBe('published');
  });

  it('can publish at once when created', async () => {
    const owner = await loginAs('owner');
    await loginAs('customer');
    const made = (await admin(owner, 'post', '', { ...draft, sendPush: true, publishNow: true })).body.data;
    expect(made.status).toBe('published');
    expect(await db('notifications')).toHaveLength(1);
    expect((await admin(owner, 'post', '', { ...draft, publishNow: true, publishAt: tomorrow() })).status).toBe(400);
  });

  it('validates input', async () => {
    const owner = await loginAs('owner');
    expect((await admin(owner, 'post', '', { ...draft, kind: 'gossip' })).status).toBe(400);
    expect((await admin(owner, 'post', '', { ...draft, imageUrl: 'http://x.com/a.png' })).status).toBe(400);
    expect((await admin(owner, 'post', '', { ...draft, publishAt: '2020-01-01T00:00:00Z' })).body.error.code).toBe('PUBLISH_TIME_PAST');
    expect((await admin(owner, 'patch', '/1', {})).status).toBe(400);
  });
});

describe('push', () => {
  it('sends one promotions notification per active customer, honouring preferences, once', async () => {
    const owner = await loginAs('owner');
    const a = await loginAs('customer', 'a@example.com');
    const b = await loginAs('customer', 'b@example.com');
    const c = await loginAs('customer', 'c@example.com');
    await db('users').where({ id: c.id }).update({ status: 'deactivated' });
    await db('notification_preferences').insert({ user_id: b.id, promotions: false });

    const made = (await admin(owner, 'post', '', { ...draft, sendPush: true })).body.data;
    expect(await db('notifications')).toHaveLength(0);
    await admin(owner, 'post', `/${made.id}/publish`);

    const rows = await db('notifications').orderBy('user_id');
    expect(rows.map((r) => [r.user_id, r.category, r.push_status])).toEqual([[a.id, 'promotions', 'pending'], [b.id, 'promotions', 'skipped']]);
    expect(rows[0].title).toBe(draft.title);
    expect((await db('announcements').where({ id: made.id }).first()).push_sent_at).not.toBeNull();

    await admin(owner, 'post', `/${made.id}/unpublish`);
    await admin(owner, 'post', `/${made.id}/publish`);
    expect(await db('notifications')).toHaveLength(2);
  });

  it('sends nothing when push is off', async () => {
    const owner = await loginAs('owner');
    await loginAs('customer');
    const made = (await admin(owner, 'post', '', draft)).body.data;
    await admin(owner, 'post', `/${made.id}/publish`);
    expect(await db('notifications')).toHaveLength(0);
  });
});

describe('scheduling', () => {
  it('publishes at the scheduled time, and only then', async () => {
    const owner = await loginAs('owner');
    await loginAs('customer');
    const made = (await admin(owner, 'post', '', { ...draft, sendPush: true, publishAt: tomorrow() })).body.data;
    expect(made.status).toBe('scheduled');
    const service = createAnnouncementsService({ db });

    expect(await service.publishDue()).toEqual([]);
    expect((await request(app).get('/api/v1/announcements')).body.data.total).toBe(0);

    await db('announcements').where({ id: made.id }).update({ publish_at: new Date(Date.now() - 1000) });
    expect(await service.publishDue()).toEqual([made.id]);
    expect(await service.publishDue()).toEqual([]);
    const row = await db('announcements').where({ id: made.id }).first();
    expect(row).toMatchObject({ status: 'published', publish_at: null });
    expect(await db('notifications')).toHaveLength(1);
    expect(await db('audit_logs').where({ action: 'announcement.publish' })).toHaveLength(1);
  });

  it('can be rescheduled back to a draft or published early', async () => {
    const owner = await loginAs('owner');
    const made = (await admin(owner, 'post', '', { ...draft, publishAt: tomorrow() })).body.data;
    expect((await admin(owner, 'patch', `/${made.id}`, { publishAt: null })).body.data).toMatchObject({ status: 'draft', publishAt: null });
    expect((await admin(owner, 'patch', `/${made.id}`, { publishAt: tomorrow() })).body.data.status).toBe('scheduled');
    expect((await admin(owner, 'post', `/${made.id}/publish`)).body.data.status).toBe('published');
  });
});
