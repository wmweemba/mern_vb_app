/**
 * docs/plan_kamesha_phase_d.md Part 1 (plan_kamesha_demo.md 2.7): loans kept in the bank.
 * check() holds the bank to the audit's own balanceEffect and the ledger to its transactions.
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
  app.use('/api/threshold', require('../routes/threshold'));
  await M.Credit().init();
  await require('../models/Threshold').init();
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


async function ready() {
  await seed();
  await M.Saving().create({ userId: BOB, groupId: GROUP, month: 1, amount: 5000 });
  await M.Bank().updateOne({ groupId: GROUP }, { balance: 20000 });
}
const lend = (extra = {}, who = as('admin')) => who.post('/api/loans', { username: 'Bob Phiri', amount: 4000, duration: 2, ...extra });
const kept = async (loanId) => (await M.Credit().find({ groupId: GROUP, purpose: 'retained_loan', sourceId: loanId, archived: { $ne: true } })).reduce((s, r) => s + r.amount, 0);
const payOut = (amount, loanId, who = t) => who.post('/api/member-credit/refund', { username: 'Bob Phiri', amount, purpose: 'retained_loan', loanId: String(loanId) });
const newTx = async (since) => (await M.Tx().find({ groupId: GROUP }).sort({ _id: 1 })).slice(since).map(x => [x.type, x.amount]);
const txCount = () => M.Tx().countDocuments({ groupId: GROUP });
const reverseMonth = (loanId, month) => t.put(`/api/loans/${loanId}/installments/${month}/reverse`, {});
const keptLoan = async (retainedAmount = 4000) => { await ready(); await lend({ retainedAmount }).expect(201); return M.Loan().findOne(); };
const OPENING = 20000;

describe('plan 2.7 table', () => {
  test('K4,000 loan all kept: loan, member_credit, bank unchanged', async () => {
    const loan = await keptLoan();
    expect(await newTx(0)).toEqual([['loan', 4000], ['member_credit', 4000]]);
    expect(await bank()).toBe(OPENING);
    const row = await M.Credit().findOne();
    expect([row.kind, row.purpose, row.sourceType, String(row.sourceId), row.amount]).toEqual(['deposit', 'retained_loan', 'loan', String(loan._id), 4000]);
    expect(String(row.transactionId)).toBe(String((await M.Tx().findOne({ type: 'member_credit' }))._id));
    expect(loan.installments.map(i => i.total)).toEqual([2400, 2200]);
    await check(OPENING);
  });

  test('K10,000 loan, K4,000 kept: bank moves by the K6,000 paid out', async () => {
    await ready();
    await M.Saving().updateOne({}, { amount: 5000 });
    await lend({ amount: '10000', retainedAmount: '4000' }).expect(201);
    expect(await newTx(0)).toEqual([['loan', 10000], ['member_credit', 4000]]);
    expect(await bank()).toBe(OPENING - 6000);
    await check(OPENING);
  });

  test('instalment of 2,400: 400 cash + 2,000 kept', async () => {
    const loan = await keptLoan();
    const before = await txCount();
    const res = await repay(2400, { retainedAmount: 2000, receivedAt: '2026-11-14T05:24' });
    expect(res.statusCode).toBe(200);
    expect(res.body.retainedUsed).toBe(2000);
    expect(await newTx(before)).toEqual([['loan_payment', 2400], ['credit_applied', -2000]]);
    expect((await M.Tx().findOne({ type: 'credit_applied' })).note).toMatch(/money kept in the bank/);
    expect(await bank()).toBe(OPENING + 400);
    const inst = (await M.Loan().findById(loan._id)).installments[0];
    expect([inst.paid, inst.paidAmount, inst.payments[0].creditAmount]).toEqual([true, 2400, 2000]);
    expect(inst.payments[0].receivedAt.toISOString()).toBe('2026-11-14T03:24:00.000Z');
    expect(await kept(loan._id)).toBe(2000);
    await check(OPENING);
  });

  test('a payment entirely from kept money moves no cash and has no arrival time; unpaid fines do not block it', async () => {
    const loan = await keptLoan();
    await addFine(200);
    await repay(2000, { retainedAmount: 2000, receivedAt: '2026-11-14T05:24' }).expect(200);
    expect(await bank()).toBe(OPENING);
    const inst = (await M.Loan().findById(loan._id)).installments[0];
    expect(inst.payments[0].receivedAt).toBeUndefined();
    await check(OPENING);
  });

  test('later pay-out of 1,000, allowed with unpaid fines, refused above the balance', async () => {
    const loan = await keptLoan();
    await addFine(200);
    const before = await txCount();
    const res = await payOut(1000, loan._id);
    expect(res.statusCode).toBe(200);
    expect(res.body.balance).toBe(3000);
    expect(await newTx(before)).toEqual([['member_credit', -1000]]);
    const row = await M.Credit().findOne({ kind: 'refund' });
    expect([row.purpose, String(row.sourceId)]).toEqual(['retained_loan', String(loan._id)]);
    expect(await bank()).toBe(OPENING - 1000);
    const snap = await snapshot();
    const over = await payOut(3000.01, loan._id);
    expect([over.statusCode, over.body.error]).toEqual([400, 'Only K3000 is kept in the bank for this loan']);
    expect(await snapshot()).toEqual(snap);
    await check(OPENING);
  });
});

describe('ring fence', () => {
  test('kept money cannot pay savings, fines or general pay-outs, and is not in general balances', async () => {
    await keptLoan();
    const fine = await addFine(200);
    const snap = await snapshot();
    expect((await payFine(fine._id, { creditAmount: 100 })).body.error).toBe('Only K0 credit is available');
    expect((await refund(100)).statusCode).toBe(400);
    await M.Fine().deleteMany({});
    expect((await save(100, { creditAmount: 100 })).body.error).toBe('Only K0 credit is available');
    expect((await repay(2400, { creditAmount: 100 })).body.error).toBe('Only K0 credit is available');
    expect({ ...(await snapshot()), fines: snap.fines }).toEqual(snap);
    expect((await t.get('/api/member-credit/available?username=Bob%20Phiri')).body.balance).toBe(0);
    const loanId = String((await M.Loan().findOne())._id);
    const expected = [{ loanId, loanAmount: 4000, balance: 4000 }];
    const own = (await as('member').get('/api/member-credit/me')).body;
    expect([own.balance, own.retained]).toEqual([0, expected]);
    const officer = (await t.get('/api/member-credit')).body;
    expect([officer[0].balance, officer[0].retained]).toEqual([0, expected]);
    expect((await t.get('/api/loans')).body[0].retainedBalance).toBe(4000);
    expect((await t.get(`/api/loans/user/${BOB}`)).body[0].retainedBalance).toBe(4000);
    const report = (await t.get('/api/reports/enhanced?reportType=credit&cycleType=current')).body;
    expect([report.rows[0].balance, report.rows[0].keptInBank, report.lines[0].purpose]).toEqual([0, 4000, 'Kept for loan of K4,000']);
  });

  test('kept money of one loan cannot pay another, and cannot exceed its balance', async () => {
    await keptLoan(1000);
    await M.Saving().updateOne({}, { amount: 50000 });
    await lend({ createdAt: undefined }).expect(201);
    const [first, second] = await M.Loan().find().sort({ _id: 1 });
    const snap = await snapshot();
    const other = await repay(500, { retainedAmount: 500, loanId: String(second._id) });
    expect([other.statusCode, other.body.error]).toEqual([400, 'Only K0 is kept in the bank for this loan']);
    const over = await repay(1500, { retainedAmount: 1000.01, loanId: String(first._id) });
    expect([over.statusCode, over.body.error]).toEqual([400, 'Only K1000 is kept in the bank for this loan']);
    expect((await payOut(1, second._id)).statusCode).toBe(400);
    expect(await snapshot()).toEqual(snap);
  });

  test('credit and kept money together cannot exceed the payment, and neither covers an excess', async () => {
    await keptLoan();
    await deposit(1000).expect(201);
    const snap = await snapshot();
    expect((await repay(1000, { retainedAmount: 600, creditAmount: 600 })).statusCode).toBe(400);
    expect((await repay(5000, { retainedAmount: 100, keepExcessAsCredit: true })).body.error).toMatch(/Use less kept money/);
    for (const bad of [-1, 'x', 1.001]) expect((await repay(2400, { retainedAmount: bad })).statusCode).toBe(400);
    expect(await snapshot()).toEqual(snap);
  });

  test('both pools in one payment are split kept-first and tracked separately', async () => {
    const loan = await keptLoan(2500);
    await deposit(500).expect(201);
    await repay(3000, { retainedAmount: 2500, creditAmount: 500 }).expect(200);
    const saved = await M.Loan().findById(loan._id);
    expect(saved.installments.map(i => i.payments.map(p => p.creditAmount))).toEqual([[2400], [600]]);
    expect(await kept(loan._id)).toBe(0);
    expect(await creditOf()).toBe(0);
    await check(OPENING);
    const res = await reverseMonth(loan._id, 1);
    expect([res.body.retainedRestored, res.body.creditRestored]).toEqual([2400, undefined]);
    expect(await kept(loan._id)).toBe(2400);
    await check(OPENING);
  });
});

describe('reversal, delete, edit, cycle end', () => {
  test('reversing an instalment returns kept money to the same loan; the bank moves by cash only', async () => {
    const loan = await keptLoan();
    await repay(2400, { retainedAmount: 2000 }).expect(200);
    const res = await reverseMonth(loan._id, 1);
    expect(res.statusCode).toBe(200);
    expect(res.body.retainedRestored).toBe(2000);
    expect(await bank()).toBe(OPENING);
    expect(await kept(loan._id)).toBe(4000);
    expect(await creditOf()).toBe(4000); // every row is the kept pool
    expect((await t.get('/api/member-credit/me')).body.balance).toBe(0);
    await check(OPENING);
    // Net unused again, so the untouched loan can be deleted.
    await as('admin').del(`/api/loans/${loan._id}`).expect(200);
    expect(await bank()).toBe(OPENING);
    await check(OPENING);
  });

  test('delete restores only the cash part and reverses the kept deposit', async () => {
    await ready();
    await lend({ retainedAmount: 1500 }).expect(201);
    const loan = await M.Loan().findOne();
    const before = await txCount();
    const res = await as('admin').del(`/api/loans/${loan._id}`);
    expect(res.body.message).toBe('Loan deleted successfully. K2500 restored to bank balance.');
    expect((await newTx(before)).sort()).toEqual([['loan', -4000], ['member_credit', -1500]]);
    expect(await bank()).toBe(OPENING);
    expect(await kept(loan._id)).toBe(0);
    expect(await M.Credit().countDocuments({ kind: 'reversal' })).toBe(1);
    await check(OPENING);
  });

  test('delete is refused once any kept money has been paid out', async () => {
    const loan = await keptLoan();
    await payOut(1, loan._id).expect(200);
    const snap = await snapshot();
    expect((await as('admin').del(`/api/loans/${loan._id}`)).statusCode).toBe(409);
    expect(await snapshot()).toEqual(snap);
  });

  test('a kept deposit cannot be reversed; the amount cannot be edited', async () => {
    const loan = await keptLoan();
    const snap = await snapshot();
    const row = await M.Credit().findOne();
    const res = await t.post(`/api/member-credit/${row._id}/reverse`, { cancelReason: 'x' });
    expect([res.statusCode, res.body.error]).toEqual([409, 'Pay out the kept money, or delete the loan']);
    expect((await t.put(`/api/loans/${loan._id}`, { amount: 5000 })).statusCode).toBe(400);
    expect(await snapshot()).toEqual(snap);
    await t.put(`/api/loans/${loan._id}`, { amount: '4000', notes: 'same' }).expect(200);
  });

  test('cycle end is refused and names the kept money', async () => {
    const loan = await keptLoan(2000);
    await deposit(400).expect(201);
    const res = await t.post('/api/cycle/begin-new-cycle', {});
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toContain('Bob Phiri K400, Bob Phiri K2,000 kept for loan of K4,000');
    expect(res.body.members).toEqual([expect.objectContaining({
      name: 'Bob Phiri', balance: 400, retained: [{ loanId: String(loan._id), loanAmount: 4000, balance: 2000 }],
    })]);
    expect((await M.Loan().findById(loan._id)).archived).toBeFalsy();
  });

  test('mixed history: the audit script agrees with the bank', async () => {
    const loan = await keptLoan(3000); await check(OPENING);
    await deposit(800).expect(201);
    await repay(2400, { retainedAmount: 2000, creditAmount: 300 }).expect(200); await check(OPENING);
    await payOut(500, loan._id).expect(200); await check(OPENING);
    await reverseMonth(loan._id, 1).expect(200); await check(OPENING);
    await repay(4600, { retainedAmount: 2500 }).expect(200); await check(OPENING);
    const txs = await M.Tx().find({ groupId: GROUP });
    expect(await bank()).toBeCloseTo(txs.reduce((s, x) => s + balanceEffect(x.type, x.amount), OPENING), 2);
    await M.Tx().create({ userId: BOB, groupId: GROUP, type: 'contribution', amount: OPENING });
    await M.Saving().deleteMany({});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const result = await auditGroup(GROUP, 'test', { Transaction: M.Tx(), BankBalance: M.Bank(), Savings: M.Saving(), Loan: M.Loan(), MemberCredit: M.Credit() });
    expect(result.clean).toBe(true);
    expect(result.difference).toBeCloseTo(0, 2);
  });
});

describe('recording rules', () => {
  test('without retainedAmount (or 0) nothing changes', async () => {
    await ready();
    await lend().expect(201);
    expect(await newTx(0)).toEqual([['loan', 4000]]);
    expect(await bank()).toBe(OPENING - 4000);
    expect(await M.Credit().countDocuments()).toBe(0);
  });

  test('bad amounts and revolving groups are refused with nothing written', async () => {
    await ready();
    for (const retainedAmount of [-1, 4000.01, 'x', 1.001]) await lend({ retainedAmount }).expect(400);
    expect([await M.Loan().countDocuments(), await txCount(), await bank()]).toEqual([0, 0, OPENING]);
    await M.Settings().collection.updateOne({}, { $set: { policies: { loanAccrual: 'revolving_monthly', loanLimit: 'none' } } });
    await lend({ retainedAmount: 100 }).expect(400);
    expect(await M.Loan().countDocuments()).toBe(0);
  });

  test('a failure writing the kept credit rolls the whole loan back', async () => {
    await ready();
    jest.spyOn(M.Credit(), 'create').mockRejectedValueOnce(new Error('boom'));
    await lend({ retainedAmount: 100 }).expect(500);
    expect([await M.Loan().countDocuments(), await txCount(), await bank()]).toEqual([0, 0, OPENING]);
  });
});
