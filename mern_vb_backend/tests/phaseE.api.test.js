/** docs/plan_kamesha_phase_e.md: arrears interest through the penalty review, savings interest, loan term. */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => ({ userId: req.headers?.authorization?.replace('Bearer ', '') }),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    const token = (req.headers?.authorization || '').replace('Bearer ', '');
    const roles = { admin: 'admin', treasurer: 'treasurer', officer: 'loan_officer', member: 'member', otherTreasurer: 'treasurer', offTreasurer: 'treasurer' };
    if (!roles[token]) return res.status(401).json({ error: 'Unauthenticated' });
    const group = { otherTreasurer: 'bbbbbbbbbbbbbbbbbbbbbbbb', offTreasurer: 'ffffffffffffffffffffffff' }[token] || 'aaaaaaaaaaaaaaaaaaaaaaaa';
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

const GROUP = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const OTHER = mongoose.Types.ObjectId.createFromHexString('bbbbbbbbbbbbbbbbbbbbbbbb');
const OFF = mongoose.Types.ObjectId.createFromHexString('ffffffffffffffffffffffff');
const OFFICER = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const M = {
  Member: () => require('../models/GroupMember'), Loan: () => require('../models/Loans'), Fine: () => require('../models/Fine'),
  Saving: () => require('../models/Savings'), Bank: () => require('../models/BankBalance'), Settings: () => require('../models/GroupSettings'),
  Tx: () => require('../models/Transaction'), Cycle: () => require('../models/Cycle'), Review: () => require('../models/PenaltyReview'),
};
const at = (s) => new Date(`${s}+02:00`);

const PENALTY = {
  enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
  nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
};
const SETTINGS = {
  groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing', defaultLoanDuration: 2, loanLimitMultiplier: 10,
  latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200, savingsInterestRate: 10, minimumSavingsMonth1: 1000,
  minimumSavingsMonthly: 1000, maximumSavingsFirst3Months: 999999, savingsShortfallFine: 500, profitSharingMethod: 'proportional',
};


let server; let app;
beforeAll(async () => {
  // "Today" is Saturday 21 Nov 2026, after the 14 Nov meeting.
  jest.useFakeTimers({ now: at('2026-11-21T10:00:00'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/penalty-reviews', require('../routes/penaltyReviews'));
  app.use('/api/savings', require('../routes/savings'));
  app.use('/api/loans', require('../routes/loans'));
  await M.Review().init();
  await M.Cycle().init();
});
afterAll(async () => { jest.useRealTimers(); await mongoose.disconnect(); await server.stop(); });
afterEach(async () => {
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

const as = (token) => ({
  get: (u) => request(app).get(u).set('Authorization', `Bearer ${token}`),
  post: (u, b) => request(app).post(u).set('Authorization', `Bearer ${token}`).send(b),
  put: (u, b) => request(app).put(u).set('Authorization', `Bearer ${token}`).send(b),
  patch: (u, b) => request(app).patch(u).set('Authorization', `Bearer ${token}`).send(b),
});
const t = as('treasurer');
const officer = as('officer');
const run = (date) => t.post('/api/penalty-reviews/run', { meetingDate: date });
const arrearsOf = (review, name = 'Idah') => review.lines.find(l => l.username === name && l.kind === 'arrears_interest');

const inst = (month, interest, extra = {}) => ({ month, principal: 12500, interest, total: 12500 + interest, paidAmount: 0, paid: false, payments: [], penalties: { lateInterest: 0 }, ...extra });
// Idah, after the October meeting's inputs: K50,000, 4 months from July (see the plan table).
const idahInstalments = () => [
  inst(1, 5000, { paidAmount: 17500, paid: true, payments: [{ amount: 17500, receivedAt: at('2026-08-05T10:00:00') }] }),
  inst(2, 4000, { paidAmount: 1000, payments: [{ amount: 1000, receivedAt: at('2026-09-05T10:00:00') }], penalties: { lateInterest: 250 } }),
  inst(3, 4087.5, { penalties: { lateInterest: 1587.5 } }),
  inst(4, 1250),
];

async function seed({ arrears = 'previous_balance', mode = 'flat_once', extraSettings = {} } = {}) {
  const [idah, patricia] = await M.Member().create([
    { groupId: GROUP, role: 'member', name: 'Idah' }, { groupId: GROUP, role: 'member', name: 'Patricia Ngandu' },
  ]);
  await M.Member().create([{ _id: OFFICER, groupId: GROUP, role: 'treasurer', name: 'Tina Officer', active: false }]);
  await M.Bank().create([{ groupId: GROUP, balance: 5000 }]);
  await M.Settings().create([{ groupId: GROUP, ...SETTINGS, policies: { arrearsInterest: arrears, savingsInterest: mode }, penaltyRules: PENALTY, ...extraSettings }]);
  await M.Cycle().create({ groupId: GROUP, cycleNumber: 1, startDate: at('2026-07-01T00:00:00'), endDate: at('2027-01-01T00:00:00'), settingsSnapshot: {} });
  return { idah, patricia };
}
const makeLoan = (userId, installments, extra = {}) => M.Loan().create({
  userId, groupId: GROUP, amount: 50000, durationMonths: 4, interestRate: 10, createdAt: at('2026-07-05T10:00:00'), installments, ...extra,
});
// Idah's October meeting is 10 Oct 2026. Her unpaid fines (K2,450 on this loan) enter the base.
async function seedIdah(opts) {
  const { idah, patricia } = await seed(opts);
  const loan = await makeLoan(idah._id, idahInstalments());
  await M.Fine().create({ groupId: GROUP, userId: idah._id, username: 'Idah', amount: 2450, issuedBy: OFFICER, loanId: loan._id, installmentMonth: 2 });
  return { idah, patricia, loan };
}
const counts = async () => ({ bank: (await M.Bank().findOne({ groupId: GROUP })).balance, tx: await M.Tx().countDocuments(), fines: await M.Fine().countDocuments() });

describe('arrears_interest in the penalty review', () => {
  it('proposes the add-on, with its basis, for the October meeting (Idah: K3,453.75)', async () => {
    await seedIdah();
    // The instalment penalties on inst 2 are paid-up arrears here: paid 18,500 in total.
    await M.Loan().updateOne({ groupId: GROUP }, { $set: { 'installments.1.paidAmount': 1000 } });
    const r = (await run('2026-10-10').expect(201)).body.review;
    const line = arrearsOf(r);
    expect(line).toMatchObject({ installmentMonth: 4, proposedAmount: 3453.75, decision: 'pending' });
    expect(line.basis).toMatchObject({ base: 47037.5, formulaInterest: 4703.75, scheduledInterest: 1250, olderUnpaidPenalties: 2450 });
    expect(r.totals).toMatchObject({ interestLines: 1, interestProposed: 3453.75 });
  });

  it('proposes nothing in schedule mode', async () => {
    await seedIdah({ arrears: 'schedule' });
    const r = (await run('2026-10-10').expect(201)).body.review;
    expect(r.lines.filter(l => l.kind === 'arrears_interest')).toHaveLength(0);
  });

  it('skips revolving loans', async () => {
    const { idah } = await seed();
    await makeLoan(idah._id, [], { accrualMode: 'revolving', principalBalance: 50000 });
    const r = (await run('2026-10-10').expect(201)).body.review;
    expect(r.lines.filter(l => l.kind === 'arrears_interest')).toHaveLength(0);
  });

  it('proposes nothing for a loan with no instalment the month after the meeting (O-E1)', async () => {
    await seedIdah();
    const r = (await run('2026-11-14').expect(201)).body.review;
    expect(r.lines.filter(l => l.kind === 'arrears_interest')).toHaveLength(0);
  });

  it('apply adds interest to the instalment and creates no Fine, Transaction or bank change', async () => {
    const { loan } = await seedIdah();
    // Instalment 4 already marked paid: the add-on reopens it.
    await M.Loan().updateOne({ _id: loan._id }, { $set: { 'installments.3.paid': true } });
    const r = (await run('2026-10-10').expect(201)).body.review;
    const addOn = arrearsOf(r).proposedAmount;
    expect(addOn).toBe(3453.75);
    for (const l of r.lines) await t.patch(`/api/penalty-reviews/${r._id}/lines/${l._id}`, { decision: 'approved' }).expect(200);
    const fineLines = r.lines.filter(l => l.kind !== 'arrears_interest' && l.proposedAmount > 0).length;
    const before = await counts();
    const res = await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(200);
    expect(res.body).toMatchObject({ finesCreated: fineLines, interestAdded: addOn, loansChanged: 1 });
    expect(res.body.message).toMatch(/K3,453\.75 interest added to 1 loan/);
    const after = await counts();
    expect(after.bank).toBe(before.bank);
    expect(after.tx).toBe(before.tx);
    expect(after.fines).toBe(before.fines + fineLines);
    const saved = await M.Loan().findById(loan._id);
    expect(saved.installments[3]).toMatchObject({ interest: 4703.75, total: 17203.75, paid: false, paidAmount: 0 });
    expect(saved.installments[3].penalties.lateInterest).toBe(3453.75);
    expect(saved.fullyPaid).toBe(false);
    const applied = res.body.review.lines.find(l => l.kind === 'arrears_interest');
    expect(applied.appliedTo).toMatchObject({ loanId: String(loan._id), installmentMonth: 4 });
    expect(applied.fineId).toBeUndefined();
  });

  it('a waiver changes nothing, and an edit applies the officer\'s amount', async () => {
    const { loan } = await seedIdah();
    const r = (await run('2026-10-10').expect(201)).body.review;
    for (const l of r.lines) {
      const body = l.kind === 'arrears_interest' ? { decision: 'waived', reason: 'Agreed at the meeting' } : { decision: 'approved' };
      await t.patch(`/api/penalty-reviews/${r._id}/lines/${l._id}`, body).expect(200);
    }
    await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(200);
    const saved = await M.Loan().findById(loan._id);
    expect(saved.installments[3]).toMatchObject({ interest: 1250, total: 13750 });
    expect(saved.installments[3].penalties.lateInterest).toBe(0);

    await M.Review().deleteMany({});
    const r2 = (await run('2026-10-10').expect(201)).body.review;
    for (const l of r2.lines) {
      const body = l.kind === 'arrears_interest' ? { decision: 'edited', amount: 1000, reason: 'Capped' } : { decision: 'approved' };
      await t.patch(`/api/penalty-reviews/${r2._id}/lines/${l._id}`, body).expect(200);
    }
    await t.post(`/api/penalty-reviews/${r2._id}/apply`).expect(200);
    expect((await M.Loan().findById(loan._id)).installments[3]).toMatchObject({ interest: 2250, total: 14750 });
  });

  it('a re-run keeps an unchanged decision and resets one whose amount changed', async () => {
    const { loan } = await seedIdah();
    const r = (await run('2026-10-10').expect(201)).body.review;
    const line = arrearsOf(r);
    await t.patch(`/api/penalty-reviews/${r._id}/lines/${line._id}`, { decision: 'approved' }).expect(200);
    const same = (await run('2026-10-10').expect(200)).body.review;
    expect(arrearsOf(same)).toMatchObject({ _id: line._id, decision: 'approved', finalAmount: 3453.75 });
    // A late payment lowers the base, so the add-on changes and the decision goes back to pending.
    await M.Loan().updateOne({ _id: loan._id }, { $set: { 'installments.2.paidAmount': 2000, 'installments.2.payments': [{ amount: 2000, receivedAt: at('2026-10-02T10:00:00') }] } });
    const changed = (await run('2026-10-10').expect(200)).body.review;
    expect(arrearsOf(changed)).toMatchObject({ _id: line._id, decision: 'pending', note: expect.stringMatching(/basis changed/) });
    expect(arrearsOf(changed).proposedAmount).toBeLessThan(3453.75);
  });

  it('refuses an amount, duration or rate edit on a loan with an add-on, but allows notes', async () => {
    const { loan } = await seedIdah();
    const res = await officer.put(`/api/loans/${loan._id}`, { amount: 60000 }).expect(400);
    expect(res.body.error).toMatch(/interest added by a penalty review/);
    await officer.put(`/api/loans/${loan._id}`, { durationMonths: 3 }).expect(400);
    await officer.put(`/api/loans/${loan._id}`, { notes: 'ok' }).expect(200);
  });

  it("Patricia Ngandu's October penalty stays K2,250 after the add-on", async () => {
    const { patricia } = await seed();
    await makeLoan(patricia._id, [
      inst(1, 5000, { paidAmount: 17500, paid: true, payments: [{ amount: 17500, receivedAt: at('2026-08-05T10:00:00') }] }),
      inst(2, 3750), inst(3, 4125, { penalties: { lateInterest: 1625 } }), inst(4, 1250),
    ]);
    const r = (await run('2026-10-10').expect(201)).body.review;
    const penalty = r.lines.find(l => l.username === 'Patricia Ngandu' && l.kind === 'missed_instalment' && l.installmentMonth === 3);
    expect(penalty.proposedAmount).toBe(2250);
  });
});

describe('time-weighted savings interest through the API', () => {
  const save = (body) => t.post('/api/savings', { month: 1, ...body });
  it('create and edit weight by months left; flat_once is unchanged', async () => {
    await seed({ mode: 'time_weighted' });
    const july = (await save({ username: 'Idah', amount: 5000 }).expect(201)).body;
    expect(july.interestEarned ?? (await M.Saving().findOne())?.interestEarned).toBe(2500);
    const dec = await save({ username: 'Idah', month: 6, amount: 1000 });
    expect(dec.status).toBe(201);
    const docs = await M.Saving().find().sort({ month: 1 });
    expect(docs.map(d => d.interestEarned)).toEqual([2500, 0]);
    // Editing the amount recomputes; the bank moves by the saving only.
    await t.put(`/api/savings/${docs[0]._id}`, { amount: 4000 }).expect(200);
    expect((await M.Saving().findById(docs[0]._id)).interestEarned).toBe(2000);
    // Editing the month recomputes too.
    await t.put(`/api/savings/${docs[0]._id}`, { month: 2 }).expect(200);
    expect((await M.Saving().findById(docs[0]._id)).interestEarned).toBe(1600);
  });
  it('flat_once keeps amount x rate whatever the month', async () => {
    await seed({ mode: 'flat_once' });
    await save({ username: 'Idah', month: 6, amount: 1000 }).expect(201);
    expect((await M.Saving().findOne()).interestEarned).toBe(100);
  });
});

describe('loan term by amount through the API', () => {
  const bands = [{ maxAmount: 2000, months: 1 }, { maxAmount: 5000, months: 2 }, { maxAmount: 19999, months: 3 }, { maxAmount: null, months: 4 }];
  const lend = (body) => officer.post('/api/loans', { username: 'Idah', ...body });
  async function seedWithSavings(extra = {}) {
    const { idah } = await seed({ extraSettings: { loanTermByAmount: bands, defaultLoanDuration: 6, ...extra } });
    await M.Saving().create({ userId: idah._id, groupId: GROUP, month: 1, amount: 50000, date: at('2026-07-20T00:00:00') });
    return idah;
  }
  it('takes the term from the amount, and a duration the officer sends still wins', async () => {
    await seedWithSavings();
    expect((await lend({ amount: 2000 }).expect(201)).body.durationMonths).toBe(1);
    expect((await lend({ amount: 2001 }).expect(201)).body.durationMonths).toBe(2);
    expect((await lend({ amount: 5001 }).expect(201)).body.durationMonths).toBe(3);
    expect((await lend({ amount: 20000 }).expect(201)).body.durationMonths).toBe(4);
    const custom = (await lend({ amount: 20000, duration: 2 }).expect(201)).body;
    expect(custom.durationMonths).toBe(2);
    expect(custom.installments).toHaveLength(2);
  });
  it('without bands the default duration applies', async () => {
    await seedWithSavings({ loanTermByAmount: [] });
    expect((await lend({ amount: 2000 }).expect(201)).body.durationMonths).toBe(6);
  });
});
