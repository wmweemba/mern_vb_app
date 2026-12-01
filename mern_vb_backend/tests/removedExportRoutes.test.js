// The backend export routes were removed. GET /api/transactions/export now matches
// /:userId, so a signed-in request must get a 404, never a cast-error 500.
const request = require('supertest');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('../middleware/auth', () => ({
  verifyToken: (req, res, next) => { req.user = { role: 'admin' }; next(); },
  requireRole: () => (req, res, next) => next(),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => { req.groupScope = { groupId: '000000000000000000000001' }; next(); },
}));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));

const app = express();
app.use('/api/loans', require('../routes/loans'));
app.use('/api/savings', require('../routes/savings'));
app.use('/api/transactions', require('../routes/transactions'));

let mongo;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('removed export routes', () => {
  it.each([
    '/api/loans/export',
    '/api/loans/export/pdf',
    '/api/savings/export',
    '/api/transactions/export',
  ])('GET %s returns 404', async (path) => {
    const res = await request(app).get(path);
    expect(res.statusCode).toBe(404);
  });

  it('GET /api/transactions/:userId still works for a valid id', async () => {
    const res = await request(app).get('/api/transactions/000000000000000000000002');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });
});
