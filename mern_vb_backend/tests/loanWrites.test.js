/**
 * docs/plan_member_credit.md section 1 (Part A): createLoan and updateLoan are
 * all-or-nothing, the disbursement entry links to its Transaction, and two
 * simultaneous first revolving loans cannot leave two open loans.
 */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: () => ({ userId: 'user_admin' }),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    req.groupId = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
    req.memberId = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
    req.groupScope = { groupId: req.groupId };
    req.role = 'admin';
    req.user = { id: req.memberId, role: 'admin', groupId: req.groupId };
    return next();
  },
}));
jest.mock('../middleware/auth', () => ({ verifyToken: (req, res, next) => next() }));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));

jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');

const GROUP = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const ADMIN_ID = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const BOB = mongoose.Types.ObjectId.createFromHexString('dddddddddddddddddddddddd');
const Loan = () => require('../models/Loans');
const Tx = () => require('../models/Transaction');
const Bank = () => require('../models/BankBalance');

let server; let app;
beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/loans', require('../routes/loans'));
});
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });
afterEach(async () => {
  jest.restoreAllMocks();
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

async function seed(revolving = false) {
  const GroupMember = require('../models/GroupMember');
  await GroupMember.create({ _id: BOB, groupId: GROUP, role: 'member', name: 'Bob Phiri', active: true, deletedAt: null });
  await Bank().create({ groupId: GROUP, balance: 10000 });
  await require('../models/GroupSettings').create({
    groupId: GROUP, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    savingsInterestRate: 10, minimumSavingsMonth1: 0, minimumSavingsMonthly: 0, maximumSavingsFirst3Months: 999999,
    savingsShortfallFine: 0, profitSharingMethod: 'proportional',
    ...(revolving ? { policies: { loanAccrual: 'revolving_monthly', loanLimit: 'none' } } : {}),
  });
  await require('../models/Savings').create({ userId: BOB, groupId: GROUP, month: 1, amount: 5000 });
}
const create = (body = {}) => request(app).post('/api/loans').send({ username: 'Bob Phiri', amount: 1000, ...body });
const update = (id, body) => request(app).put(`/api/loans/${id}`).send(body);
const bank = async () => (await Bank().findOne({ groupId: GROUP })).balance;
const failOnce = (name) => {
  const Model = { loan: Loan(), log: Tx(), balance: Bank() }[name];
  jest.spyOn(Model.prototype, 'save').mockRejectedValueOnce(new Error('boom'));
};
const STEPS = ['loan', 'log', 'balance'];

describe('createLoan is all-or-nothing', () => {
  test.each(STEPS)('scheduled: %s step failing leaves nothing', async (step) => {
    await seed();
    failOnce(step);
    expect((await create()).statusCode).toBe(500);
    expect(await Loan().countDocuments()).toBe(0);
    expect(await Tx().countDocuments()).toBe(0);
    expect(await bank()).toBe(10000);
  });
  test.each(STEPS)('revolving new: %s step failing leaves nothing', async (step) => {
    await seed(true);
    failOnce(step);
    expect((await create()).statusCode).toBe(500);
    expect(await Loan().countDocuments()).toBe(0);
    expect(await Tx().countDocuments()).toBe(0);
    expect(await bank()).toBe(10000);
  });
  test.each(STEPS)('revolving top-up: %s step failing leaves the open loan unchanged', async (step) => {
    await seed(true);
    await create().expect(201);
    failOnce(step);
    expect((await create({ amount: 500 })).statusCode).toBe(500);
    const loans = await Loan().find();
    expect(loans).toHaveLength(1);
    expect(loans[0].principalBalance).toBe(1000);
    expect(loans[0].entries).toHaveLength(1);
    expect(await Tx().countDocuments()).toBe(1);
    expect(await bank()).toBe(9000);
  });

  test('success keeps shape; each revolving disbursement entry links to its transaction', async () => {
    await seed(true);
    const first = await create();
    expect(first.statusCode).toBe(201);
    expect(first.body.principalBalance).toBe(1000);
    await create({ amount: 500 }).expect(201);
    const loan = await Loan().findOne();
    const txs = await Tx().find({ type: 'loan' }).sort({ _id: 1 });
    expect(loan.entries.map(e => String(e.transactionId))).toEqual(txs.map(t => String(t._id)));
  });

  test('over the loan limit is a 400 with the same message and writes nothing', async () => {
    await seed();
    const res = await create({ amount: 999999 });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/exceeds limit/);
    expect(await Loan().countDocuments()).toBe(0);
    expect(await bank()).toBe(10000);
  });

  test('two simultaneous first revolving loans leave one open loan with both disbursements', async () => {
    await seed(true);
    for (let round = 0; round < 3; round++) {
      await Loan().deleteMany({}); await Tx().deleteMany({});
      await Bank().updateOne({ groupId: GROUP }, { balance: 10000 });
      const results = await Promise.all([create({ amount: 1000 }), create({ amount: 700 })]);
      expect(results.map(r => r.statusCode)).toEqual([201, 201]);
      const loans = await Loan().find({ fullyPaid: false });
      expect(loans).toHaveLength(1);
      expect(loans[0].principalBalance).toBe(1700);
      expect(await Tx().countDocuments()).toBe(2);
      expect(await bank()).toBe(8300);
    }
  });
});

describe('updateLoan', () => {
  const scheduled = async () => { await seed(); await create().expect(201); return Loan().findOne(); };

  test.each(STEPS)('%s step failing leaves loan, bank and transactions unchanged', async (step) => {
    const loan = await scheduled();
    failOnce(step);
    expect((await update(loan._id, { amount: 2000 })).statusCode).toBe(500);
    expect((await Loan().findById(loan._id)).amount).toBe(1000);
    expect(await Tx().countDocuments()).toBe(1);
    expect(await bank()).toBe(9000);
  });

  test('amount change moves bank and logs the difference', async () => {
    const loan = await scheduled();
    const res = await update(loan._id, { amount: '1500' });
    expect(res.statusCode).toBe(200);
    expect(res.body.loan.amount).toBe(1500);
    expect(await bank()).toBe(8500);
    expect((await Tx().find().sort({ _id: 1 })).map(t => t.amount)).toEqual([1000, 500]);
  });

  test('a string equal to the stored number is not a change, even after repayments', async () => {
    const loan = await scheduled();
    await Loan().updateOne({ _id: loan._id }, { 'installments.0.paid': true });
    await update(loan._id, { amount: '1000', interestRate: '10', durationMonths: '4' }).expect(200);
    expect(await Tx().countDocuments()).toBe(1);
    expect(await bank()).toBe(9000);
  });

  test.each([[{ amount: 0 }], [{ amount: -5 }], [{ amount: 'x' }], [{ amount: '' }], [{ durationMonths: 0 }], [{ durationMonths: null }], [{ interestRate: -1 }], [{ interestRate: 'y' }]])(
    'invalid %p is a 400', async (body) => {
      const loan = await scheduled();
      await update(loan._id, body).expect(400);
      expect((await Loan().findById(loan._id)).amount).toBe(1000);
    });

  test('interest rate 0 is allowed', async () => {
    const loan = await scheduled();
    await update(loan._id, { interestRate: 0 }).expect(200);
  });

  test('malformed id is 404; unknown id 404; archived 400', async () => {
    const loan = await scheduled();
    await update('nope', { amount: 2000 }).expect(404);
    await update(new mongoose.Types.ObjectId(), { amount: 2000 }).expect(404);
    await Loan().updateOne({ _id: loan._id }, { archived: true });
    await update(loan._id, { amount: 2000 }).expect(400);
    expect(await bank()).toBe(9000);
  });
});

describe('createLoan interest rate', () => {
  test('a loan created with interestRate 15 has 15% in its schedule', async () => {
    await seed(); // the group rate is 10
    await create({ amount: 1000, duration: 2, interestRate: 15 }).expect(201);
    const loan = await Loan().findOne();
    expect(loan.interestRate).toBe(15);
    expect(loan.installments.map(i => [i.principal, i.interest])).toEqual([[500, 150], [500, 75]]);
  });
});

describe('deleteLoan on a closed cycle', () => {
  test.each([['scheduled', false], ['revolving', true]])('%s: refused, with loan, bank and transactions unchanged', async (_, revolving) => {
    await seed(revolving);
    await create().expect(201);
    await Loan().updateOne({}, { archived: true });
    const snapshot = async () => ({
      bank: await bank(), tx: JSON.stringify(await Tx().find().lean()), loans: JSON.stringify(await Loan().find().lean()),
    });
    const before = await snapshot();
    const res = await request(app).delete(`/api/loans/${(await Loan().findOne())._id}`);
    expect([res.statusCode, res.body.error]).toEqual([400, 'Cannot delete a loan from a closed cycle']);
    expect(await snapshot()).toEqual(before);
  });
});
