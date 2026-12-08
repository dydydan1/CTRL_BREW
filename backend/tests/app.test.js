import { afterAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';
import { validate } from '../src/middleware/validate.js';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler.js';
import { AppError } from '../src/utils/AppError.js';


const db = createDatabase();
const app = createApp({ db });

afterAll(() => db.destroy());

describe('API conventions', () => {
  it('returns the error envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('serves no unversioned API routes', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(404);
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects bodies over 100kb with 413', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ text: 'x'.repeat(110 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('echoes a safe incoming request id and replaces an unsafe one', async () => {
    const safe = await request(app).get('/api/v1/health').set('X-Request-Id', 'abc-123');
    expect(safe.headers['x-request-id']).toBe('abc-123');

    const unsafe = await request(app).get('/api/v1/health').set('X-Request-Id', 'bad id<script>');
    expect(unsafe.headers['x-request-id']).not.toBe('bad id<script>');
  });
});

describe('security middleware', () => {
  it('sets security headers and hides X-Powered-By', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('allows listed browser origins only', async () => {
    const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const blocked = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('applies rate limit headers to API routes', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });
});

describe('validate middleware', () => {
  const testApp = express();
  testApp.use(express.json());
  testApp.post(
    '/items/:id',
    validate({
      params: z.object({ id: z.coerce.number().int().positive() }),
      body: z.object({ name: z.string().trim().min(1), quantity: z.number().int().min(1) }),
    }),
    (req, res) => res.json({ data: req.validated }),
  );
  testApp.get('/boom', () => {
    throw new Error('database password is hunter2');
  });
  testApp.get('/known', () => {
    throw new AppError(409, 'CONFLICT', 'Already exists.');
  });
  testApp.use(notFoundHandler);
  testApp.use(errorHandler);

  it('passes parsed values through on success', async () => {
    const res = await request(testApp).post('/items/7').send({ name: '  Latte ', quantity: 2 });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ params: { id: 7 }, body: { name: 'Latte', quantity: 2 } });
  });

  it('reports every invalid field with its location', async () => {
    const res = await request(testApp).post('/items/abc').send({ name: '', quantity: 0 });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const locations = res.body.error.details.map((d) => `${d.location}.${d.path}`).sort();
    expect(locations).toEqual(['body.name', 'body.quantity', 'params.id']);
  });

  it('hides internal error messages from clients', async () => {
    const res = await request(testApp).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('returns AppError status and code as given', async () => {
    const res = await request(testApp).get('/known');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLICT', message: 'Already exists.' });
  });
});
