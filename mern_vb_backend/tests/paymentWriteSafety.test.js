/**
 * docs/plan_payment_write_safety.md sections 1-3: savings edit validation, atomic
 * savings/fine/payout writes with rollback, fine double-pay and cancelled fines,
 * part-paid instalment reversal. Needs a replica set for transactions.
 */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => {
    const a = req.headers?.authorization || '';
    if (a.startsWith('Bearer valid-admin-token')) return { userId: 'user_admin' };
    if (a.startsWith('Bearer valid-officer-token')) return { userId: 'user_officer' };
    if (a.startsWith('Bearer valid-treasurer-token')) return { userId: 'user_treasurer' };
    if (a.startsWith('Bearer valid-member-token')) return { userId: 'user_member' };
    return {};
  },
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    const a = req.headers?.authorization || '';
    const role = a.startsWith('Bearer valid-admin-token') ? 'admin' : a.startsWith('Bearer valid-officer-token') ? 'loan_officer'
      : a.startsWith('Bearer valid-treasurer-token') ? 'treasurer' : a.startsWith('Bearer valid-member-token') ? 'member' : null;
    if (!role) return res.status(401).json({ error: 'Unauthenticated' });
    req.groupId = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
    req.memberId = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
    req.groupScope = { groupId: req.groupId };
    req.role = role;
    req.user = { id: req.memberId, role, groupId: req.groupId };
    req.isSuperAdmin = false;
    return next();
  },
}));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));

jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');

const GROUP_A = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const GROUP_B = mongoose.Types.ObjectId.createFromHexString('bbbbbbbbbbbbbbbbbbbbbbbb');
const ADMIN_ID = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const BOB_ID = mongoose.Types.ObjectId.createFromHexString('dddddddddddddddddddddddd');
const OTHER_ID = mongoose.Types.ObjectId.createFromHexString('eeeeeeeeeeeeeeeeeeeeeeee');
const M = {
  GroupMember: () => require('../models/GroupMember'),
  Loan: () => require('../models/Loans'),
  Fine: () => require('../models/Fine'),
  Saving: () => require('../models/Savings'),
  BankBalance: () => require('../models/BankBalance'),
  GroupSettings: () => require('../models/GroupSettings'),
  Transaction: () => require('../models/Transaction'),
};
const ADMIN = 'Bearer valid-admin-token';
const OFFICER = 'Bearer valid-officer-token';
const TREASURER = 'Bearer valid-treasurer-token';

let mongoServer;
let app;

beforeAll(async () => {
  mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongoServer.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/payments', require('../routes/payment'));
  app.use('/api/savings', require('../routes/savings'));
  app.use('/api/loans', require('../routes/loans'));
});
afterAll(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
afterEach(async () => {
  jest.restoreAllMocks();
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

async function seedBase() {
  await M.GroupMember().create([
    { _id: ADMIN_ID, clerkUserId: 'user_admin', groupId: GROUP_A, role: 'admin', name: 'Alice Banda', active: true, deletedAt: null },
    { _id: BOB_ID, clerkUserId: 'user_bob', groupId: GROUP_A, role: 'member', name: 'Bob Phiri', active: true, deletedAt: null },
    { _id: OTHER_ID, clerkUserId: 'user_other', groupId: GROUP_B, role: 'member', name: 'Carol Zulu', active: true, deletedAt: null },
  ]);
  await M.BankBalance().create([{ groupId: GROUP_A, balance: 0 }, { groupId: GROUP_B, balance: 0 }]);
  await M.GroupSettings().create({
    groupId: GROUP_A, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    savingsInterestRate: 10, minimumSavingsMonth1: 0, minimumSavingsMonthly: 0, maximumSavingsFirst3Months: 999999,
    savingsShortfallFine: 0, profitSharingMethod: 'proportional', lateFineType: 'fixed',
  });
}
const balance = async (g = GROUP_A) => (await M.BankBalance().findOne({ groupId: g })).balance;
const addSaving = (auth = ADMIN, body = {}) => request(app).post('/api/savings').set('Authorization', auth)
  .send({ username: 'Bob Phiri', month: 5, amount: 1000, ...body });
const edit = (id, body, auth = ADMIN) => request(app).put(`/api/savings/${id}`).set('Authorization', auth).send(body);
const failOnce = (Model, method = 'save') => jest.spyOn(Model.prototype, method).mockRejectedValueOnce(new Error('boom'));

describe('1. savings edit validation', () => {
  test('refuses fields outside the allowlist (cross-group move, archive) and changes nothing', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    for (const body of [{ groupId: String(GROUP_B) }, { archived: true }, { cancelled: true }, { userId: String(ADMIN_ID) }, { fine: 0, interestEarned: 99999 }]) {
      const res = await edit(s._id, { amount: 2000, ...body });
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/cannot be edited/);
    }
    const after = await M.Saving().findById(s._id);
    expect(String(after.groupId)).toBe(String(GROUP_A));
    expect(after.archived).toBe(false);
    expect(after.cancelled).toBe(false);
    expect(after.amount).toBe(1000);
    expect(await balance()).toBe(1000);
  });

  test('a saving in another group is not found', async () => {
    await seedBase();
    const other = await M.Saving().create({ userId: OTHER_ID, groupId: GROUP_B, month: 1, amount: 500 });
    await edit(other._id, { amount: 600 }).expect(404);
    expect((await M.Saving().findById(other._id)).amount).toBe(500);
  });

  test('a different member is refused; the same member name is accepted', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    const res = await edit(s._id, { username: 'Alice Banda' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Reverse this entry/);
    await edit(s._id, { username: 'Bob Phiri', amount: 1100, notes: 'typed and stored' }).expect(200);
  });

  test.each([[0], [-5], ['abc'], ['']])('amount %p is refused', async (amount) => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    await edit(s._id, { amount }).expect(400);
    expect((await M.Saving().findById(s._id)).amount).toBe(1000);
  });

  test.each([[0], [1.5], ['x']])('month %p is refused', async (month) => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    await edit(s._id, { month }).expect(400);
  });

  test('cancelled and archived savings cannot be edited', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    await M.Saving().updateOne({ _id: s._id }, { archived: true });
    expect((await edit(s._id, { amount: 2000 })).statusCode).toBe(400);
    await M.Saving().updateOne({ _id: s._id }, { archived: false, cancelled: true });
    expect((await edit(s._id, { amount: 2000 })).statusCode).toBe(400);
  });

  test('amount change: bank balance and one adjustment transaction move together; interest recalculated', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    const res = await edit(s._id, { amount: '1500', month: '5' });
    expect(res.statusCode).toBe(200);
    expect(res.body.saving.amount).toBe(1500);
    expect(res.body.saving.interestEarned).toBe(150);
    expect(await balance()).toBe(1500);
    const txs = await M.Transaction().find({ type: 'saving' }).sort({ _id: 1 });
    expect(txs.map(t => t.amount)).toEqual([1000, 500]);
  });

  test('an edit with no amount/month change leaves interest, fine and balance alone', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    await M.Saving().updateOne({ _id: s._id }, { interestEarned: 7 }); // sentinel
    await edit(s._id, { amount: 1000, month: 5, notes: 'x' }).expect(200);
    expect((await M.Saving().findById(s._id)).interestEarned).toBe(7);
    expect(await balance()).toBe(1000);
    expect(await M.Transaction().countDocuments({ type: 'saving' })).toBe(1);
  });

  test('loan officer: an unchanged date is fine, a changed date is refused (403)', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    const sameDay = s.date.toISOString().split('T')[0];
    await edit(s._id, { amount: 1200, date: sameDay }, OFFICER).expect(200);
    await edit(s._id, { date: '2020-01-01' }, OFFICER).expect(403);
    expect((await M.Saving().findById(s._id)).date.toISOString().split('T')[0]).toBe(sameDay);
  });

  test('rollback: if the adjustment transaction cannot be logged, saving and balance are unchanged', async () => {
    await seedBase();
    await addSaving().expect(201);
    const s = await M.Saving().findOne({});
    failOnce(M.Transaction());
    const res = await edit(s._id, { amount: 2000 });
    expect(res.statusCode).toBe(500);
    expect((await M.Saving().findById(s._id)).amount).toBe(1000);
    expect(await balance()).toBe(1000);
  });
});

describe('2. atomic writes', () => {
  test('createSaving: balance update failing leaves no saving and no transaction', async () => {
    await seedBase();
    failOnce(M.BankBalance());
    const res = await addSaving();
    expect(res.statusCode).toBe(500);
    expect(await M.Saving().countDocuments()).toBe(0);
    expect(await M.Transaction().countDocuments()).toBe(0);
    expect(await balance()).toBe(0);
  });

  test('createSaving: transaction log failing leaves no saving and no balance change', async () => {
    await seedBase();
    failOnce(M.Transaction());
    expect((await addSaving()).statusCode).toBe(500);
    expect(await M.Saving().countDocuments()).toBe(0);
    expect(await balance()).toBe(0);
  });

  test('createSaving success keeps its response shape (201 + saving)', async () => {
    await seedBase();
    const res = await addSaving();
    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual(expect.objectContaining({ amount: 1000, month: 5 }));
    expect(await balance()).toBe(1000);
  });

  const seedFine = (o = {}) => M.Fine().create({ userId: BOB_ID, groupId: GROUP_A, username: 'Bob Phiri', amount: 200, issuedBy: ADMIN_ID, ...o });
  const payFine = (fineId) => request(app).post('/api/payments/pay-fine').set('Authorization', ADMIN).send({ fineId });

  test('payFine: paying the same fine twice credits the bank once', async () => {
    await seedBase();
    const f = await seedFine();
    await payFine(f._id).expect(200);
    const second = await payFine(f._id);
    expect(second.statusCode).toBe(400);
    expect(second.body.error).toMatch(/already paid/);
    expect(await balance()).toBe(200);
    expect(await M.Transaction().countDocuments({ type: 'fine' })).toBe(1);
  });

  test('payFine: two simultaneous payments, one wins', async () => {
    await seedBase();
    const f = await seedFine();
    const results = await Promise.all([payFine(f._id), payFine(f._id)]);
    expect(results.filter(r => r.statusCode === 200)).toHaveLength(1);
    expect(await balance()).toBe(200);
    expect(await M.Transaction().countDocuments({ type: 'fine' })).toBe(1);
  });

  test('payFine: a cancelled fine cannot be paid', async () => {
    await seedBase();
    const f = await seedFine({ cancelled: true });
    const res = await payFine(f._id);
    expect(res.statusCode).toBe(400);
    expect(await balance()).toBe(0);
  });

  test('payFine: another group\'s fine is not found', async () => {
    await seedBase();
    const f = await seedFine({ groupId: GROUP_B, userId: OTHER_ID });
    await payFine(f._id).expect(404);
  });

  test.each([['balance update', () => failOnce(M.BankBalance())], ['transaction log', () => failOnce(M.Transaction())]])(
    'payFine: %s failing rolls everything back', async (_n, arm) => {
      await seedBase();
      const f = await seedFine();
      arm();
      expect((await payFine(f._id)).statusCode).toBe(500);
      const after = await M.Fine().findById(f._id);
      expect(after.paid).toBe(false);
      expect(after.paymentTransactionId).toBeUndefined();
      expect(await balance()).toBe(0);
      expect(await M.Transaction().countDocuments()).toBe(0);
    });

  test('unpaid fines list leaves out cancelled fines', async () => {
    await seedBase();
    await seedFine();
    await seedFine({ cancelled: true, note: 'voided' });
    const res = await request(app).get('/api/payments/unpaid-fines').set('Authorization', ADMIN).expect(200);
    expect(res.body).toHaveLength(1);
  });

  test('void then re-read: voidFine responds after commit with the cancelled fine', async () => {
    await seedBase();
    const f = await seedFine();
    const res = await request(app).put(`/api/payments/fines/${f._id}/void`).set('Authorization', ADMIN).send({ cancelReason: 'mistake' });
    expect(res.statusCode).toBe(200);
    expect(res.body.fine.cancelled).toBe(true);
    expect((await M.Fine().findById(f._id)).cancelled).toBe(true);
  });

  describe('payout', () => {
    const payout = (body, auth = ADMIN) => request(app).post('/api/payments/payout').set('Authorization', auth).send(body);

    test('the form shape (username) records the payout against that member', async () => {
      await seedBase();
      await M.BankBalance().updateOne({ groupId: GROUP_A }, { balance: 5000 });
      const res = await payout({ username: 'Bob Phiri', amount: 1200, note: 'share-out' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ message: 'Payout recorded', amount: 1200 });
      expect(await balance()).toBe(3800);
      const tx = await M.Transaction().findOne({ type: 'payout' });
      expect(String(tx.userId)).toBe(String(BOB_ID));
      expect(tx.amount).toBe(1200);
    });

    test('userId of a member of this group also works', async () => {
      await seedBase();
      await payout({ userId: String(BOB_ID), amount: 100 }).expect(200);
      expect(await balance()).toBe(-100);
    });

    test.each([[0], [-1], ['abc'], [undefined], [null]])('amount %p is refused', async (amount) => {
      await seedBase();
      await payout({ username: 'Bob Phiri', amount }).expect(400);
      expect(await balance()).toBe(0);
    });

    test('no member, unknown member, or a member of another group is refused', async () => {
      await seedBase();
      await payout({ amount: 100 }).expect(400);
      await payout({ username: 'Nobody', amount: 100 }).expect(400);
      await payout({ userId: String(OTHER_ID), amount: 100 }).expect(400);
      await payout({ username: 'Carol Zulu', amount: 100 }).expect(400);
      expect(await balance()).toBe(0);
      expect(await M.Transaction().countDocuments()).toBe(0);
    });

    test.each([['balance update', () => failOnce(M.BankBalance())], ['transaction log', () => failOnce(M.Transaction())]])(
      '%s failing leaves the balance untouched', async (_n, arm) => {
        await seedBase();
        arm();
        expect((await payout({ username: 'Bob Phiri', amount: 100 })).statusCode).toBe(500);
        expect(await balance()).toBe(0);
        expect(await M.Transaction().countDocuments()).toBe(0);
      });
  });
});

describe('3. reversing a part-paid instalment', () => {
  const insts = () => [
    { month: 1, principal: 2500, interest: 1000, total: 3500 },
    { month: 2, principal: 2500, interest: 750, total: 3250 },
  ];
  const seedLoan = (o = {}) => M.Loan().create({
    userId: BOB_ID, groupId: GROUP_A, amount: 5000, durationMonths: 2, interestRate: 10, interestMethod: 'reducing',
    installments: insts(), ...o,
  });
  const repay = (amount) => request(app).post('/api/payments/repayment').set('Authorization', ADMIN)
    .send({ username: 'Bob Phiri', amount, receivedAt: '2026-11-14T05:24' });
  const reverse = (loanId, month) => request(app).put(`/api/loans/${loanId}/installments/${month}/reverse`).set('Authorization', ADMIN);

  test('takes back exactly paidAmount: balance, one negative transaction, payments cleared, linkedFines reported', async () => {
    await seedBase();
    await M.GroupSettings().updateOne({ groupId: GROUP_A }, { partialPaymentFineAmount: 500 });
    const loan = await seedLoan();
    await repay(1000).expect(200);
    await repay(1200).expect(200); // part-paid 2200 of 3500
    expect(await balance()).toBe(2200);
    const res = await reverse(loan._id, 1);
    expect(res.statusCode).toBe(200);
    expect(res.body.reversedAmount).toBe(2200);
    expect(res.body.linkedFines).toBe(1);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].paidAmount).toBe(0);
    expect(l.installments[0].paid).toBe(false);
    expect(l.installments[0].payments).toHaveLength(0);
    expect(l.fullyPaid).toBe(false);
    expect(await balance()).toBe(0);
    const neg = await M.Transaction().find({ type: 'loan_payment', amount: { $lt: 0 } });
    expect(neg).toHaveLength(1);
    expect(neg[0].amount).toBe(-2200);
    // the automatic fine is not voided
    expect((await M.Fine().findOne({ loanId: loan._id })).cancelled).toBe(false);
  });

  test('a fully paid instalment still reverses as before (linkedFines 0)', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay(3500).expect(200);
    const res = await reverse(loan._id, 1);
    expect(res.statusCode).toBe(200);
    expect(res.body.reversedAmount).toBe(3500);
    expect(res.body.linkedFines).toBe(0);
    expect(await balance()).toBe(0);
  });

  test('legacy paid row without paidAmount falls back to the instalment total', async () => {
    await seedBase();
    await M.BankBalance().updateOne({ groupId: GROUP_A }, { balance: 3500 });
    const loan = await seedLoan();
    await M.Loan().collection.updateOne({ _id: loan._id }, { $set: { 'installments.0.paid': true }, $unset: { 'installments.0.paidAmount': '' } });
    const res = await reverse(loan._id, 1);
    expect(res.body.reversedAmount).toBe(3500);
    expect(await balance()).toBe(0);
  });

  test('refusals: nothing paid (400), unknown month (404), unknown loan (404), archived (400), revolving (400)', async () => {
    await seedBase();
    const loan = await seedLoan();
    expect((await reverse(loan._id, 1)).statusCode).toBe(400);
    expect((await reverse(loan._id, 9)).statusCode).toBe(404);
    expect((await reverse(new mongoose.Types.ObjectId(), 1)).statusCode).toBe(404);
    expect((await reverse('not-an-id', 1)).statusCode).toBe(404);

    await repay(1000).expect(200);
    await M.Loan().updateOne({ _id: loan._id }, { archived: true });
    expect((await reverse(loan._id, 1)).statusCode).toBe(400);
    expect(await balance()).toBe(1000);

    const rev = await seedLoan({ accrualMode: 'revolving', principalBalance: 100, installments: [], entries: [] });
    expect((await reverse(rev._id, 1)).statusCode).toBe(400);
  });

  test('rollback: a failing balance update leaves the instalment as it was', async () => {
    await seedBase();
    const loan = await seedLoan();
    await repay(1000).expect(200);
    failOnce(M.BankBalance());
    expect((await reverse(loan._id, 1)).statusCode).toBe(500);
    const l = await M.Loan().findById(loan._id);
    expect(l.installments[0].paidAmount).toBe(1000);
    expect(l.installments[0].payments).toHaveLength(1);
    expect(await balance()).toBe(1000);
  });
});

describe('savings: treasurer access and stored notes', () => {
  test('a treasurer can record and back-date a saving; a member cannot record one', async () => {
    await seedBase();
    await addSaving(TREASURER).expect(201);
    await addSaving(TREASURER, { date: '2026-11-10' }).expect(201);
    await addSaving('Bearer valid-member-token').expect(403);
    expect(await balance()).toBe(2000);
  });

  test('notes are stored on create, kept when not sent, changed and cleared on edit', async () => {
    await seedBase();
    const id = (await addSaving(ADMIN, { notes: '  K400 left from loan  ' }).expect(201)).body._id;
    const notes = async () => (await M.Saving().findById(id)).notes;
    expect(await notes()).toBe('K400 left from loan');
    await edit(id, { amount: 1200 }).expect(200);
    expect(await notes()).toBe('K400 left from loan');
    await edit(id, { notes: 'corrected' }).expect(200);
    expect(await notes()).toBe('corrected');
    await edit(id, { notes: '' }).expect(200);
    expect(await notes()).toBeUndefined();
  });

  test('notes that are not text or are too long are refused and nothing is written', async () => {
    await seedBase();
    await addSaving(ADMIN, { notes: { $gt: '' } }).expect(400);
    await addSaving(ADMIN, { notes: 'x'.repeat(1001) }).expect(400);
    expect(await M.Saving().countDocuments()).toBe(0);
    expect(await balance()).toBe(0);
  });
});

describe('loan edit: a part payment is never dropped', () => {
  test('amount and duration edits are refused while an instalment is part paid', async () => {
    await seedBase();
    const inst = (month) => ({ month, principal: 2000, interest: 200, total: 2200, paidAmount: month === 1 ? 500 : 0, payments: month === 1 ? [{ amount: 500 }] : [] });
    const loan = await M.Loan().create({ userId: BOB_ID, groupId: GROUP_A, amount: 4000, durationMonths: 2, interestRate: 10, installments: [inst(1), inst(2)] });
    for (const body of [{ amount: 6000 }, { interestRate: 5 }, { durationMonths: 3 }]) {
      const res = await request(app).put(`/api/loans/${loan._id}`).set('Authorization', ADMIN).send(body);
      expect(res.statusCode).toBe(400);
    }
    const after = await M.Loan().findById(loan._id);
    expect(after.installments[0].paidAmount).toBe(500);
    expect(after.installments[0].payments).toHaveLength(1);
    expect(after.installments).toHaveLength(2);
    expect(await balance()).toBe(0);
  });

  test('the old mark-as-paid route is gone', async () => {
    await seedBase();
    const loan = await M.Loan().create({ userId: BOB_ID, groupId: GROUP_A, amount: 2000, durationMonths: 1, interestRate: 10, installments: [{ month: 1, principal: 2000, interest: 200, total: 2200 }] });
    const res = await request(app).put('/api/loans/repay').set('Authorization', ADMIN).send({ username: 'Bob Phiri', loanId: loan._id, month: 1, paymentDate: new Date() });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect((await M.Loan().findById(loan._id)).installments[0].paid).toBe(false);
  });
});
