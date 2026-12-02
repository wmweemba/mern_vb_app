const express = require('express');
const request = require('supertest');
const { applySecurity } = require('../utils/securityMiddleware');
const { getAllowedOrigins } = require('../utils/corsOptions');

const buildApp = (env) => {
  const app = express();
  applySecurity(app, env);
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  return app;
};

const prod = { NODE_ENV: 'production', FRONTEND_URL: 'https://chama360.nxhub.online', CORS_ORIGINS: ' https://demo.example.com , ,https://b.example.com' };

describe('CORS allowlist', () => {
  it('allows FRONTEND_URL', async () => {
    const res = await request(buildApp(prod)).get('/api/health').set('Origin', 'https://chama360.nxhub.online');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://chama360.nxhub.online');
  });

  it('allows trimmed CORS_ORIGINS entries and drops empties', async () => {
    const res = await request(buildApp(prod)).get('/api/health').set('Origin', 'https://demo.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://demo.example.com');
    expect(getAllowedOrigins(prod).has('')).toBe(false);
  });

  it('gives a disallowed origin no CORS headers and no 500', async () => {
    const res = await request(buildApp(prod)).get('/api/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a disallowed preflight without a 500 or CORS headers', async () => {
    const res = await request(buildApp(prod)).options('/api/health')
      .set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(res.status).toBeLessThan(500);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets requests with no Origin through', async () => {
    const res = await request(buildApp(prod)).get('/api/health');
    expect(res.status).toBe(200);
  });

  it('allows localhost dev origins only outside production', async () => {
    expect(getAllowedOrigins(prod).has('http://localhost:5173')).toBe(false);
    const dev = { NODE_ENV: 'development', FRONTEND_URL: 'http://localhost:5173' };
    const res = await request(buildApp(dev)).get('/api/health').set('Origin', 'http://127.0.0.1:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:5173');
  });

  it('allows preflight with Authorization header', async () => {
    const res = await request(buildApp(prod)).options('/api/health')
      .set('Origin', 'https://chama360.nxhub.online')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-headers']).toMatch(/Authorization/);
  });
});

describe('Security headers', () => {
  it('removes x-powered-by and sets helmet headers', async () => {
    const res = await request(buildApp(prod)).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
  });
});
