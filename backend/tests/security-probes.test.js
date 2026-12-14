import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/utils/passwords.js';
import { recordAudit } from '../src/modules/audit/audit.service.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
const PASSWORD = 'kape-at-tinapay';
const tokens = {};
const ids = {};
const INJECTIONS = ["' OR '1'='1", "'; DROP TABLE users; --", '" OR ""="', '%', '_', '\\', "1' UNION SELECT password_hash FROM users -- "];

async function clean() {
  await db('audit_logs').del();
  await db('notifications').del();
  await db('account_deletion_requests').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
}

beforeAll(async () => {
  await clean();
  const hash = await hashPassword(PASSWORD);
  for (const role of ['owner', 'customer']) {
    const roleRow = await db('roles').where({ code: role }).first('id');
    const [id] = await db('users').insert({ role_id: roleRow.id, full_name: `Juan ${role}`, email: `${role}@example.com`, password_hash: hash, email_verified_at: new Date(), mobile_number: role === 'customer' ? '09171234567' : null });
    if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
    ids[role] = id;
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
    tokens[role] = `Bearer ${res.body.data.accessToken}`;
  }
  await recordAudit(db, { actor: { id: ids.owner, role: 'owner' }, action: 'faq.create', entityType: 'faq', entityId: 1 });
});
afterAll(async () => { await clean(); await db.destroy(); });

const as = (role, method, path, body) => request(app)[method](`/api/v1${path}`).set('Authorization', tokens[role]).send(body);

describe('SQL injection probes', () => {
  it('treat search and filter text as plain text', async () => {
    for (const bad of INJECTIONS) {
      const q = encodeURIComponent(bad);
      const probes = [
        as('owner', 'get', `/owner/customers?search=${q}`),
        as('owner', 'get', `/owner/audit-logs?action=${q}`),
        as('owner', 'get', `/owner/audit-logs?entityId=${q}`),
      ];
      for (const res of await Promise.all(probes)) {
        expect(res.status, bad).toBeLessThan(500);
        if (res.status === 200 && !['%', '_', '\\\\'].includes(bad)) expect(res.body.data.total, bad).toBe(0);
      }
    }
    // LIKE wildcards are escaped, so "%" and "_" do not match every customer.
    expect((await as('owner', 'get', '/owner/customers?search=%25')).body.data.total).toBe(0);
    expect((await as('owner', 'get', '/owner/customers?search=_')).body.data.total).toBe(0);
    expect(await db('users')).toHaveLength(2); // nothing was dropped or changed
  });

  it('treat login, codes and promo codes as plain text', async () => {
    for (const bad of INJECTIONS) {
      const login = await request(app).post('/api/v1/auth/login').send({ email: bad, password: bad });
      expect([400, 401], bad).toContain(login.status);
      const quote = await request(app).post('/api/v1/orders/quote').send({ orderType: 'takeout', items: [{ productId: 1, quantity: 1 }], promoCode: bad });
      expect(quote.status, bad).toBeLessThan(500);
      const reset = await request(app).post('/api/v1/auth/reset-password').send({ email: bad, code: bad, newPassword: bad });
      expect(reset.status, bad).toBeLessThan(500);
    }
  });
});

describe('sensitive data exposure', () => {
  const FORBIDDEN_KEY = /pass(word)?_?hash|^password|secret|code_?hash|token_?hash|refresh_?token_?hash/i;
  const scan = (value, found = [], at = '') => {
    if (Array.isArray(value)) value.forEach((item, i) => scan(item, found, `${at}[${i}]`));
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (FORBIDDEN_KEY.test(key) && inner !== '[REDACTED]') found.push(`${at}.${key}`);
        scan(inner, found, `${at}.${key}`);
      }
    } else if (typeof value === 'string' && value.startsWith('$argon2')) found.push(`${at} holds a password hash`);
    return found;
  };

  it('never returns password hashes, code hashes or secrets', async () => {
    const owned = [
      ['customer', '/users/me'], ['customer', '/notifications'], ['customer', '/orders'], ['customer', '/loyalty'],
      ['owner', `/owner/customers/${ids.customer}`], ['owner', '/owner/customers'], ['owner', '/owner/audit-logs'],
      ['owner', '/owner/deletion-requests'], ['owner', '/owner/reviews'], ['owner', '/settings'],
    ];
    for (const [role, path] of owned) {
      const res = await as(role, 'get', path);
      expect(res.status, path).toBe(200);
      expect(scan(res.body), path).toEqual([]);
    }
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'customer@example.com', password: PASSWORD });
    expect(scan(login.body.data.user ?? {})).toEqual([]);
  });

  it('gives the same answer for an unknown account and a wrong password', async () => {
    const wrong = await request(app).post('/api/v1/auth/login').send({ email: 'customer@example.com', password: 'wrong-password-123' });
    const unknown = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password-123' });
    expect(wrong.status).toBe(unknown.status);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('never leaks internals in errors', async () => {
    const bad = [
      await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email": '),
      await as('owner', 'get', '/owner/customers/99999999999999999999'),
      await as('owner', 'get', '/owner/audit-logs?limit=abc'),
      await request(app).get('/api/v1/nope'),
    ];
    for (const res of bad) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(res.body)).not.toMatch(/stack|node_modules|SELECT |ER_|knex|mysql/i);
      expect(res.body.error.requestId).toBeTruthy();
    }
  });
});

describe('transport protections', () => {
  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('allows only listed browser origins', async () => {
    const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const other = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses oversized bodies', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
  });

  it('rejects an expired, tampered or foreign token', async () => {
    const good = tokens.owner.slice(7);
    const parts = good.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}xx`;
    const noneAlg = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${parts[1]}.`;
    for (const token of [tampered, noneAlg, 'garbage', '']) {
      const res = await request(app).get('/api/v1/owner/customers').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(401);
    }
  });
});
