import { readFileSync } from 'node:fs';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { hashPassword } from '../src/utils/passwords.js';

// Finds every route the API really registers (not only the documented ones) and checks who may call it:
//  1. without a login, every route answers 401 unless it is on the short public list below;
//  2. every /owner/... route refuses staff and customers with 403.
// A new route that forgets its login check therefore fails this test.
const PUBLIC = new Set([
  'GET /health', 'GET /business', 'GET /menu/categories', 'GET /menu/products', 'GET /menu/products/:id', 'GET /rewards', 'GET /promotions',
  'GET /faqs', 'GET /service-points/:token', 'GET /announcements', 'GET /announcements/:id', 'GET /reviews', 'GET /reviews/products/:productId',
  'POST /orders/quote', // optional login (guests may price a cart)
  'POST /orders/guest', // a QR-code guest with no account
  // The secret order token in the address is the guest's proof.
  'GET /orders/guest/:token', 'POST /payments/guest/:token/online', 'POST /payments/guest/:token/online/check',
  'POST /auth/register', 'POST /auth/verify-email', 'POST /auth/resend-verification', 'POST /auth/login', 'POST /auth/refresh',
  'POST /auth/logout', 'POST /auth/forgot-password', 'POST /auth/reset-password', 'POST /auth/cancel-deletion',
  'POST /payments/webhooks/xendit', // checked by its own secret token, tested in payments-online.test.js
]);

const spec = JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8'));
const records = [];
let rootRouter;
let app;
let db;
const tokens = {};
const PASSWORD = 'kape-at-tinapay';

beforeAll(async () => {
  // Record routes as they are registered, before the application code builds its routers.
  let proto = Object.getPrototypeOf(express.Router());
  while (!Object.hasOwn(proto, 'get')) proto = Object.getPrototypeOf(proto);
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = proto[method];
    proto[method] = function recorded(path, ...handlers) {
      records.push({ router: this, method: method.toUpperCase(), path });
      return original.call(this, path, ...handlers);
    };
  }
  const originalUse = proto.use;
  proto.use = function recorded(...args) {
    if (typeof args[0] === 'string' && typeof args[1]?.handle === 'function' || (typeof args[0] === 'string' && Array.isArray(args[1]?.stack))) {
      records.push({ router: this, mount: args[0], child: args[1] });
    }
    return originalUse.apply(this, args);
  };

  const { createDatabase } = await import('../src/config/database.js');
  const { createApp } = await import('../src/app.js');
  const { createApiRouter } = await import('../src/routes.js');
  db = createDatabase();
  rootRouter = createApiRouter({ db, mailer: { async send() {} }, xendit: { webhookToken: 'x' } });
  app = createApp({ db, mailer: { async send() {} } });

  await db('audit_logs').del();
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  const hash = await hashPassword(PASSWORD);
  for (const role of ['staff', 'customer']) {
    const roleRow = await db('roles').where({ code: role }).first('id');
    const [id] = await db('users').insert({ role_id: roleRow.id, full_name: role, email: `${role}@example.com`, password_hash: hash, email_verified_at: new Date() });
    if (role === 'customer') await db('customer_profiles').insert({ user_id: id });
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${role}@example.com`, password: PASSWORD });
    tokens[role] = res.body.data.accessToken;
  }
});

afterAll(async () => {
  await db('refresh_tokens').del();
  await db('customer_profiles').del();
  await db('users').del();
  await db.destroy();
});

function allRoutes(router = rootRouter, prefix = '') {
  const own = records.filter((r) => r.router === router);
  return [
    ...own.filter((r) => r.method).map((r) => ({ method: r.method, path: `${prefix}${r.path === '/' ? '' : r.path}` || '/' })),
    ...own.filter((r) => r.child).flatMap((r) => allRoutes(r.child, `${prefix}${r.mount}`)),
  ];
}
const concrete = (path) => path.replace(/:\w+/g, '1');

describe('route protection', () => {
  it('finds the routes', () => {
    const routes = allRoutes();
    expect(routes.length).toBeGreaterThan(120);
    expect(routes).toContainEqual({ method: 'POST', path: '/auth/login' });
    expect(routes).toContainEqual({ method: 'GET', path: '/owner/customers/:id' });
  });

  it('answers 401 without a login on every route except the public list', async () => {
    const open = [];
    for (const { method, path } of allRoutes()) {
      if (PUBLIC.has(`${method} ${path}`)) continue;
      const res = await request(app)[method.toLowerCase()](`/api/v1${concrete(path)}`).send({});
      if (res.status !== 401) open.push(`${method} ${path} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  });

  it('refuses staff and customers on every /owner route', async () => {
    const wrong = [];
    for (const { method, path } of allRoutes().filter((r) => r.path.startsWith('/owner/'))) {
      for (const role of ['staff', 'customer']) {
        const res = await request(app)[method.toLowerCase()](`/api/v1${concrete(path)}`).set('Authorization', `Bearer ${tokens[role]}`).send({});
        if (res.status !== 403) wrong.push(`${role} ${method} ${path} -> ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('keeps the public list honest: each listed route exists', () => {
    const routes = new Set(allRoutes().map((r) => `${r.method} ${r.path}`));
    const missing = [...PUBLIC].filter((entry) => !routes.has(entry));
    expect(missing).toEqual([]);
  });

  it('documents every route in docs/openapi.json, and documents no route that does not exist', () => {
    const real = new Set(allRoutes().map((r) => `${r.method} ${r.path.replace(/:(\w+)/g, '{$1}')}`));
    const documented = new Set(Object.entries(spec.paths).flatMap(([path, ops]) => Object.keys(ops)
      .filter((key) => ['get', 'post', 'put', 'patch', 'delete'].includes(key)).map((method) => `${method.toUpperCase()} ${path}`)));
    expect([...real].filter((route) => !documented.has(route))).toEqual([]);
    expect([...documented].filter((route) => !real.has(route))).toEqual([]);
  });
});
