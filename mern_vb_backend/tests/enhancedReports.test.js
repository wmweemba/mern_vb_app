/**
 * Enhanced reports endpoint (docs/build/reports-page-rebuild/plan.md, U2).
 * Mounts the controller directly behind a stub scope middleware.
 */
jest.setTimeout(120000);

const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');

const GROUP_A = new mongoose.Types.ObjectId();
const GROUP_B = new mongoose.Types.ObjectId();

let mongoServer;
let app;
let member;
const Loan = () => require('../models/Loans');
const Saving = () => require('../models/Savings');
const Transaction = () => require('../models/Transaction');
const GroupMember = () => require('../models/GroupMember');
const rm = require('../utils/strategies/loanAccrual/revolvingMonthly');

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const { generateEnhancedReport } = require('../controllers/enhancedReportsController');
  app = express();
  app.get('/enhanced', (req, res, next) => {
    req.groupId = GROUP_A;
    req.groupScope = { groupId: GROUP_A };
    req.role = req.headers['x-role'] || 'member';
    next();
  }, generateEnhancedReport);
  member = await GroupMember().collection.insertOne({ name: 'Maluba Siakapa', groupId: GROUP_A });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Loan().collection.deleteMany({});
  await Saving().collection.deleteMany({});
  await Transaction().collection.deleteMany({});
});

const uid = () => member.insertedId;

function revolvingDoc(extra = {}) {
  const fields = rm.onDisburse(null, 3500, { date: new Date('2026-06-30T08:00:00Z') });
  const loan = { ...fields, principalBalance: 3500, interestOutstanding: 0 };
  rm.applyPayment(loan, 900, { toInterest: 0, toPrincipal: 900 }, { date: new Date('2026-11-05T08:00:00Z') });
  return { userId: uid(), groupId: GROUP_A, amount: 3500, fullyPaid: false, createdAt: new Date('2026-06-30'), ...loan, ...extra };
}

describe('GET /enhanced', () => {
  test('loans: revolving shows true balance, scheduled uses installments', async () => {
    await Loan().collection.insertMany([
      revolvingDoc(),
      {
        userId: uid(), groupId: GROUP_A, accrualMode: 'scheduled', amount: 1000, fullyPaid: false, createdAt: new Date(),
        installments: [{ month: 1, principal: 500, interest: 50, total: 550, paid: true, paidAmount: 550 },
          { month: 2, principal: 500, interest: 50, total: 550, paid: false, paidAmount: 0 }],
      },
    ]);
    const res = await request(app).get('/enhanced?reportType=loans&cycleType=current');
    expect(res.status).toBe(200);
    const rev = res.body.rows.find(r => r.mode === 'revolving');
    const sch = res.body.rows.find(r => r.mode === 'scheduled');
    expect(rev).toMatchObject({ principalBalance: 2600, principalPaid: 900 });
    expect(sch).toMatchObject({ principalBalance: 500, interestPaid: 50 });
    expect(res.body.data).toBeUndefined();
  });

  test('historical cycle returns only that cycle (regression for the $or bug)', async () => {
    await Loan().collection.insertMany([
      revolvingDoc({ archived: true, cycleNumber: 1 }),
      revolvingDoc({ archived: true, cycleNumber: 2 }),
      revolvingDoc(),
    ]);
    const res = await request(app).get('/enhanced?reportType=loans&cycleType=historical&cycleNumber=1');
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    const bad = await request(app).get('/enhanced?reportType=loans&cycleType=historical&cycleNumber=abc');
    expect(bad.status).toBe(400);
  });

  test("another group's data never appears; member role gets 200", async () => {
    await Loan().collection.insertMany([revolvingDoc({ groupId: GROUP_B }), revolvingDoc()]);
    const res = await request(app).get('/enhanced?reportType=loans&cycleType=current').set('x-role', 'member');
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
  });

  test('transactions: unknown type is 400, known type filters', async () => {
    await Transaction().collection.insertMany([
      { userId: uid(), groupId: GROUP_A, type: 'loan_payment', amount: 350, createdAt: new Date() },
      { userId: uid(), groupId: GROUP_A, type: 'saving', amount: 100, createdAt: new Date() },
    ]);
    expect((await request(app).get('/enhanced?reportType=transactions&cycleType=current&type=bogus')).status).toBe(400);
    const res = await request(app).get('/enhanced?reportType=transactions&cycleType=current&type=loan_payment');
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.types).toHaveLength(2);
  });

  test('savings excludes cancelled', async () => {
    await Saving().collection.insertMany([
      { userId: uid(), groupId: GROUP_A, amount: 100, month: 'Jan', date: new Date() },
      { userId: uid(), groupId: GROUP_A, amount: 500, month: 'Feb', date: new Date(), cancelled: true },
    ]);
    const res = await request(app).get('/enhanced?reportType=savings&cycleType=current');
    expect(res.body.summary.totalSaved).toBe(100);
    expect(res.body.lines).toHaveLength(1);
  });
});
