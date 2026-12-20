import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { rm } from 'node:fs/promises';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]);

async function loginAs(role) {
  const roleRow = await db('roles').where({ code: role }).first('id');
  await db('users').insert({ role_id: roleRow.id, full_name: role, email: `${role}@example.com`, password_hash: await hashPassword(PASSWORD), email_verified_at: new Date() });
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
  return { Authorization: `Bearer ${res.body.data.accessToken}` };
}
async function clean() {
  await db('audit_logs').del();
  await db('products').del();
  await db('categories').del();
  await db('refresh_tokens').del();
  await db('users').del();
}
beforeEach(clean);
afterAll(async () => { await clean(); await db.destroy(); await rm('/tmp/ctrl-brew-test-uploads', { recursive: true, force: true }); });

const upload = (headers, type, body) => request(app).post('/api/v1/owner/uploads').set(headers).set('Content-Type', type).send(body);

describe('photo uploads', () => {
  it('saves a JPEG, PNG or WebP and serves it back with nosniff', async () => {
    const owner = await loginAs('owner');
    for (const [type, body, ext] of [['image/png', PNG, 'png'], ['image/jpeg', JPG, 'jpg'], ['image/webp', WEBP, 'webp']]) {
      const res = await upload(owner, type, body);
      expect(res.status).toBe(201);
      expect(res.body.data.url).toMatch(new RegExp(`^/uploads/[0-9a-f-]{36}\\.${ext}$`));
      const file = await request(app).get(res.body.data.url);
      expect(file.status).toBe(200);
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.body.equals(body)).toBe(true);
    }
  });

  it('refuses a file whose bytes are not an image, whatever it claims', async () => {
    const owner = await loginAs('owner');
    const res = await upload(owner, 'image/png', Buffer.from('<script>alert(1)</script>'));
    expect(res.status).toBe(415);
  });

  it('refuses other content types and files over 2 MB', async () => {
    const owner = await loginAs('owner');
    expect((await upload(owner, 'image/svg+xml', Buffer.from('<svg/>'))).status).toBe(415);
    expect((await upload(owner, 'image/png', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]))).status).toBe(413);
  });

  it('is for the owner only', async () => {
    expect((await request(app).post('/api/v1/owner/uploads').set('Content-Type', 'image/png').send(PNG)).status).toBe(401);
    expect((await upload(await loginAs('customer'), 'image/png', PNG)).status).toBe(403);
  });

  it('lets a product use an uploaded photo, but not an arbitrary path', async () => {
    const owner = await loginAs('owner');
    const { body } = await upload(owner, 'image/png', PNG);
    const category = { body: { data: { id: (await db('categories').insert({ name: 'Coffee' }))[0] } } };
    const make = (imageUrl) => request(app).post('/api/v1/catalog/products').set(owner).send({ categoryId: category.body.data.id, name: `P${Math.random()}`, basePriceCentavos: 12000, imageUrl });
    expect((await make(body.data.url)).status).toBe(201);
    expect((await make('/uploads/../../etc/passwd')).status).toBe(400);
    expect((await make('/uploads/x.png')).status).toBe(400);
  });
});
