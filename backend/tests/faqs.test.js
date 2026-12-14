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
  const email = `${role}@example.com`;
  await db('users').insert({ role_id: roleRow.id, full_name: `Test ${role}`, email, password_hash: passwordHash, email_verified_at: new Date() });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}
async function clean() {
  await db('audit_logs').del();
  await db('faqs').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); });

const admin = (owner, method, path = '', body) => request(app)[method](`/api/v1/owner/faqs${path}`).set(owner).send(body);

describe('FAQs', () => {
  it('is owner only to manage', async () => {
    expect((await request(app).get('/api/v1/owner/faqs')).status).toBe(401);
    expect((await admin(await loginAs('staff'), 'get')).status).toBe(403);
    expect((await admin(await loginAs('customer'), 'post', '', { question: 'q', answer: 'a' })).status).toBe(403);
  });

  it('lets the owner create, edit, hide and delete; the public sees published ones in order', async () => {
    const owner = await loginAs('owner');
    const first = (await admin(owner, 'post', '', { question: 'Do you deliver?', answer: 'No, pickup only.' })).body.data;
    const second = (await admin(owner, 'post', '', { question: 'Open late?', answer: 'Until midnight.' })).body.data;
    expect(second.sortOrder).toBe(first.sortOrder + 1);
    expect((await admin(owner, 'post', '', { question: '', answer: 'x' })).status).toBe(400);

    let list = await request(app).get('/api/v1/faqs');
    expect(list.body.data.map((f) => f.question)).toEqual(['Do you deliver?', 'Open late?']);
    expect(list.body.data[0]).not.toHaveProperty('isPublished');

    await admin(owner, 'patch', `/${first.id}`, { answer: 'Pickup only, sorry.', sortOrder: 5 });
    await admin(owner, 'patch', `/${second.id}`, { isPublished: false });
    list = await request(app).get('/api/v1/faqs');
    expect(list.body.data).toEqual([expect.objectContaining({ id: first.id, answer: 'Pickup only, sorry.' })]);
    expect((await admin(owner, 'get')).body.data).toHaveLength(2);
    expect((await admin(owner, 'patch', `/${first.id}`, {})).status).toBe(400);

    expect((await admin(owner, 'delete', `/${first.id}`)).status).toBe(200);
    expect((await admin(owner, 'delete', `/${first.id}`)).status).toBe(404);
    expect((await request(app).get('/api/v1/faqs')).body.data).toEqual([]);
    expect(await db('audit_logs').whereIn('action', ['faq.create', 'faq.update', 'faq.delete'])).toHaveLength(5);
  });
});
