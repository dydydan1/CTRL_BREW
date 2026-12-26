import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createDatabase } from '../src/config/database.js';
import { createApp } from '../src/app.js';

const db = createDatabase();
const app = createApp({ db, mailer: { async send() {} } });
afterAll(() => db.destroy());

describe('web app files', () => {
  it('serves the page, styles, scripts and the font', async () => {
    const page = await request(app).get('/');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/html/);
    expect(page.text).toContain('/js/main.js');
    for (const file of ['/css/tokens.css', '/js/main.js', '/js/react/ordering.js', '/js/views/product-sheet.js', '/fonts/inter-latin-wght-normal.woff2']) {
      expect((await request(app).get(file)).status).toBe(200);
    }
  });

  it('only tokens.css defines colours, so the palette stays the single source', () => {
    for (const file of ['base.css', 'components.css']) {
      const css = readFileSync(new URL(`../../frontend/css/${file}`, import.meta.url), 'utf8');
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
    const tokens = readFileSync(new URL('../../frontend/css/tokens.css', import.meta.url), 'utf8');
    for (const hex of ['#f5f7f4', '#dae1d9', '#bfcbbd', '#a4b5a2', '#89a086', '#6f8a6b', '#576e54', '#3f503e', '#293328', '#111610']) expect(tokens).toContain(hex);
  });

  it('has no inline script and a same-origin script policy', async () => {
    const page = (await request(app).get('/')).text;
    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)/);
    const csp = (await request(app).get('/')).headers['content-security-policy'];
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('img-src');
  });

  it('keeps the API answering with JSON, including for unknown paths', async () => {
    const health = await request(app).get('/api/v1/health');
    expect(health.status).toBe(200);
    const missing = await request(app).get('/api/v1/nothing-here');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBeDefined();
    const wrongMethod = await request(app).post('/css/tokens.css');
    expect(wrongMethod.status).toBe(404);
  });
});
