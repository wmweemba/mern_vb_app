/**
 * Phase B (docs/plan_kamesha_demo.md): optional `receivedAt` on savings, loan
 * repayments (scheduled + revolving), installment repay and fine payments.
 *
 *  - Lusaka (UTC+2) conversion, invalid and future rejection (parser)
 *  - unset when the client sends nothing
 *  - several partial payments each keep their own arrival time
 *  - reversal clears the installment's payments; revolving reversal leaves the
 *    original entry's receivedAt intact and negated entries carry none
 *  - receivedAt does not change `date`, month, cycle or balances
 */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => ((req.headers?.authorization || '').startsWith('Bearer valid-admin-token') ? { userId: 'user_admin' } : {}),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    if ((req.headers?.authorization || '').startsWith('Bearer valid-admin-token')) {
      req.groupId = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
      req.memberId = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
      req.groupScope = { groupId: req.groupId };
      req.role = 'admin';
      req.user = { id: req.memberId, role: 'admin', groupId: req.groupId };
      req.isSuperAdmin = false;
      return next();
    }
    return res.status(401).json({ error: 'Unauthenticated' });
  },
}));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));

jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const { parseReceivedAt } = require('../utils/receivedAt');

describe('parseReceivedAt', () => {
  const now = new Date('2026-11-20T12:00:00Z');

  test('naive time is read as Africa/Lusaka (UTC+2)', () => {
    expect(parseReceivedAt('2026-11-14T05:24', now).toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(parseReceivedAt('2026-11-13T23:59', now).toISOString()).toBe('2026-11-13T21:59:00.000Z');
    expect(parseReceivedAt('2026-11-14 14:00:00', now).toISOString()).toBe('2026-11-14T12:00:00.000Z');
  });

  test('result does not depend on the process timezone', () => {
    const prev = process.env.TZ;
    try {
      for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
        process.env.TZ = tz;
        expect(parseReceivedAt('2026-11-14T05:24', now).toISOString()).toBe('2026-11-14T03:24:00.000Z');
      }
    } finally {
      if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
    }
  });

  test('an explicit offset or Z is honoured as that instant', () => {
    expect(parseReceivedAt('2026-11-14T03:24:00Z', now).toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(parseReceivedAt('2026-11-14T05:24:00+02:00', now).toISOString()).toBe('2026-11-14T03:24:00.000Z');
  });

  test('absent input returns undefined', () => {
    expect(parseReceivedAt(undefined, now)).toBeUndefined();
    expect(parseReceivedAt(null, now)).toBeUndefined();
    expect(parseReceivedAt('', now)).toBeUndefined();
  });

  test.each(['garbage', '2026-13-01T10:00', '2026-02-30T10:00', '2026-11-14T25:00', 12345, {}])(
    'rejects invalid value %p', (v) => {
      expect(() => parseReceivedAt(v, now)).toThrow('Invalid received date/time');
    });

  test('rejects future times (Lusaka wall time), allows now', () => {
    // now = 14:00 Lusaka on 20 Nov
    expect(() => parseReceivedAt('2026-11-20T14:30', now)).toThrow('future');
    expect(() => parseReceivedAt('2026-12-01T10:00', now)).toThrow('future');
    expect(parseReceivedAt('2026-11-20T14:00', now)).toBeInstanceOf(Date);
  });
});

let mongoServer;
let app;
const GROUP_A = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const ADMIN_ID = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const M = {
  GroupMember: () => require('../models/GroupMember'),
  Loan: () => require('../models/Loans'),
  Fine: () => require('../models/Fine'),
  Saving: () => require('../models/Savings'),
  BankBalance: () => require('../models/BankBalance'),
  GroupSettings: () => require('../models/GroupSettings'),
  Transaction: () => require('../models/Transaction'),
};
const AUTH = 'Bearer valid-admin-token';

beforeAll(async () => {
  mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongoServer.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/payments', require('../routes/payment'));
  app.use('/api/savings', require('../routes/savings'));
  app.use('/api/loans', require('../routes/loans'));
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});
afterEach(async () => {
  for (const key in mongoose.connection.collections) await mongoose.connection.collections[key].deleteMany({});
});

async function seedBase() {
  await M.GroupMember().create({ _id: ADMIN_ID, clerkUserId: 'user_admin', groupId: GROUP_A, role: 'admin', name: 'Alice Banda', active: true, deletedAt: null });
  await M.BankBalance().create({ groupId: GROUP_A, balance: 0 });
  await M.GroupSettings().create({
    groupId: GROUP_A, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    savingsInterestRate: 10, minimumSavingsMonth1: 0, minimumSavingsMonthly: 0, maximumSavingsFirst3Months: 999999,
    savingsShortfallFine: 0, profitSharingMethod: 'proportional', lateFineType: 'fixed',
  });
}
const seedLoan = (o = {}) => M.Loan().create({
  userId: ADMIN_ID, groupId: GROUP_A, amount: 10000, durationMonths: 4, interestRate: 10, interestMethod: 'reducing',
  installments: [
    { month: 1, principal: 2500, interest: 1000, total: 3500 },
    { month: 2, principal: 2500, interest: 750, total: 3250 },
  ], ...o,
});
const repay = (body) => request(app).post('/api/payments/repayment').set('Authorization', AUTH).send({ username: 'Alice Banda', ...body });

describe('savings receivedAt', () => {
  test('stored in UTC from Lusaka time; date, month and balance unaffected', async () => {
    await seedBase();
    const res = await request(app).post('/api/savings').set('Authorization', AUTH)
      .send({ username: 'Alice Banda', month: 5, amount: 1000, receivedAt: '2026-11-14T05:24' });
    expect(res.statusCode).toBe(201);
    const s = await M.Saving().findOne({});
    expect(s.receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(s.month).toBe(5);
    expect(Math.abs(Date.now() - s.date.getTime())).toBeLessThan(60000); // date still "now"
    expect((await M.BankBalance().findOne({})).balance).toBe(1000);
    const tx = await M.Transaction().findOne({ type: 'saving' });
    expect(tx.receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
  });

  test('left unset when not sent', async () => {
    await seedBase();
    await request(app).post('/api/savings').set('Authorization', AUTH).send({ username: 'Alice Banda', month: 1, amount: 500 });
    const s = await M.Saving().findOne({});
    expect(s.receivedAt).toBeUndefined();
    expect((await M.Transaction().findOne({})).receivedAt).toBeUndefined();
  });

  test('invalid and future are rejected with nothing written', async () => {
    await seedBase();
    for (const receivedAt of ['nonsense', '2999-01-01T10:00']) {
      const res = await request(app).post('/api/savings').set('Authorization', AUTH)
        .send({ username: 'Alice Banda', month: 1, amount: 500, receivedAt });
      expect(res.statusCode).toBe(400);
    }
    expect(await M.Saving().countDocuments()).toBe(0);
    expect((await M.BankBalance().findOne({})).balance).toBe(0);
  });
});

describe('scheduled loan repayment receivedAt', () => {
  test('several partial payments on one installment each keep their arrival time', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay({ amount: 1000, receivedAt: '2026-11-13T10:00' }).expect(200);
    await repay({ amount: 1500, receivedAt: '2026-11-14T05:24' }).expect(200);
    await repay({ amount: 1000, receivedAt: '2026-11-14T15:30' }).expect(200);

    const l = await M.Loan().findById(loan._id);
    const inst = l.installments[0];
    expect(inst.paid).toBe(true);
    expect(inst.paidAmount).toBe(3500);
    expect(inst.payments.map(p => [p.amount, p.receivedAt.toISOString()])).toEqual([
      [1000, '2026-11-13T08:00:00.000Z'],
      [1500, '2026-11-14T03:24:00.000Z'],
      [1000, '2026-11-14T13:30:00.000Z'],
    ]);
    expect((await M.BankBalance().findOne({})).balance).toBe(3500);
    const txs = await M.Transaction().find({ type: 'loan_payment' }).sort({ createdAt: 1 });
    expect(txs.map(t => t.receivedAt.toISOString())).toEqual([
      '2026-11-13T08:00:00.000Z', '2026-11-14T03:24:00.000Z', '2026-11-14T13:30:00.000Z',
    ]);
  });

  test('an overpayment spanning two installments records a row on each', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay({ amount: 4000, receivedAt: '2026-11-14T05:24' }).expect(200);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].payments.map(p => p.amount)).toEqual([3500]);
    expect(l.installments[1].payments.map(p => p.amount)).toEqual([500]);
    expect(l.installments[1].payments[0].receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
  });

  test('payments without receivedAt leave it unset (readers fall back)', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay({ amount: 1000 }).expect(200);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].payments).toHaveLength(1);
    expect(l.installments[0].payments[0].receivedAt).toBeUndefined();
    expect(l.installments[0].payments[0].recordedAt).toBeInstanceOf(Date);
  });

  test('legacy installments with no payments array still accept payments', async () => {
    await seedBase();
    const loan = await seedLoan();
    await M.Loan().collection.updateOne({ _id: loan._id }, { $unset: { 'installments.0.payments': '' } });
    await repay({ amount: 500, receivedAt: '2026-11-14T05:24' }).expect(200);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].payments).toHaveLength(1);
  });

  test('invalid/future time rejects the whole payment: no balance change, no transaction', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay({ amount: 1000, receivedAt: '2999-01-01T00:00' }).expect(400);
    await repay({ amount: 1000, receivedAt: 'xx' }).expect(400);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].paidAmount).toBe(0);
    expect(await M.Transaction().countDocuments()).toBe(0);
    expect((await M.BankBalance().findOne({})).balance).toBe(0);
  });

  test('reversing a paid installment clears its payments and balance; it can be paid afresh', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay({ amount: 1000, receivedAt: '2026-11-13T10:00' }).expect(200);
    await repay({ amount: 2500, receivedAt: '2026-11-14T05:24' }).expect(200);

    const rev = await request(app).put(`/api/loans/${loan._id}/installments/1/reverse`).set('Authorization', AUTH);
    expect(rev.statusCode).toBe(200);
    // reverseInstallmentPayment responds from inside withTransaction (known latent race,
    // .claude/rules/payments-corrections.md), so wait for the commit before reading.
    let l;
    for (let i = 0; i < 50; i++) {
      l = await M.Loan().findById(loan._id);
      if (l.installments[0].paidAmount === 0) break;
      await new Promise(r => setTimeout(r, 50));
    }
    expect(l.installments[0].paidAmount).toBe(0);
    expect(l.installments[0].paid).toBe(false);
    expect(l.installments[0].payments).toHaveLength(0);
    expect((await M.BankBalance().findOne({})).balance).toBe(0);

    await repay({ amount: 3500, receivedAt: '2026-11-15T09:00' }).expect(200);
    l = await M.Loan().findById(loan._id);
    expect(l.installments[0].payments.map(p => p.receivedAt.toISOString())).toEqual(['2026-11-15T07:00:00.000Z']);
  });
});

describe('revolving loan receivedAt', () => {
  const seedRevolving = () => seedLoan({
    amount: 4200, durationMonths: 1, accrualMode: 'revolving', principalBalance: 4200, interestOutstanding: 0,
    entries: [], installments: [],
  });

  test('payment entries carry receivedAt; shared date invariant holds; reversal keeps original and negated entries have none', async () => {
    await seedBase();
    const loan = await seedRevolving();
    const res = await repay({
      amount: 2420, receivedAt: '2026-11-14T05:24',
      allocation: { toInterest: 220, toPrincipal: 2200 }, chargeInterestShortfall: true,
    });
    expect(res.statusCode).toBe(200);
    let l = await M.Loan().findById(loan._id);
    expect(l.entries).toHaveLength(3);
    for (const e of l.entries) expect(e.receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(new Set(l.entries.map(e => e.date.getTime())).size).toBe(1);
    expect(l.entries[0].date.getTime()).not.toBe(l.entries[0].receivedAt.getTime());

    const principalEntry = l.entries.find(e => e.type === 'principal_payment');
    const rev = await request(app).put(`/api/loans/${loan._id}/entries/${principalEntry._id}/reverse`)
      .set('Authorization', AUTH).send({ cancelReason: 'wrong allocation' });
    expect(rev.statusCode).toBe(200);
    l = await M.Loan().findById(loan._id);
    const originals = l.entries.filter(e => !e.reversalOf);
    const reversals = l.entries.filter(e => e.reversalOf);
    expect(originals.every(e => e.receivedAt && e.reversedAt)).toBe(true);
    expect(reversals).toHaveLength(3);
    expect(reversals.every(e => e.receivedAt === undefined)).toBe(true);
    expect((await M.BankBalance().findOne({})).balance).toBe(0);
  });

  test('no receivedAt → entries have none', async () => {
    await seedBase();
    const loan = await seedRevolving();
    await repay({ amount: 1000, allocation: { toInterest: 0, toPrincipal: 1000 } }).expect(200);
    const l = await M.Loan().findById(loan._id);
    expect(l.entries[0].receivedAt).toBeUndefined();
  });
});

describe('fine payment receivedAt', () => {
  const seedFine = () => M.Fine().create({ userId: ADMIN_ID, groupId: GROUP_A, username: 'Alice Banda', amount: 200, issuedBy: ADMIN_ID });

  test('stored on the fine and its transaction; paidAt unchanged semantics', async () => {
    await seedBase();
    const fine = await seedFine();
    await request(app).post('/api/payments/pay-fine').set('Authorization', AUTH)
      .send({ fineId: fine._id, receivedAt: '2026-11-14T05:34' }).expect(200);
    const f = await M.Fine().findById(fine._id);
    expect(f.paid).toBe(true);
    expect(f.receivedAt.toISOString()).toBe('2026-11-14T03:34:00.000Z');
    expect(Math.abs(Date.now() - f.paidAt.getTime())).toBeLessThan(60000);
    expect((await M.Transaction().findOne({ type: 'fine' })).receivedAt.toISOString()).toBe('2026-11-14T03:34:00.000Z');
    expect((await M.BankBalance().findOne({})).balance).toBe(200);
  });

  test('future time rejected and the fine stays unpaid', async () => {
    await seedBase();
    const fine = await seedFine();
    await request(app).post('/api/payments/pay-fine').set('Authorization', AUTH)
      .send({ fineId: fine._id, receivedAt: '2999-01-01T00:00' }).expect(400);
    expect((await M.Fine().findById(fine._id)).paid).toBe(false);
  });

  test('no receivedAt → unset', async () => {
    await seedBase();
    const fine = await seedFine();
    await request(app).post('/api/payments/pay-fine').set('Authorization', AUTH).send({ fineId: fine._id }).expect(200);
    expect((await M.Fine().findById(fine._id)).receivedAt).toBeUndefined();
  });
});

describe('PUT /api/loans/repay (mark installment paid) receivedAt', () => {
  test('records a payment row with the arrival time; invalid rejected', async () => {
    await seedBase();
    const loan = await seedLoan();
    await request(app).put('/api/loans/repay').set('Authorization', AUTH)
      .send({ username: 'Alice Banda', loanId: loan._id, month: 1, paymentDate: new Date().toISOString(), receivedAt: 'bad' }).expect(400);
    await request(app).put('/api/loans/repay').set('Authorization', AUTH)
      .send({ username: 'Alice Banda', loanId: loan._id, month: 1, paymentDate: new Date().toISOString(), receivedAt: '2026-11-14T05:24' }).expect(200);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].paid).toBe(true);
    expect(l.installments[0].payments).toHaveLength(1);
    expect(l.installments[0].payments[0].receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
  });
});

describe('savings edit: receivedAt correction', () => {
  const edit = (id, body) => request(app).put(`/api/savings/${id}`).set('Authorization', AUTH).send(body);
  const create = async (extra = {}) => {
    await request(app).post('/api/savings').set('Authorization', AUTH)
      .send({ username: 'Alice Banda', month: 5, amount: 1000, ...extra }).expect(201);
    return M.Saving().findOne({});
  };

  test('a saving that has receivedAt: parsed as Lusaka time, Transaction kept in step', async () => {
    await seedBase();
    const s = await create({ receivedAt: '2026-11-14T05:24' });
    await edit(s._id, { receivedAt: '2026-11-14T06:10' }).expect(200);
    expect((await M.Saving().findById(s._id)).receivedAt.toISOString()).toBe('2026-11-14T04:10:00.000Z');
    expect((await M.Transaction().findOne({ type: 'saving' })).receivedAt.toISOString()).toBe('2026-11-14T04:10:00.000Z');
  });

  test('a saving that lacks receivedAt can have one set', async () => {
    await seedBase();
    const s = await create();
    expect(s.receivedAt).toBeUndefined();
    await edit(s._id, { receivedAt: '2026-11-14T05:24' }).expect(200);
    expect((await M.Saving().findById(s._id)).receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect((await M.Transaction().findOne({ type: 'saving' })).receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
  });

  test('future or invalid time is rejected and nothing changes, even with other edits in the body', async () => {
    await seedBase();
    const s = await create({ receivedAt: '2026-11-14T05:24' });
    await edit(s._id, { receivedAt: '2999-01-01T10:00', amount: 5000 }).expect(400);
    await edit(s._id, { receivedAt: 'nonsense' }).expect(400);
    const after = await M.Saving().findById(s._id);
    expect(after.receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(after.amount).toBe(1000);
    expect((await M.BankBalance().findOne({})).balance).toBe(1000);
  });

  test('null (or empty) clears it on the saving and its original transaction', async () => {
    await seedBase();
    const s = await create({ receivedAt: '2026-11-14T05:24' });
    await edit(s._id, { receivedAt: null }).expect(200);
    expect((await M.Saving().findById(s._id)).receivedAt).toBeUndefined();
    expect((await M.Transaction().findOne({ type: 'saving' })).receivedAt).toBeUndefined();
  });

  test('an edit that does not mention receivedAt leaves it alone; an amount change leaves adjustment rows without one', async () => {
    await seedBase();
    const s = await create({ receivedAt: '2026-11-14T05:24' });
    await edit(s._id, { amount: 1500 }).expect(200);
    expect((await M.Saving().findById(s._id)).receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    const txs = await M.Transaction().find({ type: 'saving' }).sort({ _id: 1 });
    expect(txs).toHaveLength(2);
    expect(txs[0].receivedAt).toBeDefined();
    expect(txs[1].receivedAt).toBeUndefined();
    await edit(s._id, { receivedAt: '2026-11-14T07:00' }).expect(200);
    const after = await M.Transaction().find({ type: 'saving' }).sort({ _id: 1 });
    expect(after[0].receivedAt.toISOString()).toBe('2026-11-14T05:00:00.000Z');
    expect(after[1].receivedAt).toBeUndefined();
  });

  test('a backdated saving with no receivedAt stays unset (skipped field)', async () => {
    await seedBase();
    const s = await create({ date: new Date().toISOString() });
    expect(s.receivedAt).toBeUndefined();
  });
});

describe('group settings route is admin-only', () => {
  test('the PUT guard rejects non-admin roles with 403 and lets admin through', async () => {
    const groupSettingsRouter = require('../routes/groupSettings');
    // The route's own role guard (the shared resolveGroup mock always yields an admin).
    const layer = groupSettingsRouter.stack.find(l => l.route && l.route.path === '/' && l.route.methods.put);
    const guard = layer.route.stack.map(h => h.handle).find(h => h.length === 3 && h.toString().includes('insufficient'));
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let called = false;
    guard({ user: { role: 'treasurer' } }, res, () => { called = true; });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(403);
    guard({ user: { role: 'admin' } }, res, () => { called = true; });
    expect(called).toBe(true);
  });
});
