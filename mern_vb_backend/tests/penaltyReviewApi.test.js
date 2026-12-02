/** docs/plan_kamesha_phase_c.md section 5: penalty review API. */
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

let server; let app; let people;
beforeAll(async () => {
  // Only Date is faked: "today" is Saturday 21 Nov 2026, after the 14 Nov meeting.
  jest.useFakeTimers({ now: at('2026-11-21T10:00:00'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] });
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/penalty-reviews', require('../routes/penaltyReviews'));
  app.use('/api/savings', require('../routes/savings'));
  await M.Review().init();
  await M.Cycle().init();
});
afterAll(async () => { jest.useRealTimers(); await mongoose.disconnect(); await server.stop(); });
afterEach(async () => {
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

const loan = (userId, extra) => M.Loan().create({
  userId, groupId: GROUP, amount: 10000, durationMonths: 2, interestRate: 10, createdAt: at('2026-10-14T10:00:00'), ...extra,
});

async function seed({ penalty = true } = {}) {
  const [edna, patricia, idah, bob] = await M.Member().create([
    { groupId: GROUP, role: 'member', name: 'Edna' }, { groupId: GROUP, role: 'member', name: 'Patricia Mwale' },
    { groupId: GROUP, role: 'member', name: 'Idah' }, { groupId: GROUP, role: 'member', name: 'Bob' },
  ]);
  await M.Member().create([{ _id: OFFICER, groupId: GROUP, role: 'treasurer', name: 'Tina Officer', active: false }, { groupId: OTHER, role: 'member', name: 'Dan Other' }]);
  people = { edna, patricia, idah, bob };
  await M.Bank().create([{ groupId: GROUP, balance: 5000 }, { groupId: OTHER, balance: 0 }]);
  await M.Settings().create([
    { groupId: GROUP, ...SETTINGS, penaltyRules: penalty ? PENALTY : { enabled: false } },
    { groupId: OTHER, ...SETTINGS, penaltyRules: PENALTY },
    { groupId: OFF, ...SETTINGS },
  ]);
  for (const g of [GROUP, OTHER, OFF]) {
    await M.Cycle().create({ groupId: g, cycleNumber: 1, startDate: at('2026-07-01T00:00:00'), endDate: at('2027-01-01T00:00:00'), settingsSnapshot: {} });
  }
  const save = (m, month, receivedAt, amount = 1000) => M.Saving().create({ userId: m._id, groupId: GROUP, month, amount, date: at('2026-11-20T00:00:00'), ...(receivedAt ? { receivedAt: at(receivedAt) } : {}) });
  await save(edna, 5, '2026-11-14T09:00:00'); // late
  await save(patricia, 5, '2026-11-14T15:00:00'); // missed
  await save(idah, 5, '2026-11-12T10:00:00'); // on time
  await save(bob, 4, '2026-10-10T10:00:00'); // covered, nothing for Nov: missed
  await loan(patricia._id, {
    createdAt: at('2026-10-20T10:00:00'),
    installments: [{ month: 1, principal: 2000, interest: 400, total: 2400, paidAmount: 2400, paid: true, payments: [{ amount: 2400, creditAmount: 2000, receivedAt: at('2026-11-14T15:30:00') }] }, { month: 2, total: 2400, paidAmount: 0, payments: [] }],
  });
  await loan(idah._id, {
    installments: [{ month: 1, principal: 13333.33, interest: 1333.34, total: 14666.67, paidAmount: 4000, paid: false, payments: [{ amount: 4000, receivedAt: at('2026-11-12T10:00:00') }] }, { month: 2, total: 14666.67, paidAmount: 0, payments: [] }],
  });
  // A revolving loan has no instalments and is skipped.
  await loan(bob._id, { accrualMode: 'revolving', principalBalance: 5000, installments: [] });
}

const as = (token) => ({
  get: (u) => request(app).get(u).set('Authorization', `Bearer ${token}`),
  post: (u, b) => request(app).post(u).set('Authorization', `Bearer ${token}`).send(b),
  patch: (u, b) => request(app).patch(u).set('Authorization', `Bearer ${token}`).send(b),
});
const t = as('treasurer');
const run = (date = '2026-11-14', who = t) => who.post('/api/penalty-reviews/run', { meetingDate: date });
const lineOf = (review, name, kind) => review.lines.find(l => l.username === name && l.kind === kind);
const decideAll = async (id, review) => { for (const l of review.lines) await t.patch(`/api/penalty-reviews/${id}/lines/${l._id}`, { decision: 'approved' }).expect(200); };
const counts = async () => ({
  bank: (await M.Bank().findOne({ groupId: GROUP })).balance, tx: await M.Tx().countDocuments(), fines: await M.Fine().countDocuments(),
});

describe('penalty review API', () => {
  it('proposes the November lines and skips revolving loans and members who paid on time', async () => {
    await seed();
    const res = await run().expect(201);
    const r = res.body.review;
    expect(r.status).toBe('draft');
    expect(r.meetingDay).toBe('2026-11-14');
    const summary = r.lines.map(l => `${l.username}:${l.kind}:${l.proposedAmount}`).sort();
    expect(summary).toEqual([
      'Bob:missed_savings:500',
      'Edna:late_savings:200',
      'Idah:missed_instalment:1600',
      'Patricia Mwale:missed_instalment:360',
      'Patricia Mwale:missed_savings:500',
    ]);
    expect(lineOf(r, 'Idah', 'missed_instalment')).toMatchObject({ loanId: expect.any(String), installmentMonth: 1 });
    expect(r.totals).toMatchObject({ lines: 5, pending: 5, proposed: 3160 });
  });

  it('re-running is idempotent, keeps decisions, and resets a line whose amount changed', async () => {
    await seed();
    const first = (await run().expect(201)).body.review;
    const id = first._id;
    const edna = lineOf(first, 'Edna', 'late_savings');
    const idah = lineOf(first, 'Idah', 'missed_instalment');
    await t.patch(`/api/penalty-reviews/${id}/lines/${edna._id}`, { decision: 'waived', reason: 'Bank delay' }).expect(200);
    await t.patch(`/api/penalty-reviews/${id}/lines/${idah._id}`, { decision: 'approved' }).expect(200);

    const again = (await run().expect(200)).body.review;
    expect(again._id).toBe(id);
    expect(again.lines).toHaveLength(5);
    expect(await M.Review().countDocuments()).toBe(1);
    expect(lineOf(again, 'Edna', 'late_savings')).toMatchObject({ _id: edna._id, decision: 'waived', reason: 'Bank delay', finalAmount: 0 });

    // The basis changes: Idah's K4,000 becomes K8,000 on time, so her proposed amount drops.
    await M.Loan().updateOne({ userId: people.idah._id }, { $set: { 'installments.0.payments.0.amount': 8000 } });
    const changed = (await run().expect(200)).body.review;
    expect(lineOf(changed, 'Idah', 'missed_instalment')).toMatchObject({ decision: 'pending', proposedAmount: 1000, note: expect.stringMatching(/basis changed/) });
    expect(lineOf(changed, 'Edna', 'late_savings').decision).toBe('waived');
  });

  it('needs a reason for an edit or a waiver, and a valid amount for an edit', async () => {
    await seed();
    const r = (await run().expect(201)).body.review;
    const url = `/api/penalty-reviews/${r._id}/lines/${r.lines[0]._id}`;
    await t.patch(url, { decision: 'waived' }).expect(400);
    await t.patch(url, { decision: 'waived', reason: '   ' }).expect(400);
    await t.patch(url, { decision: 'edited', amount: 100 }).expect(400);
    await t.patch(url, { decision: 'edited', reason: 'x' }).expect(400);
    await t.patch(url, { decision: 'edited', amount: -1, reason: 'x' }).expect(400);
    await t.patch(url, { decision: 'maybe' }).expect(400);
    await t.patch(url, { decision: 'edited', amount: 0, reason: 'Agreed' }).expect(200);
  });

  it('refuses to apply while any line is pending', async () => {
    await seed();
    const r = (await run().expect(201)).body.review;
    const res = await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(400);
    expect(res.body.error).toMatch(/5 lines are still pending/);
    expect(await M.Fine().countDocuments()).toBe(0);
  });

  it('applies approved and edited lines as unpaid Fines and leaves the bank and Transactions alone', async () => {
    await seed();
    const r = (await run().expect(201)).body.review;
    const id = r._id;
    const patch = (name, kind, body) => t.patch(`/api/penalty-reviews/${id}/lines/${lineOf(r, name, kind)._id}`, body).expect(200);
    await patch('Edna', 'late_savings', { decision: 'approved' });
    await patch('Idah', 'missed_instalment', { decision: 'approved' });
    await patch('Patricia Mwale', 'missed_savings', { decision: 'edited', amount: 200, reason: 'Group agreed K200' });
    await patch('Patricia Mwale', 'missed_instalment', { decision: 'approved' });
    await patch('Bob', 'missed_savings', { decision: 'waived', reason: 'Away, paid in advance' });

    const before = await counts();
    const res = await t.post(`/api/penalty-reviews/${id}/apply`).expect(200);
    expect(res.body).toMatchObject({ finesCreated: 4, totalFined: 2360 });
    expect(res.body.review.status).toBe('applied');
    expect(await counts()).toEqual({ ...before, fines: 4 });

    const fines = await M.Fine().find().sort({ amount: 1 });
    expect(fines.map(f => f.amount)).toEqual([200, 200, 360, 1600]);
    expect(fines.every(f => f.paid === false && f.cancelled === false && String(f.issuedBy) === String(OFFICER) && f.cycleNumber === 1)).toBe(true);
    const idahFine = fines.find(f => f.username === 'Idah');
    expect(idahFine.installmentMonth).toBe(1);
    expect(String(idahFine.loanId)).toBe(String((await M.Loan().findOne({ userId: people.idah._id }))._id));
    expect(idahFine.note).toMatch(/14 November 2026.*loan instalment not paid/);
    const saved = await M.Review().findById(id);
    expect(saved.lines.filter(l => l.fineId)).toHaveLength(4);
    expect(saved.lines.find(l => l.decision === 'waived').fineId).toBeUndefined();
    expect(saved.appliedBy.toString()).toBe(String(OFFICER));
  });

  it('is frozen once applied: a second apply, a decision and a re-run are all 409', async () => {
    await seed();
    const r = (await run().expect(201)).body.review;
    await decideAll(r._id, r);
    await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(200);
    await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(409);
    await t.patch(`/api/penalty-reviews/${r._id}/lines/${r.lines[0]._id}`, { decision: 'waived', reason: 'late' }).expect(409);
    await run().expect(409);
    expect(await M.Fine().countDocuments()).toBe(5);
  });

  it('does not propose the end-of-schedule fine again once an applied review charged it', async () => {
    await seed();
    // Bob's loan is overdue: two instalments from August, unpaid.
    await loan(people.bob._id, {
      createdAt: at('2026-08-10T10:00:00'),
      installments: [{ month: 1, total: 1000, paidAmount: 1000, paid: true, payments: [{ amount: 1000, receivedAt: at('2026-09-10T10:00:00') }] }, { month: 2, total: 1000, paidAmount: 0, payments: [] }],
    });
    const r = (await run().expect(201)).body.review;
    expect(r.lines.filter(l => l.kind === 'schedule_overrun')).toHaveLength(1);
    await decideAll(r._id, r);
    await t.post(`/api/penalty-reviews/${r._id}/apply`).expect(200);

    jest.setSystemTime(at('2026-12-20T10:00:00'));
    try {
      const dec = (await run('2026-12-12').expect(201)).body.review;
      expect(dec.lines.filter(l => l.kind === 'schedule_overrun')).toHaveLength(0);
    } finally { jest.setSystemTime(at('2026-11-21T10:00:00')); }
  });

  it('only runs for meeting dates in the current cycle that have happened', async () => {
    await seed();
    await run('2026-11-15').expect(400); // not the 2nd Saturday
    await run('2026-12-12').expect(400); // in the future
    await run('2026-06-13').expect(400); // before the cycle
    await run('nonsense').expect(400);
    await run('2026-02-30').expect(400);
  });

  it('lists the cycle meetings with their review status, and reviews by cycle', async () => {
    await seed();
    await run().expect(201);
    const m = (await t.get('/api/penalty-reviews/meetings').expect(200)).body;
    expect(m.meetings.map(x => x.meetingDate)).toEqual(['2026-07-11', '2026-08-08', '2026-09-12', '2026-10-10', '2026-11-14', '2026-12-12']);
    expect(m.meetings.find(x => x.meetingDate === '2026-11-14')).toMatchObject({ past: true, review: { status: 'draft' } });
    expect(m.meetings.find(x => x.meetingDate === '2026-12-12')).toMatchObject({ past: false, review: null });
    const list = (await t.get('/api/penalty-reviews?cycle=1').expect(200)).body.reviews;
    expect(list).toHaveLength(1);
    expect((await t.get('/api/penalty-reviews?cycle=2').expect(200)).body.reviews).toHaveLength(0);
  });

  it('another group cannot see, decide or apply a review', async () => {
    await seed();
    const r = (await run().expect(201)).body.review;
    const other = as('otherTreasurer');
    await other.get(`/api/penalty-reviews/${r._id}`).expect(404);
    await other.patch(`/api/penalty-reviews/${r._id}/lines/${r.lines[0]._id}`, { decision: 'approved' }).expect(404);
    await other.post(`/api/penalty-reviews/${r._id}/apply`).expect(404);
    expect((await other.get('/api/penalty-reviews').expect(200)).body.reviews).toHaveLength(0);
    expect((await t.get(`/api/penalty-reviews/${r._id}`).expect(200)).body.review._id).toBe(r._id);
  });

  it('refuses members, and allows admin, treasurer and loan officer', async () => {
    await seed();
    await run('2026-11-14', as('member')).expect(403);
    await as('member').get('/api/penalty-reviews').expect(403);
    await as('member').get('/api/penalty-reviews/meetings').expect(403);
    await run('2026-11-14', as('officer')).expect(201);
    await as('admin').get('/api/penalty-reviews').expect(200);
  });

  it('is invisible to a group without penalty rules', async () => {
    await seed({ penalty: false });
    await run().expect(404);
    await t.get('/api/penalty-reviews').expect(404);
    await t.get('/api/penalty-reviews/meetings').expect(404);
    await t.get(`/api/penalty-reviews/${new mongoose.Types.ObjectId()}`).expect(404);
    await t.post(`/api/penalty-reviews/${new mongoose.Types.ObjectId()}/apply`).expect(404);
    await as('offTreasurer').get('/api/penalty-reviews').expect(404);
  });
});

describe('savings shortfall fine overlap', () => {
  const post = (body) => t.post('/api/savings', { username: 'Edna', month: 5, amount: 400, ...body });
  it('is recorded as before for a group without penalty rules', async () => {
    await seed({ penalty: false });
    await post().expect(201);
    expect((await M.Saving().findOne({ amount: 400 })).fine).toBe(500);
  });
  it('is not recorded for a group with penalty rules: the review is the only source', async () => {
    await seed();
    await post().expect(201);
    expect((await M.Saving().findOne({ amount: 400 })).fine).toBe(0);
    expect(await M.Fine().countDocuments()).toBe(0);
  });
});
