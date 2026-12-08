import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';


const db = createDatabase();
const app = createApp({ db });

afterAll(() => db.destroy());

describe('GET /api/v1/health', () => {
  it('returns 200 with the database up', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ok', database: 'up' });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
    expect(new Date(res.body.data.timestamp).toISOString()).toBe(res.body.data.timestamp);
  });

  it('returns 503 when the database is unreachable', async () => {
    const deadDb = createDatabase({ port: 1, connectTimeout: 500 });
    const res = await request(createApp({ db: deadDb })).get('/api/v1/health');
    await deadDb.destroy();

    expect(res.status).toBe(503);
    expect(res.body.data).toMatchObject({ status: 'unavailable', database: 'down' });
  });
});

describe('database connection', () => {
  it('uses UTC for the session time zone', async () => {
    const [rows] = await db.raw('SELECT @@session.time_zone AS tz');
    expect(rows[0].tz).toBe('+00:00');
  });

  it('uses utf8mb4 so Filipino text and emoji round-trip', async () => {
    const [rows] = await db.raw('SELECT ? AS value', ['Salamat po ☕ ñ']);
    expect(rows[0].value).toBe('Salamat po ☕ ñ');
  });
});
