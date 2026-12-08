import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';

const spec = JSON.parse(readFileSync(new URL('../docs/openapi.json', import.meta.url), 'utf8'));
const db = createDatabase();
const app = createApp({ db });

afterAll(() => db.destroy());

// Follows a local "#/components/..." reference.
function resolve(node) {
  if (!node?.$ref) return node;
  return node.$ref.slice(2).split('/').reduce((value, key) => value[key], spec);
}

// Checks that every required field in the schema is present, at any depth.
function missingRequired(schema, value, path = '') {
  const resolved = resolve(schema);
  if (resolved.type !== 'object' || typeof value !== 'object' || value === null) return [];
  return (resolved.required ?? []).flatMap((key) => (key in value
    ? missingRequired(resolved.properties[key], value[key], `${path}${key}.`)
    : [`${path}${key}`]));
}

describe('OpenAPI document', () => {
  it('is OpenAPI 3.1 with the /api/v1 server', () => {
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.servers[0].url).toMatch(/\/api\/v1$/);
  });

  it('has no broken $ref links', () => {
    const refs = JSON.stringify(spec).match(/"\$ref":"[^"]+"/g) ?? [];
    for (const ref of refs) {
      const target = resolve({ $ref: ref.slice(8, -1) });
      expect(target, ref).toBeDefined();
    }
  });

  it('documents a GET /health whose live response matches the schema', async () => {
    const operation = spec.paths['/health'].get;
    const res = await request(app).get('/api/v1/health');

    const documented = operation.responses[String(res.status)];
    expect(documented, `status ${res.status} is not documented`).toBeDefined();
    const schema = resolve(documented).content['application/json'].schema;
    expect(missingRequired(schema, res.body)).toEqual([]);
  });

  it('documents the response of a successful registration', async () => {
    await db('verification_codes').del();
    await db('customer_profiles').del();
    await db('users').del();
    const res = await request(createApp({ db, mailer: { async send() {} } }))
      .post('/api/v1/auth/register')
      .send(spec.paths['/auth/register'].post.requestBody.content['application/json'].example);

    expect(res.status).toBe(201);
    const schema = resolve(spec.paths['/auth/register'].post.responses['201']).content['application/json'].schema;
    expect(missingRequired(schema, res.body)).toEqual([]);
    await db('verification_codes').del();
    await db('customer_profiles').del();
    await db('users').del();
  });

  it('describes the error envelope the API actually returns', async () => {
    const res = await request(app).get('/api/v1/not-a-route');
    expect(missingRequired(spec.components.schemas.Error, res.body)).toEqual([]);
  });
});
