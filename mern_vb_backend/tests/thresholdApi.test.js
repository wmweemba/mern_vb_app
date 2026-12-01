/** docs/plan_kamesha_phase_d.md Part 2: threshold endpoints and forced loans. */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => ({ userId: req.headers?.authorization?.replace('Bearer ', '') }),
}));
// The real requireRole runs here, so role refusals are genuine.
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


const Th = () => require('../models/Threshold');
const loanOf = (userId, amount, extra = {}) => M.Loan().create({
  userId, groupId: GROUP, amount, durationMonths: 2, interestRate: 10, installments: [], createdAt: new Date('2026-07-15'), ...extra,
});
// Tina has borrowed 1000, Bob 3000 (one repaid), Carol nothing. Pot 5000: T = 3000.
async function ready({ cash = 10000, policy = 'threshold' } = {}) {
  await seed();
  await M.Settings().updateOne({}, { 'policies.forcedBorrowing': policy, loanLimitMultiplier: 1 });
  await M.Bank().updateOne({ groupId: GROUP }, { balance: cash });
  await loanOf(OFFICER_ID, 1000);
  await loanOf(BOB, 2000, { fullyPaid: true });
  await loanOf(BOB, 1000, { createdAt: new Date('2026-08-15') });
  await loanOf(CAROL, 9999, { archived: true });
}
const body = (extra = {}) => ({ pot: 5000, excludedUserIds: [], noteLines: [{ label: 'Bank balance', amount: 10 }], retained: {}, ...extra });
const saveDraft = (extra, who = t) => who.put('/api/threshold', body(extra));
const issue = (who = t, payload = {}) => who.post('/api/threshold/issue', payload);
const state = async () => ({
  bank: await bank(), tx: await M.Tx().countDocuments(), loans: await M.Loan().countDocuments(),
  credit: await M.Credit().countDocuments(), thresholds: JSON.stringify(await Th().find().lean()),
});

test('inputs: borrowing this cycle (repaid included, archived not) and note prefills', async () => {
  await ready();
  await deposit(300, { purpose: 'future_savings' }).expect(201);
  await deposit(100, { purpose: 'general' }).expect(201);
  await save(150, { creditAmount: 150 }).expect(201); // spends other credit first
  const res = await t.get('/api/threshold/inputs');
  expect(res.statusCode).toBe(200);
  expect(res.body.members.map(m => [m.name, m.borrowed])).toEqual([['Bob Phiri', 3000], ['Carol Zulu', 0], ['Tina Officer', 1000]]);
  expect(res.body.members[0].monthly).toEqual([{ month: '2026-07', amount: 2000 }, { month: '2026-08', amount: 1000 }]);
  expect(res.body.noteLines.map(l => l.amount)).toEqual([await bank(), 0, 250, 0]);
  expect(res.body.threshold).toBeNull();
});

test('preview writes nothing', async () => {
  await ready();
  const before = await state();
  const res = await t.post('/api/threshold/preview', body());
  expect(res.statusCode).toBe(200);
  expect(res.body.threshold).toBe(3000);
  expect(res.body.members.map(m => m.forcedAmount)).toEqual([0, 3000, 2000]);
  expect(await state()).toEqual(before);
  await t.post('/api/threshold/preview', body({ pot: 0 })).expect(400);
  await t.post('/api/threshold/preview', body({ excludedUserIds: [BOB, CAROL, OFFICER_ID].map(String) })).expect(400);
});

test('save never compares the pot with the bank, recomputes, and replaces the draft', async () => {
  await ready({ cash: 0 });
  await saveDraft({ pot: 1000000, threshold: 1, members: [] }).expect(200);
  const res = await saveDraft({ excludedUserIds: [String(CAROL)] });
  expect(res.statusCode).toBe(200);
  expect(await Th().countDocuments()).toBe(1);
  const doc = await Th().findOne();
  expect([doc.status, doc.threshold, doc.totals.forced, doc.cycleNumber]).toEqual(['draft', 4500, 5000, 1]);
  expect(doc.members.find(m => String(m.userId) === String(CAROL))).toMatchObject({ excluded: true, forcedAmount: 0 });
  await saveDraft({ retained: { [CAROL]: 3000.01 } }).expect(400);
  await saveDraft({ retained: { [BOB]: 1 } }).expect(400);
});

test('old-shape documents are ignored', async () => {
  await ready();
  await Th().collection.insertMany([{ groupId: GROUP, cycle: 'a' }, { groupId: GROUP, cycle: 'b' }]);
  expect((await t.get('/api/threshold/inputs')).body.threshold).toBeNull();
  await saveDraft().expect(200);
});

test('issue: forced one-month loans at 10%, no loan limit, cash-only bank movement', async () => {
  await ready();
  await saveDraft({ retained: { [CAROL]: 1000 } }).expect(200);
  const txBefore = await M.Tx().countDocuments();
  const res = await issue();
  expect(res.statusCode).toBe(201);
  const loans = await M.Loan().find({ forced: true }).sort({ amount: 1 });
  expect(loans.map(l => [l.amount, l.durationMonths, l.interestRate, String(l.userId)])).toEqual(
    [[2000, 1, 10, String(OFFICER_ID)], [3000, 1, 10, String(CAROL)]]); // neither has savings
  expect(loans[1].installments.map(i => [i.principal, i.interest])).toEqual([[3000, 300]]);
  expect(String(loans[0].thresholdId)).toBe(res.body.threshold._id);
  const txs = (await M.Tx().find()).slice(txBefore).map(x => [x.type, x.amount]).sort();
  expect(txs).toEqual([['loan', 2000], ['loan', 3000], ['member_credit', 1000]]);
  expect(await bank()).toBe(6000);
  const doc = await Th().findOne();
  expect(doc.status).toBe('issued');
  expect(doc.totals.retained).toBe(1000);
  expect(doc.members.filter(m => m.loanId)).toHaveLength(2);
  await check(10000);

  const before = await state();
  await saveDraft().expect(409);
  await issue().expect(409);
  expect(await state()).toEqual(before);

  // Deleting an untouched forced loan unlinks it; the threshold stays issued.
  await as('admin').del(`/api/loans/${loans[1]._id}`).expect(200);
  const after = await Th().findOne();
  expect([after.status, after.members.filter(m => m.loanId).length]).toEqual(['issued', 1]);
  expect(await bank()).toBe(8000);
  await check(10000);
});

test('two simultaneous issues create one set of loans', async () => {
  await ready();
  await saveDraft().expect(200);
  const results = await Promise.all([issue(), issue(as('admin'))]);
  expect(results.map(r => r.statusCode).sort()).toEqual([201, 409]);
  expect(await M.Loan().countDocuments({ forced: true })).toBe(2);
  expect(await bank()).toBe(5000);
});

test('issue refuses when borrowing changed, the draft moved on, or there is no draft', async () => {
  await ready();
  await issue().expect(404);
  await saveDraft().expect(200);
  const stale = await issue(t, { expectedUpdatedAt: '2020-01-01T00:00:00.000Z' });
  expect(stale.statusCode).toBe(409);
  await loanOf(CAROL, 500);
  const before = await state();
  const res = await issue();
  expect([res.statusCode, res.body.error]).toEqual([409, 'Borrowing changed since this was saved: review and save again']);
  expect(await state()).toEqual(before);
});

test('cash check uses the cash part only', async () => {
  await ready({ cash: 3999 });
  await saveDraft().expect(200);
  const before = await state();
  const res = await issue();
  expect(res.statusCode).toBe(409);
  expect(res.body).toMatchObject({ cashNeeded: 5000, bankBalance: 3999 });
  expect(await state()).toEqual(before);
  // Keeping K1,001 brings the cash within the bank, but all K5,000 must still be
  // covered or confirmed.
  await saveDraft({ retained: { [CAROL]: 1001 } }).expect(200);
  expect((await issue()).body).toMatchObject({ cashNeeded: 3999, shortfall: 1001 });
  await issue(t, { confirmOverLend: 1001 }).expect(201);
  expect(await bank()).toBe(0);
});

test('no confirmation can pay out more than the bank holds', async () => {
  await ready({ cash: 3999 });
  await saveDraft().expect(200);
  const before = await state();
  const res = await issue(t, { confirmOverLend: 1001 });
  expect([res.statusCode, res.body.error]).toEqual([409, 'Not enough cash: these loans pay out K5,000 but the bank balance is K3,999']);
  expect(await state()).toEqual(before);
});

test('a failure on the last loan writes nothing', async () => {
  await ready();
  await saveDraft({ retained: { [CAROL]: 1000 } }).expect(200);
  const before = await state();
  const original = M.Loan().prototype.save;
  let calls = 0;
  jest.spyOn(M.Loan().prototype, 'save').mockImplementation(function save(...args) {
    calls += 1;
    if (calls === 2) return Promise.reject(new Error('boom'));
    return original.apply(this, args);
  });
  await issue().expect(500);
  expect(calls).toBe(2);
  expect(await state()).toEqual(before);
});

test('404 when the policy is off; 400 for revolving; members get 403', async () => {
  await ready({ policy: 'none' });
  for (const res of [await t.get('/api/threshold/inputs'), await t.post('/api/threshold/preview', body()), await saveDraft(), await issue()]) {
    expect([res.statusCode, res.body.error]).toEqual([404, 'Forced borrowing is not turned on for this group']);
  }
  await M.Settings().updateOne({}, { 'policies.forcedBorrowing': 'threshold' });
  const member = as('member');
  for (const res of [await member.get('/api/threshold/inputs'), await saveDraft({}, member), await issue(member)]) {
    expect(res.statusCode).toBe(403);
  }
  for (const who of ['admin', 'treasurer', 'officer']) await as(who).get('/api/threshold/inputs').expect(200);
  await M.Settings().updateOne({}, { 'policies.loanAccrual': 'revolving_monthly' });
  await t.get('/api/threshold/inputs').expect(400);
});

test("another group's threshold is invisible", async () => {
  await ready();
  await saveDraft().expect(200);
  const other = await M.Settings().findOne().lean();
  delete other._id;
  await M.Settings().create({ ...other, groupId: OTHER_GROUP });
  const o = as('otherTreasurer');
  const res = await o.get('/api/threshold/inputs');
  expect(res.body.threshold).toBeNull();
  expect(res.body.members.map(m => m.name)).toEqual(['Dan Other']);
  await issue(o).expect(404);
  expect((await Th().findOne()).status).toBe('draft');
});

// Money already kept in the bank for a loan of someone who has left, so the loan does
// not enter the calculation.
async function keptForLeaver(amount) {
  const leaver = await M.GroupMember().create({ groupId: GROUP, role: 'member', name: 'Left Member', active: false });
  const loan = await loanOf(leaver._id, amount);
  await M.Credit().create({ groupId: GROUP, userId: leaver._id, amount, kind: 'deposit', purpose: 'retained_loan', sourceType: 'loan', sourceId: loan._id });
}

// Bank K5,600 of which K3,100 is kept; 18 members, pot K2,500, step K100: T = K200, so
// the forced loans total K3,600.
async function keptMoneyExample({ cash = 5600 } = {}) {
  await seed();
  await M.Settings().updateOne({}, { 'policies.forcedBorrowing': 'threshold', thresholdRoundingStep: 100 });
  await M.Bank().updateOne({ groupId: GROUP }, { balance: cash });
  await M.GroupMember().create(Array.from({ length: 15 }, (_, i) => ({ groupId: GROUP, role: 'member', name: `Member ${i}` })));
  await keptForLeaver(3100);
}
const EXPLANATION = "These forced loans total K3,600 but only K2,500 is free (bank K5,600 less K3,100 kept in the bank for members' loans). Over-lend K1,100.";

test('over-lend: refused without confirmation, with the figures; preview and inputs return them', async () => {
  await keptMoneyExample();
  const preview = (await t.post('/api/threshold/preview', body({ pot: 2500 }))).body;
  expect(preview).toMatchObject({ threshold: 200, bankBalance: 5600, keptInBank: 3100, cashAvailable: 2500, shortfall: 1100 });
  expect(preview.totals.forced).toBe(3600);
  expect((await t.get('/api/threshold/inputs')).body).toMatchObject({ keptInBank: 3100, cashAvailable: 2500, shortfall: null });
  await saveDraft({ pot: 2500 }).expect(200);
  expect((await t.get('/api/threshold/inputs')).body.shortfall).toBe(1100);
  const before = await state();
  const res = await issue();
  expect(res.statusCode).toBe(409);
  expect(res.body).toEqual({
    error: EXPLANATION, cashNeeded: 3600, forcedTotal: 3600, bankBalance: 5600, keptInBank: 3100, cashAvailable: 2500, shortfall: 1100,
  });
  expect(await state()).toEqual(before);
});

test('over-lend: a wrong or stale amount is refused and the new figure returned', async () => {
  await keptMoneyExample();
  await saveDraft({ pot: 2500 }).expect(200);
  const before = await state();
  for (const confirmOverLend of [1099.99, 1100.01, 0, '1100', true]) {
    const res = await issue(t, { confirmOverLend });
    expect([res.statusCode, res.body.shortfall, res.body.error]).toEqual([409, 1100, `The over-lend is not what was confirmed. ${EXPLANATION}`]);
  }
  expect(await state()).toEqual(before);
  // The bank moves after the officer ticked K1,100.
  await M.Bank().updateOne({ groupId: GROUP }, { balance: 5500 });
  const stale = await issue(t, { confirmOverLend: 1100 });
  expect([stale.statusCode, stale.body.shortfall]).toEqual([409, 1200]);
  // And when the shortfall disappears altogether, the old tick does not pass either.
  await M.Bank().updateOne({ groupId: GROUP }, { balance: 7000 });
  const gone = await issue(t, { confirmOverLend: 1100 });
  expect([gone.statusCode, gone.body.shortfall]).toEqual([409, 0]);
  expect(await M.Loan().countDocuments({ forced: true })).toBe(0);
});

test('over-lend: the exact confirmation issues and is saved on the record', async () => {
  await keptMoneyExample();
  await saveDraft({ pot: 2500 }).expect(200);
  const res = await issue(t, { confirmOverLend: 1100 });
  expect(res.statusCode).toBe(201);
  const saved = (await Th().findOne()).overLendConfirmed;
  expect([saved.amount, String(saved.by), saved.at instanceof Date]).toEqual([1100, String(OFFICER_ID), true]);
  expect(res.body.threshold.overLendConfirmed.amount).toBe(1100);
  expect((await t.get('/api/threshold/inputs')).body.shortfall).toBeNull();
  expect(await bank()).toBe(2000);
});

test('over-lend: keeping K1,100 of the new loans is still K1,100 short', async () => {
  await keptMoneyExample();
  const members = await M.GroupMember().find({ groupId: GROUP, active: { $ne: false } }).sort({ name: 1 }).limit(6);
  const retained = Object.fromEntries(members.map((m, i) => [String(m._id), i < 5 ? 200 : 100]));
  await saveDraft({ pot: 2500, retained }).expect(200);
  expect((await Th().findOne()).totals.retained).toBe(1100);
  const res = await issue();
  expect([res.statusCode, res.body.cashNeeded, res.body.shortfall]).toEqual([409, 2500, 1100]);
});

test('no shortfall: issues with no confirmation, down to exactly the free cash, and records none', async () => {
  await keptMoneyExample({ cash: 6699.99 });
  await saveDraft({ pot: 2500 }).expect(200);
  expect((await issue()).body.shortfall).toBe(0.01);
  await M.Bank().updateOne({ groupId: GROUP }, { balance: 6700 });
  await issue().expect(201);
  expect((await Th().findOne()).toObject().overLendConfirmed).toBeUndefined();
  expect(await bank()).toBe(3100); // exactly the kept money remains
});

test('November: K9.87 short, and issues once that is confirmed', async () => {
  await seed();
  await M.Settings().updateOne({}, { 'policies.forcedBorrowing': 'threshold' });
  await M.Bank().updateOne({ groupId: GROUP }, { balance: 150456.8 });
  await M.GroupMember().deleteMany({ groupId: GROUP });
  const borrowed = {
    Chansa: 20000, Katongo: 13700, Uche: 6000, Idah: 50000, Sampa: 15000, Florence: 15000, Leocrisia: 30000, Veronique: 4000,
    'Patricia Mwale': 4000, William: 20000, Mpanga: 60000, Oliver: 20000, Farai: 10000, Chilala: 20000, Brenda: 30000,
    Edna: 5000, Naomi: 4000, Theresa: 15000, 'Patricia Ngandu': 50000, Aimee: 4000,
  };
  for (const [name, amount] of Object.entries(borrowed)) {
    const m = await M.GroupMember().create({ ...(name === 'William' ? { _id: OFFICER_ID } : {}), groupId: GROUP, role: 'member', name });
    await loanOf(m._id, amount);
  }
  await keptForLeaver(24666.67);
  await saveDraft({ pot: 125790.13 }).expect(200);
  const refused = await issue();
  expect(refused.body).toMatchObject({ forcedTotal: 125800, cashAvailable: 125790.13, shortfall: 9.87 });
  await issue(t, { confirmOverLend: 9.87 }).expect(201);
  expect(await M.Loan().countDocuments({ forced: true })).toBe(15);
  expect((await Th().findOne()).overLendConfirmed.amount).toBe(9.87);
  expect(await bank()).toBeCloseTo(24656.8, 2);
});
