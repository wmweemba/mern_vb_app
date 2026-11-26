/**
 * docs/plan_member_credit.md sections 3 and 4: the member credit ledger.
 *
 * `check()` is run after the flows: the bank must equal the audit script's own
 * balanceEffect over every transaction, and the credit ledger must equal the
 * member_credit + credit_applied transactions.
 */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => ({ userId: req.headers?.authorization?.replace('Bearer ', '') }),
}));
jest.mock('../middleware/auth', () => ({
  verifyToken: (req, res, next) => next(),
  requireRole: () => (req, res, next) => next(),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    const token = (req.headers?.authorization || '').replace('Bearer ', '');
    const roles = { admin: 'admin', treasurer: 'treasurer', officer: 'loan_officer', member: 'member', otherTreasurer: 'treasurer' };
    if (!roles[token]) return res.status(401).json({ error: 'Unauthenticated' });
    const group = token === 'otherTreasurer' ? 'bbbbbbbbbbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaaaaaaaaaa';
    req.groupId = mongoose.Types.ObjectId.createFromHexString(group);
    req.memberId = mongoose.Types.ObjectId.createFromHexString(token === 'member' ? 'dddddddddddddddddddddddd' : 'cccccccccccccccccccccccc');
    req.groupScope = { groupId: req.groupId };
    req.role = roles[token];
    req.user = { id: req.memberId, role: roles[token], groupId: req.groupId };
    return next();
  },
}));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));

jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const { balanceEffect, auditGroup } = require('../scripts/auditBankBalance');

const GROUP = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const OTHER_GROUP = mongoose.Types.ObjectId.createFromHexString('bbbbbbbbbbbbbbbbbbbbbbbb');
const OFFICER_ID = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const BOB = mongoose.Types.ObjectId.createFromHexString('dddddddddddddddddddddddd');
const CAROL = mongoose.Types.ObjectId.createFromHexString('eeeeeeeeeeeeeeeeeeeeeeee');
const M = {
  GroupMember: () => require('../models/GroupMember'),
  Loan: () => require('../models/Loans'),
  Fine: () => require('../models/Fine'),
  Saving: () => require('../models/Savings'),
  Bank: () => require('../models/BankBalance'),
  Settings: () => require('../models/GroupSettings'),
  Tx: () => require('../models/Transaction'),
  Credit: () => require('../models/MemberCredit'),
  Cycle: () => require('../models/Cycle'),
};

let server; let app;
beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/member-credit', require('../routes/memberCredit'));
  app.use('/api/savings', require('../routes/savings'));
  app.use('/api/payments', require('../routes/payment'));
  app.use('/api/loans', require('../routes/loans'));
  app.use('/api/cycle', require('../routes/cycle'));
  app.use('/api/reports', require('../routes/reports'));
  await M.Credit().init();
});
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });
afterEach(async () => {
  jest.restoreAllMocks();
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

async function seed({ revolving = false } = {}) {
  await M.GroupMember().create([
    { _id: OFFICER_ID, groupId: GROUP, role: 'treasurer', name: 'Tina Officer' },
    { _id: BOB, groupId: GROUP, role: 'member', name: 'Bob Phiri' },
    { _id: CAROL, groupId: GROUP, role: 'member', name: 'Carol Zulu' },
    { groupId: OTHER_GROUP, role: 'member', name: 'Dan Other' },
  ]);
  await M.Bank().create([{ groupId: GROUP, balance: 0 }, { groupId: OTHER_GROUP, balance: 0 }]);
  await M.Settings().create({
    groupId: GROUP, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 2, loanLimitMultiplier: 10, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    savingsInterestRate: 10, minimumSavingsMonth1: 0, minimumSavingsMonthly: 0, maximumSavingsFirst3Months: 999999,
    savingsShortfallFine: 0, profitSharingMethod: 'proportional',
    ...(revolving ? { policies: { loanAccrual: 'revolving_monthly', loanLimit: 'none' } } : {}),
  });
}

const as = (token) => ({
  post: (url, body) => request(app).post(url).set('Authorization', `Bearer ${token}`).send(body),
  put: (url, body) => request(app).put(url).set('Authorization', `Bearer ${token}`).send(body),
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  del: (url) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
});
const t = as('treasurer');
const deposit = (amount, extra = {}, who = t) => who.post('/api/member-credit/deposit', { username: 'Bob Phiri', amount, ...extra });
const refund = (amount, who = t) => who.post('/api/member-credit/refund', { username: 'Bob Phiri', amount });
const save = (amount, extra = {}, who = t) => who.post('/api/savings', { username: 'Bob Phiri', month: 1, amount, ...extra });
const repay = (amount, extra = {}, who = t) => who.post('/api/payments/repayment', { username: 'Bob Phiri', amount, ...extra });
const addFine = (amount = 200, o = {}) => M.Fine().create({ userId: BOB, groupId: GROUP, username: 'Bob Phiri', amount, issuedBy: OFFICER_ID, ...o });
const payFine = (fineId, extra = {}, who = t) => who.post('/api/payments/pay-fine', { fineId, ...extra });

const bank = async () => (await M.Bank().findOne({ groupId: GROUP })).balance;
const creditOf = async (userId = BOB) => (await M.Credit().find({ groupId: GROUP, userId, archived: { $ne: true } })).reduce((s, r) => s + r.amount, 0);
const txTotals = async () => (await M.Tx().find({ groupId: GROUP })).reduce((acc, x) => { acc[x.type] = (acc[x.type] || 0) + x.amount; return acc; }, {});
// The bank equals the audit's own arithmetic, and the ledger equals its transactions.
async function check(openingBank = 0) {
  const txs = await M.Tx().find({ groupId: GROUP, archived: { $ne: true } });
  const audited = txs.reduce((s, x) => s + balanceEffect(x.type, x.amount), openingBank);
  expect(await bank()).toBeCloseTo(audited, 2);
  const ledger = (await M.Credit().find({ groupId: GROUP, archived: { $ne: true } })).reduce((s, r) => s + r.amount, 0);
  const totals = await txTotals();
  expect(ledger).toBeCloseTo((totals.member_credit || 0) + (totals.credit_applied || 0), 2);
  for (const id of [BOB, CAROL]) expect(await creditOf(id)).toBeGreaterThanOrEqual(-0.001);
}
const snapshot = async () => ({
  bank: await bank(), tx: await M.Tx().countDocuments(), credit: await M.Credit().countDocuments(),
  savings: await M.Saving().countDocuments(), loans: JSON.stringify((await M.Loan().find().lean())),
  fines: JSON.stringify((await M.Fine().find().lean())),
});

// A K4,000 two-month loan: 2400 then 2200 outstanding = 4600.
async function loanFor() {
  await M.Saving().create({ userId: BOB, groupId: GROUP, month: 1, amount: 5000 });
  await as('admin').post('/api/loans', { username: 'Bob Phiri', amount: 4000, duration: 2 }).expect(201);
  return M.Loan().findOne();
}

describe('plan table: bank, transactions, ledger and audit together', () => {
  test('overpayment: loan_payment for what is owed, member_credit for the excess, bank gets it all', async () => {
    await seed(); await loanFor();
    await M.Tx().deleteMany({}); await M.Bank().updateOne({ groupId: GROUP }, { balance: 0 });
    const res = await repay(5000, { keepExcessAsCredit: true });
    expect(res.statusCode).toBe(200);
    expect(res.body.excessKeptAsCredit).toBe(400);
    expect(res.body.loanFullyPaid).toBe(true);
    expect(await txTotals()).toEqual({ loan_payment: 4600, member_credit: 400 });
    expect(await bank()).toBe(5000);
    expect(await creditOf()).toBe(400);
    const row = await M.Credit().findOne();
    expect([row.kind, row.amount, row.sourceType]).toEqual(['overpayment', 400, 'loan']);
    await check();
  });

  test('future savings deposit: member_credit +, bank +', async () => {
    await seed();
    const res = await deposit(1000, { forMonth: 3, receivedAt: '2026-11-14T05:24' });
    expect(res.statusCode).toBe(201);
    expect(res.body.balance).toBe(1000);
    expect(await txTotals()).toEqual({ member_credit: 1000 });
    expect(await bank()).toBe(1000);
    const row = await M.Credit().findOne();
    expect([row.purpose, row.forMonth, row.receivedAt.toISOString()]).toEqual(['future_savings', 3, '2026-11-14T03:24:00.000Z']);
    await check();
  });

  test('saving of 1000 from 400 credit + 600 cash', async () => {
    await seed(); await deposit(400).expect(201);
    const res = await save(1000, { creditAmount: 400, receivedAt: '2026-11-14T05:24' });
    expect(res.statusCode).toBe(201);
    expect(await txTotals()).toEqual({ member_credit: 400, saving: 1000, credit_applied: -400 });
    expect(await bank()).toBe(1000); // 400 deposited earlier + 600 cash now
    expect(await creditOf()).toBe(0);
    const s = await M.Saving().findOne();
    expect(s.interestEarned).toBe(100); // interest exactly as any saving
    expect(s.receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    await check();
  });

  test('a saving paid entirely from credit moves no cash and has no arrival time', async () => {
    await seed(); await deposit(1000).expect(201);
    await save(1000, { creditAmount: 1000, receivedAt: '2026-11-14T05:24' }).expect(201);
    expect(await bank()).toBe(1000);
    expect((await M.Saving().findOne()).receivedAt).toBeUndefined();
    await check();
  });

  test('loan payment and fine part-funded by credit: full amount recorded, credit_applied offsets, bank gets cash only', async () => {
    await seed(); await loanFor(); await deposit(900).expect(201);
    const before = await bank();
    const res = await repay(2400, { creditAmount: 700 });
    expect(res.statusCode).toBe(200);
    expect(res.body.creditUsed).toBe(700);
    expect(await bank()).toBe(before + 1700);
    const loan = await M.Loan().findOne();
    expect(loan.installments[0].payments[0].creditAmount).toBe(700);

    const fine = await addFine(200);
    await payFine(fine._id, { creditAmount: 150 }).expect(200);
    expect(await bank()).toBe(before + 1700 + 50);
    expect((await M.Fine().findById(fine._id)).paid).toBe(true);
    expect(await creditOf()).toBe(900 - 700 - 150);
    expect((await M.Tx().find({ type: 'fine' }))[0].amount).toBe(200);
    expect((await M.Tx().find({ type: 'credit_applied' })).map(x => x.amount).sort()).toEqual([-150, -700]);
  });

  test('credit spanning two instalments is split earliest first', async () => {
    await seed(); await loanFor(); await deposit(2500).expect(201);
    await repay(3000, { creditAmount: 2500 }).expect(200);
    const loan = await M.Loan().findOne();
    expect(loan.installments.map(i => i.payments.map(p => p.creditAmount || 0))).toEqual([[2400], [100]]);
    const rows = await M.Credit().find({ kind: 'applied_loan' }).sort({ installmentMonth: 1 });
    expect(rows.map(r => [r.installmentMonth, r.amount])).toEqual([[1, -2400], [2, -100]]);
  });

  test('refund: member_credit -, bank -', async () => {
    await seed(); await deposit(400).expect(201);
    const res = await refund(400);
    expect(res.statusCode).toBe(200);
    expect(res.body.balance).toBe(0);
    expect(await bank()).toBe(0);
    expect(await txTotals()).toEqual({ member_credit: 0 });
    await check();
  });

  test('a mixed history: the audit arithmetic matches the bank and the audit script reports clean', async () => {
    await seed(); await loanFor(); await M.Tx().deleteMany({}); await M.Bank().updateOne({ groupId: GROUP }, { balance: 0 });
    await M.Saving().deleteMany({});
    await M.Loan().updateOne({}, { createdAt: new Date() });
    await deposit(2000).expect(201); await check();
    await save(1000, { creditAmount: 300 }).expect(201); await check();
    await repay(1000, { creditAmount: 400 }).expect(200); await check();
    const fine = await addFine(200); await payFine(fine._id, { creditAmount: 200 }).expect(200); await check();
    await refund(100).expect(200); await check();
    await repay(3700, { keepExcessAsCredit: true }).expect(200); await check();
    await t.post('/api/payments/payout', { username: 'Bob Phiri', amount: 50 }).expect(200); await check();
    const s = await M.Saving().findOne();
    await t.put(`/api/savings/${s._id}/reverse`, { cancelReason: 'x' }).expect(200); await check();
    await t.put(`/api/payments/fines/${fine._id}/void`, { cancelReason: 'x' }).expect(200); await check();

    jest.spyOn(console, 'log').mockImplementation(() => {});
    // The loan was disbursed before the history reset, so compare the audit's cash maths only.
    const result = await auditGroup(GROUP, 'test', { Transaction: M.Tx(), BankBalance: M.Bank(), Savings: M.Saving(), Loan: M.Loan(), MemberCredit: M.Credit() });
    expect(result.clean).toBe(true);
    expect(result.difference).toBeCloseTo(0, 2);
  });

  test('the audit flags a ledger that disagrees with the credit transactions', async () => {
    await seed(); await deposit(100).expect(201);
    await M.Credit().collection.updateOne({}, { $set: { amount: 150 } });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const result = await auditGroup(GROUP, 'test', { Transaction: M.Tx(), BankBalance: M.Bank(), Savings: M.Saving(), Loan: M.Loan(), MemberCredit: M.Credit() });
    expect(result.clean).toBe(false);
  });
});

describe('overpayment rule', () => {
  test('refused with 409 and the excess unless confirmed; nothing written. Admin may confirm', async () => {
    await seed(); await loanFor();
    const before = await snapshot();
    const res = await repay(5000);
    expect(res.statusCode).toBe(409);
    expect(res.body.excess).toBe(400);
    expect(await snapshot()).toEqual(before);
    await repay(5000, { keepExcessAsCredit: true }, as('admin')).expect(200);
    expect(await creditOf()).toBe(400);
  });

  test('exactly what is owed needs no confirmation and writes no credit', async () => {
    await seed(); await loanFor();
    await repay(4600).expect(200);
    expect(await M.Credit().countDocuments()).toBe(0);
  });

  test('credit cannot be spent to create more credit, or exceed the payment', async () => {
    await seed(); await loanFor(); await deposit(500).expect(201);
    const res = await repay(5000, { creditAmount: 500, keepExcessAsCredit: true });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Use less credit/);
    await repay(100, { creditAmount: 200 }).expect(400);
    await save(100, { creditAmount: 200 }).expect(400);
    const fine = await addFine(100);
    await payFine(fine._id, { creditAmount: 101 }).expect(400);
    expect(await creditOf()).toBe(500);
  });

  describe('revolving loans follow the same rule', () => {
    const openRevolving = async () => {
      await seed({ revolving: true });
      await as('admin').post('/api/loans', { username: 'Bob Phiri', amount: 1000 }).expect(201);
      await M.Loan().updateOne({}, { interestOutstanding: 100 });
    };

    test('409 with excess; confirmed, the loan is paid off and the rest kept', async () => {
      await openRevolving();
      const res = await repay(1500);
      expect(res.statusCode).toBe(409);
      expect(res.body.excess).toBe(400);
      const ok = await repay(1500, { keepExcessAsCredit: true });
      expect(ok.statusCode).toBe(200);
      expect(ok.body.allocation).toEqual({ toInterest: 100, toPrincipal: 1000, interestCharged: 0 });
      expect(await creditOf()).toBe(400);
      expect((await M.Loan().findOne()).fullyPaid).toBe(true);
      await check();
    });

    test('with the form\'s allocation (rest to principal) the excess is still kept', async () => {
      await openRevolving();
      await repay(1500, { allocation: { toInterest: 100, toPrincipal: 1400 }, keepExcessAsCredit: true }).expect(200);
      expect(await creditOf()).toBe(400);
    });

    test('reversing a credit-funded revolving payment returns the credit and moves cash only', async () => {
      await openRevolving();
      await deposit(300).expect(201);
      await repay(500, { creditAmount: 300 }).expect(200);
      const before = await bank();
      const loan = await M.Loan().findOne();
      const entry = loan.entries.find(e => e.type === 'principal_payment');
      const res = await t.put(`/api/loans/${loan._id}/entries/${entry._id}/reverse`, { cancelReason: 'x' });
      expect(res.statusCode).toBe(200);
      expect(res.body.creditRestored).toBe(300);
      expect(await bank()).toBe(before - 200);
      expect(await creditOf()).toBe(300);
      await check();
    });

    test('reversing a payment does not undo its overpayment, and says so', async () => {
      await openRevolving();
      await repay(1500, { keepExcessAsCredit: true }).expect(200);
      const loan = await M.Loan().findOne();
      const entry = loan.entries.find(e => e.type === 'principal_payment');
      const res = await t.put(`/api/loans/${loan._id}/entries/${entry._id}/reverse`, { cancelReason: 'x' });
      expect(res.body.overpaymentKept).toBe(400);
      expect(await creditOf()).toBe(400);
      await check();
    });
  });
});

describe('fines first', () => {
  test('saving from credit is refused while a fine is unpaid, and names it; cancelled and archived fines do not block', async () => {
    await seed(); await deposit(500).expect(201);
    const fine = await addFine(200);
    const res = await save(500, { creditAmount: 500 });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/1 unpaid fine.*K200/);
    await save(500).expect(201); // cash saving unaffected
    await M.Fine().updateOne({ _id: fine._id }, { cancelled: true });
    await addFine(50, { archived: true });
    await save(500, { creditAmount: 500 }).expect(201);
  });

  test('saving from credit is refused while a scheduled instalment is past due', async () => {
    await seed(); await loanFor(); await deposit(500).expect(201);
    const old = new Date(); old.setMonth(old.getMonth() - 2);
    await M.Loan().collection.updateOne({}, { $set: { createdAt: old } });
    const res = await save(500, { creditAmount: 500 });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/overdue loan instalment/);
  });

  test('an instalment not yet due does not block', async () => {
    await seed(); await loanFor(); await deposit(500).expect(201);
    await save(500, { creditAmount: 500 }).expect(201);
  });

  test('loan from credit is refused only while a fine is unpaid (overdue instalments are what it pays)', async () => {
    await seed(); await loanFor(); await deposit(500).expect(201);
    const old = new Date(); old.setMonth(old.getMonth() - 3);
    await M.Loan().collection.updateOne({}, { $set: { createdAt: old } });
    const fine = await addFine(100);
    expect((await repay(500, { creditAmount: 500 })).statusCode).toBe(400);
    await payFine(fine._id, { creditAmount: 100 }).expect(200); // credit clears the fine first
    await repay(400, { creditAmount: 400 }).expect(200);
  });

  test('refunds are refused while a fine is unpaid', async () => {
    await seed(); await deposit(500).expect(201); await addFine(100);
    expect((await refund(100)).body.error).toMatch(/unpaid fine/);
    expect(await creditOf()).toBe(500);
  });
});

describe('refusals', () => {
  test('cannot spend or refund more than the balance; bad amounts', async () => {
    await seed(); await deposit(100).expect(201);
    const res = await save(500, { creditAmount: 101 });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Only K100 credit/);
    await refund(101).expect(400);
    for (const amount of [0, -1, 'x', '', 1.005]) await deposit(amount).expect(400);
    await save(500, { creditAmount: -1 }).expect(400);
    await save(500, { creditAmount: 'x' }).expect(400);
    await deposit(10, { purpose: 'retained' }).expect(400);
    await deposit(10, { forMonth: 0 }).expect(400);
    await deposit(10, { receivedAt: '2999-01-01T00:00' }).expect(400);
    expect(await creditOf()).toBe(100);
    expect(await bank()).toBe(100);
  });

  test('changing the amount of a credit-funded saving is refused; other edits are fine', async () => {
    await seed(); await deposit(400).expect(201);
    await save(1000, { creditAmount: 400 }).expect(201);
    const s = await M.Saving().findOne();
    const res = await t.put(`/api/savings/${s._id}`, { amount: 1200 });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/paid partly from credit/);
    await t.put(`/api/savings/${s._id}`, { amount: 1000, notes: 'ok' }).expect(200);
  });
});

describe('reversals restore credit and move cash only', () => {
  test('saving reversal', async () => {
    await seed(); await deposit(400).expect(201);
    await save(1000, { creditAmount: 400 }).expect(201);
    const s = await M.Saving().findOne();
    await t.put(`/api/savings/${s._id}/reverse`, { cancelReason: 'x' }).expect(200);
    expect(await bank()).toBe(400);
    expect(await creditOf()).toBe(400);
    await check();
  });

  test.each([['void'], ['delete']])('fine %s', async (how) => {
    await seed(); await deposit(150).expect(201);
    const fine = await addFine(200);
    await payFine(fine._id, { creditAmount: 150 }).expect(200);
    const res = how === 'void'
      ? await t.put(`/api/payments/fines/${fine._id}/void`, { cancelReason: 'x' })
      : await t.del(`/api/payments/fines/${fine._id}`);
    expect(res.statusCode).toBe(200);
    expect(await bank()).toBe(150);
    expect(await creditOf()).toBe(150);
    await check();
  });

  test('voiding then deleting a fine restores the credit only once', async () => {
    await seed(); await deposit(150).expect(201);
    const fine = await addFine(200);
    await payFine(fine._id, { creditAmount: 150 }).expect(200);
    await t.put(`/api/payments/fines/${fine._id}/void`, { cancelReason: 'x' }).expect(200);
    await t.del(`/api/payments/fines/${fine._id}`).expect(200);
    expect(await creditOf()).toBe(150);
    await check();
  });

  test('instalment reversal restores that instalment\'s share, and a repay-reverse cycle never doubles', async () => {
    await seed(); await loanFor(); await M.Tx().deleteMany({}); await M.Bank().updateOne({ groupId: GROUP }, { balance: 0 });
    await deposit(2500).expect(201);
    await repay(3000, { creditAmount: 2500 }).expect(200);
    const loan = await M.Loan().findOne();
    let res = await t.put(`/api/loans/${loan._id}/installments/2/reverse`, {});
    expect(res.statusCode).toBe(200);
    expect([res.body.reversedAmount, res.body.creditRestored]).toEqual([600, 100]);
    await check();
    res = await t.put(`/api/loans/${loan._id}/installments/1/reverse`, {});
    expect(res.body.creditRestored).toBe(2400);
    expect(await creditOf()).toBe(2500);
    expect(await bank()).toBe(2500);
    await repay(500, { creditAmount: 500 }).expect(200);
    await t.put(`/api/loans/${loan._id}/installments/1/reverse`, {}).expect(200);
    expect(await creditOf()).toBe(2500);
    await check();
  });

  test('instalment reversal after an overpayment says the overpayment stands', async () => {
    await seed(); await loanFor();
    await repay(5000, { keepExcessAsCredit: true }).expect(200);
    const loan = await M.Loan().findOne();
    const res = await t.put(`/api/loans/${loan._id}/installments/2/reverse`, {});
    expect(res.body.overpaymentKept).toBe(400);
    expect(await creditOf()).toBe(400);
  });

  test('reversing a deposit: bank and ledger drop together, once only', async () => {
    await seed(); await deposit(400).expect(201);
    const row = await M.Credit().findOne();
    await t.post(`/api/member-credit/${row._id}/reverse`, {}).expect(400); // reason required
    await t.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'typo' }).expect(200);
    await t.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'again' }).expect(400);
    expect(await bank()).toBe(0);
    expect(await creditOf()).toBe(0);
    await check();
  });

  test('reversing a deposit or overpayment already spent is refused', async () => {
    await seed(); await deposit(400).expect(201);
    await save(300, { creditAmount: 300 }).expect(201);
    const row = await M.Credit().findOne({ kind: 'deposit' });
    const res = await t.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/below zero/);
    expect(await creditOf()).toBe(100);
  });

  test('only deposits and overpayments can be reversed', async () => {
    await seed(); await deposit(400).expect(201); await refund(100).expect(200);
    const row = await M.Credit().findOne({ kind: 'refund' });
    await t.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' }).expect(400);
  });
});

describe('rollback: a failure at any step leaves everything as it was', () => {
  const failOnce = (model, method = 'save') => jest.spyOn(model.prototype, method).mockRejectedValueOnce(new Error('boom'));
  const failNth = (model, n) => {
    const real = model.prototype.save;
    let calls = 0;
    jest.spyOn(model.prototype, 'save').mockImplementation(function save(...args) {
      calls += 1;
      return calls === n ? Promise.reject(new Error('boom')) : real.apply(this, args);
    });
  };
  const arms = {
    'ledger row': () => jest.spyOn(M.Credit(), 'create').mockRejectedValueOnce(new Error('boom')),
    'first transaction': () => failOnce(M.Tx()),
    'second transaction': () => failNth(M.Tx(), 2),
    'bank balance': () => failOnce(M.Bank()),
  };

  test.each(Object.keys(arms).filter(k => k !== 'second transaction'))('deposit: %s', async (name) => {
    await seed(); const before = await snapshot(); arms[name]();
    expect((await deposit(100)).statusCode).toBe(500);
    expect(await snapshot()).toEqual(before);
  });

  test.each(Object.keys(arms))('credit-funded saving, fine, loan payment, refund, overpayment: %s', async (name) => {
    await seed(); await loanFor(); await deposit(1000).expect(201);
    const fineless = await snapshot();
    arms[name]();
    expect((await save(500, { creditAmount: 200 })).statusCode).toBe(500);
    expect(await snapshot()).toEqual(fineless);
    jest.restoreAllMocks(); arms[name]();
    expect((await repay(500, { creditAmount: 200 })).statusCode).toBe(500);
    expect(await snapshot()).toEqual(fineless);
    jest.restoreAllMocks(); arms[name]();
    expect((await repay(5000, { keepExcessAsCredit: true })).statusCode).toBe(500);
    expect(await snapshot()).toEqual(fineless);
    if (name !== 'second transaction') {
      jest.restoreAllMocks(); arms[name]();
      expect((await refund(100)).statusCode).toBe(500);
      expect(await snapshot()).toEqual(fineless);
    }
    jest.restoreAllMocks();
    const fine = await addFine(200);
    const withFine = await snapshot();
    arms[name]();
    expect((await payFine(fine._id, { creditAmount: 100 })).statusCode).toBe(500);
    expect(await snapshot()).toEqual(withFine);
  });

  test('a failed reversal of a credit-funded saving restores nothing', async () => {
    await seed(); await deposit(400).expect(201); await save(1000, { creditAmount: 400 }).expect(201);
    const s = await M.Saving().findOne();
    const before = await snapshot();
    failNth(M.Tx(), 2);
    expect((await t.put(`/api/savings/${s._id}/reverse`, { cancelReason: 'x' })).statusCode).toBe(500);
    expect(await snapshot()).toEqual(before);
  });
});

describe('simultaneous spends cannot take the balance below zero', () => {
  test.each([
    ['two credit-only savings (no cash, so no bank write)', () => [save(300, { creditAmount: 300 }), save(300, { creditAmount: 300, month: 2 })]],
    ['two refunds', () => [refund(300), refund(300)]],
    ['a saving and a loan payment', () => [save(300, { creditAmount: 300 }), repay(300, { creditAmount: 300 })]],
    ['two credit-only loan payments', () => [repay(300, { creditAmount: 300 }), repay(300, { creditAmount: 300 })]],
  ])('%s', async (_n, make) => {
    for (let round = 0; round < 3; round++) {
      await seed(); await loanFor(); await deposit(400).expect(201);
      const results = await Promise.all(make());
      const ok = results.filter(r => r.statusCode < 300);
      expect(ok).toHaveLength(1);
      expect(results.find(r => r.statusCode >= 300).statusCode).toBe(400);
      expect(await creditOf()).toBeGreaterThanOrEqual(0);
      for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
    }
  });
});

describe('cycle end', () => {
  const begin = () => t.post('/api/cycle/begin-new-cycle', {});
  test('refused with 409 listing who holds credit; nothing changes', async () => {
    await seed(); await deposit(400).expect(201);
    await as('treasurer').post('/api/member-credit/deposit', { username: 'Carol Zulu', amount: 50 }).expect(201);
    const before = await snapshot();
    const res = await begin();
    expect(res.statusCode).toBe(409);
    expect(res.body.members.map(m => [m.name, m.balance])).toEqual([['Bob Phiri', 400], ['Carol Zulu', 50]]);
    expect(res.body.error).toMatch(/Bob Phiri K400/);
    expect(await snapshot()).toEqual(before);
  });

  test('after paying out, the cycle closes and credit rows are archived; the next cycle starts at zero', async () => {
    await seed(); await deposit(400).expect(201); await refund(400).expect(200);
    const res = await begin();
    expect(res.statusCode).toBe(200);
    expect(await M.Credit().countDocuments({ archived: { $ne: true } })).toBe(0);
    expect(await M.Credit().countDocuments({ archived: true })).toBe(2);
    expect((await t.get(`/api/member-credit/${BOB}`)).body.balance).toBe(0);
  });

  test('a member who has left can still be paid out by id', async () => {
    await seed(); await deposit(400).expect(201);
    await M.GroupMember().updateOne({ _id: BOB }, { active: false, deletedAt: new Date() });
    expect((await begin()).statusCode).toBe(409);
    await t.post('/api/member-credit/refund', { userId: String(BOB), amount: 400 }).expect(200);
    await begin().expect(200);
  });

  test('a group with no credit begins a cycle as before', async () => {
    await seed(); await save(500).expect(201);
    await begin().expect(200);
  });
});

describe('roles and group scope', () => {
  test.each(['admin', 'treasurer', 'officer'])('%s can record, apply, refund and reverse', async (token) => {
    await seed(); await loanFor();
    const who = as(token);
    await deposit(500, {}, who).expect(201);
    await who.get('/api/member-credit/available?username=Bob%20Phiri').expect(200);
    await save(100, { creditAmount: 100 }, who).expect(201);
    await repay(100, { creditAmount: 100 }, who).expect(200);
    const fine = await addFine(100);
    await payFine(fine._id, { creditAmount: 100 }, who).expect(200);
    await refund(50, who).expect(200);
    await deposit(25, {}, who).expect(201);
    const row = await M.Credit().findOne({ kind: 'deposit', amount: 25 });
    await who.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' }).expect(200);
    expect(await creditOf()).toBe(150);
  });

  test('a member cannot record, apply, refund or reverse', async () => {
    await seed(); await loanFor(); await deposit(400, {}, as('officer')).expect(201);
    const row = await M.Credit().findOne();
    const me = as('member');
    await deposit(10, {}, me).expect(403);
    await refund(10, me).expect(403);
    await me.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' }).expect(403);
    await me.get('/api/member-credit/available?username=Bob%20Phiri').expect(403);
    await save(100, { creditAmount: 100 }, me).expect(403);
    await repay(100, { creditAmount: 100 }, me).expect(403);
    const fine = await addFine(100);
    await payFine(fine._id, { creditAmount: 100 }, me).expect(403);
    expect(await creditOf()).toBe(400);
  });

  test('a member reads only their own credit, and the report shows only their rows', async () => {
    await seed(); await deposit(400).expect(201);
    await t.post('/api/member-credit/deposit', { username: 'Carol Zulu', amount: 50 }).expect(201);
    const me = as('member');
    expect((await me.get('/api/member-credit/me')).body.balance).toBe(400);
    expect((await me.get(`/api/member-credit/${BOB}`)).statusCode).toBe(200);
    expect((await me.get(`/api/member-credit/${CAROL}`)).statusCode).toBe(403);
    expect((await me.get('/api/member-credit')).statusCode).toBe(403);
    const report = await me.get('/api/reports/enhanced?reportType=credit&cycleType=current');
    expect(report.body.rows.map(r => r.member)).toEqual(['Bob Phiri']);
    const officer = await t.get('/api/reports/enhanced?reportType=credit&cycleType=current');
    expect(officer.body.rows.map(r => r.member)).toEqual(['Bob Phiri', 'Carol Zulu']);
    expect(officer.body.summary).toEqual({ memberCount: 2, added: 450, used: 0, paidOut: 0, balance: 450 });
  });

  test('report columns net reversals out', async () => {
    await seed(); await deposit(400).expect(201);
    await save(100, { creditAmount: 100 }).expect(201);
    const s = await M.Saving().findOne();
    await t.put(`/api/savings/${s._id}/reverse`, { cancelReason: 'x' }).expect(200);
    await refund(50).expect(200);
    const res = await t.get('/api/reports/enhanced?reportType=credit&cycleType=current');
    expect(res.body.rows[0]).toEqual(expect.objectContaining({ added: 400, used: 0, paidOut: 50, balance: 350 }));
  });

  test('another group cannot see, spend or reverse this group\'s credit', async () => {
    await seed(); await deposit(400).expect(201);
    const row = await M.Credit().findOne();
    const other = as('otherTreasurer');
    await other.get(`/api/member-credit/${BOB}`).expect(404);
    expect((await other.get('/api/member-credit')).body).toEqual([]);
    await other.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' }).expect(404);
    await other.post('/api/member-credit/refund', { userId: String(BOB), amount: 10 }).expect(400);
    await other.post('/api/member-credit/deposit', { username: 'Bob Phiri', amount: 10 }).expect(400);
    expect(await creditOf()).toBe(400);
  });
});

describe('a group with no credit behaves as before', () => {
  test('savings, repayment, fine and reversals write no credit rows or credit transactions', async () => {
    await seed(); await loanFor();
    await save(500).expect(201);
    await repay(1000).expect(200);
    const fine = await addFine(100); await payFine(fine._id).expect(200);
    await t.put(`/api/payments/fines/${fine._id}/void`, { cancelReason: 'x' }).expect(200);
    const s = await M.Saving().findOne({ amount: 500 });
    await t.put(`/api/savings/${s._id}/reverse`, { cancelReason: 'x' }).expect(200);
    const loan = await M.Loan().findOne();
    const res = await t.put(`/api/loans/${loan._id}/installments/1/reverse`, {});
    expect(Object.keys(res.body).sort()).toEqual(['linkedFines', 'loan', 'message', 'reversedAmount']);
    expect(await M.Credit().countDocuments()).toBe(0);
    expect(await M.Tx().countDocuments({ type: { $in: ['member_credit', 'credit_applied'] } })).toBe(0);
  });
});
