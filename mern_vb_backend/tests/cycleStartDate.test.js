/**
 * docs/plan_cycle_start_date.md: an optional start date for "Begin New Cycle", its
 * preview, and the warning for entries that would stay in the old cycle.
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
const { lusakaYmd, lusakaInstant } = require('../utils/penaltyReview');
const { computeCycleEndDate } = require('../utils/cycleHelpers');
const { previewNewCycle } = require('../controllers/cycleController');

const GROUP = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const OTHER_GROUP = mongoose.Types.ObjectId.createFromHexString('bbbbbbbbbbbbbbbbbbbbbbbb');
const OFFICER_ID = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
const BOB = mongoose.Types.ObjectId.createFromHexString('dddddddddddddddddddddddd');
const M = {
  GroupMember: () => require('../models/GroupMember'),
  Fine: () => require('../models/Fine'),
  Saving: () => require('../models/Savings'),
  Bank: () => require('../models/BankBalance'),
  Settings: () => require('../models/GroupSettings'),
  Tx: () => require('../models/Transaction'),
  Cycle: () => require('../models/Cycle'),
};

// Every date is relative to the real clock so the suite does not expire.
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (n) => lusakaYmd(new Date(Date.now() - n * DAY_MS));
const midnightUtc = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
const noon = (ymd) => new Date(`${ymd}T12:00:00.000Z`);
const OPEN_START = daysAgo(90);
const CHOSEN = daysAgo(20);

let server; let app;
beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/member-credit', require('../routes/memberCredit'));
  app.use('/api/savings', require('../routes/savings'));
  app.use('/api/cycle', require('../routes/cycle'));
  await M.Cycle().init();
});
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });
afterEach(async () => {
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

async function seed({ openCycle = true } = {}) {
  await M.GroupMember().create([
    { _id: OFFICER_ID, groupId: GROUP, role: 'treasurer', name: 'Tina Officer' },
    { _id: BOB, groupId: GROUP, role: 'member', name: 'Bob Phiri' },
  ]);
  await M.Bank().create({ groupId: GROUP, balance: 1000 });
  await M.Settings().create({
    groupId: GROUP, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 2, loanLimitMultiplier: 10, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    savingsInterestRate: 10, minimumSavingsMonth1: 0, minimumSavingsMonthly: 0, maximumSavingsFirst3Months: 999999,
    savingsShortfallFine: 0, profitSharingMethod: 'proportional',
  });
  if (openCycle) {
    await M.Cycle().create({
      groupId: GROUP, cycleNumber: 1, status: 'open', settingsSnapshot: { cycleLengthMonths: 6 },
      startDate: midnightUtc(OPEN_START), endDate: computeCycleEndDate(midnightUtc(OPEN_START), 6),
    });
  }
}

const as = (token) => ({
  post: (url, body) => request(app).post(url).set('Authorization', `Bearer ${token}`).send(body),
  put: (url, body) => request(app).put(url).set('Authorization', `Bearer ${token}`).send(body),
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
});
const t = as('treasurer');
const begin = (body = {}) => t.post('/api/cycle/begin-new-cycle', body);
const preview = (startDate, who = t) => who.get(`/api/cycle/begin-new-cycle/preview${startDate === undefined ? '' : `?startDate=${startDate}`}`);
const save = (amount, date) => t.post('/api/savings', { username: 'Bob Phiri', month: 1, amount, date });

const tx = (amount, createdAt, o = {}) => M.Tx().create({ userId: BOB, groupId: GROUP, type: 'saving', amount, createdAt, ...o });
const saving = (amount, date, o = {}) => M.Saving().create({ userId: BOB, groupId: GROUP, month: 1, amount, date, ...o });
const fine = (amount, issuedAt, o = {}) => M.Fine().create({ userId: BOB, groupId: GROUP, username: 'Bob Phiri', amount, issuedBy: OFFICER_ID, issuedAt, ...o });

const snapshot = async () => ({
  bank: (await M.Bank().findOne({ groupId: GROUP })).balance,
  unarchived: [
    await M.Tx().countDocuments({ archived: { $ne: true } }),
    await M.Saving().countDocuments({ archived: { $ne: true } }),
    await M.Fine().countDocuments({ archived: { $ne: true } }),
  ],
  cycles: (await M.Cycle().find().sort({ cycleNumber: 1 }).lean())
    .map(c => [c.cycleNumber, c.status, c.startDate.toISOString(), c.endDate.toISOString()]),
});

describe('begin new cycle with a start date', () => {
  test.each([['omitted', {}], ['null', { startDate: null }]])('startDate %s: starts now, with no later-entries check', async (_n, body) => {
    await seed(); await tx(100, new Date());
    const before = Date.now();
    const res = await begin(body).expect(200);
    const started = new Date(res.body.cycleStartDate).getTime();
    expect(started).toBeGreaterThanOrEqual(before);
    expect(started).toBeLessThanOrEqual(Date.now());
    const [closed, opened] = await M.Cycle().find().sort({ cycleNumber: 1 });
    expect(closed.endDate.getTime()).toBe(started);
    expect(closed.closedAt.getTime()).toBe(started);
    expect(opened.startDate.getTime()).toBe(started);
  });

  test('a past date sets both cycles and the archive stamp; closedAt and the reset row keep the real time', async () => {
    await seed(); await tx(100, noon(daysAgo(40)));
    const before = Date.now();
    const res = await begin({ startDate: CHOSEN }).expect(200);
    const expected = midnightUtc(CHOSEN);
    expect(res.body.cycleStartDate).toBe(expected.toISOString());
    const [closed, opened] = await M.Cycle().find().sort({ cycleNumber: 1 });
    expect(closed.status).toBe('closed');
    expect(closed.endDate).toEqual(expected);
    expect(closed.closedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(opened.startDate).toEqual(expected);
    expect(opened.endDate).toEqual(computeCycleEndDate(expected, 6));
    expect((await M.Tx().findOne({ archived: true })).cycleEndDate).toEqual(expected);
    expect((await M.Tx().findOne({ type: 'cycle_reset' })).createdAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  test.each([
    ['a future date', daysAgo(-2)],
    ['the current start day', OPEN_START],
    ['a day before the current start', daysAgo(100)],
    ['an impossible date', '2026-02-30'],
    ['junk', 'next week'],
    ['an empty string', ''],
    ['a number', 20261201],
    ['an array', [CHOSEN]],
    ['an object', { day: CHOSEN }],
  ])('%s: 400 and nothing changes', async (_n, startDate) => {
    await seed(); await tx(100, new Date());
    const before = await snapshot();
    const res = await begin({ startDate, confirmLaterEntries: true }).expect(400);
    expect(Object.keys(res.body)).toEqual(['error']);
    expect(await snapshot()).toEqual(before);
  });

  test('a group with no Cycle document only gets the format and future checks', async () => {
    await seed({ openCycle: false });
    await begin({ startDate: daysAgo(-2) }).expect(400);
    await begin({ startDate: daysAgo(150) }).expect(200);
    expect((await M.Cycle().findOne()).startDate).toEqual(midnightUtc(daysAgo(150)));
  });

  test('a start so old that the new cycle has already ended: 400 and nothing changes', async () => {
    await seed({ openCycle: false }); await tx(100, noon(daysAgo(40)));
    const before = await snapshot();
    expect((await preview(daysAgo(400)).expect(400)).body.error).toMatch(/already have ended/);
    const res = await begin({ startDate: daysAgo(400), confirmLaterEntries: true }).expect(400);
    expect(res.body.error).toMatch(/already have ended/);
    expect(await snapshot()).toEqual(before);
  });

  test.each([['absent', {}], ['the string "true"', { confirmLaterEntries: 'true' }]])(
    'later entries with confirmation %s: 409, nothing archived, balance untouched',
    async (_n, extra) => {
      await seed(); await tx(100, noon(CHOSEN));
      const before = await snapshot();
      const res = await begin({ startDate: CHOSEN, ...extra }).expect(409);
      expect(res.body.error).toEqual(expect.any(String));
      expect(res.body.laterEntries).toEqual([{ type: 'saving', count: 1, total: 100 }]);
      expect(await snapshot()).toEqual(before);
    }
  );

  test('confirmed: succeeds and the later entries are archived under the old cycle', async () => {
    await seed(); await tx(100, noon(CHOSEN));
    await begin({ startDate: CHOSEN, confirmLaterEntries: true }).expect(200);
    const row = await M.Tx().findOne({ type: 'saving' });
    expect(row.archived).toBe(true);
    expect(row.cycleNumber).toBe(1);
    expect((await M.Bank().findOne({ groupId: GROUP })).balance).toBe(0);
  });

  test('an unpaid fine issued after the date is listed and needs confirmation', async () => {
    await seed(); await fine(75, noon(daysAgo(5)));
    const before = await snapshot();
    const res = await begin({ startDate: CHOSEN }).expect(409);
    expect(res.body.laterEntries).toEqual([{ type: 'unpaid_fine', count: 1, total: 75 }]);
    expect(await snapshot()).toEqual(before);
  });

  test('member credit 409 keeps its shape when a start date is sent', async () => {
    await seed();
    await t.post('/api/member-credit/deposit', { username: 'Bob Phiri', amount: 400 }).expect(201);
    const before = await snapshot();
    const res = await begin({ startDate: CHOSEN }).expect(409);
    expect(Object.keys(res.body).sort()).toEqual(['details', 'error', 'members']);
    expect(res.body.members.map(m => [m.name, m.balance])).toEqual([['Bob Phiri', 400]]);
    expect(await snapshot()).toEqual(before);
  });

  test('after a backdated reset, entries are accepted from the start day, not the day before', async () => {
    await seed();
    await begin({ startDate: CHOSEN }).expect(200);
    await save(100, CHOSEN).expect(201);
    await save(100, daysAgo(10)).expect(201);
    await save(100, daysAgo(21)).expect(400);
  });
});

describe('preview', () => {
  test('returns the dates and totals by type, changing nothing', async () => {
    await seed();
    await tx(100.1, noon(CHOSEN)); await tx(200.2, noon(daysAgo(5)));
    await tx(50, noon(daysAgo(5)), { type: 'fine' });
    await tx(999, noon(daysAgo(40)));
    await tx(999, noon(daysAgo(5)), { archived: true });
    await tx(0, noon(daysAgo(5)), { type: 'cycle_reset' });
    await tx(999, noon(daysAgo(5)), { groupId: OTHER_GROUP });
    await saving(999, noon(daysAgo(5)), { groupId: OTHER_GROUP });
    await saving(999, noon(daysAgo(5)), { cancelled: true });
    await saving(999, noon(daysAgo(5)), { archived: true });
    await fine(30, noon(daysAgo(5)));
    await fine(999, noon(daysAgo(40)));
    await fine(999, noon(daysAgo(5)), { paid: true });
    await fine(999, noon(daysAgo(5)), { cancelled: true });
    await fine(999, noon(daysAgo(5)), { groupId: OTHER_GROUP });
    const before = await snapshot();
    const res = await preview(CHOSEN).expect(200);
    expect(res.body).toEqual({
      startDate: midnightUtc(CHOSEN).toISOString(),
      endDate: computeCycleEndDate(midnightUtc(CHOSEN), 6).toISOString(),
      laterEntries: [
        { type: 'fine', count: 1, total: 50 },
        { type: 'saving', count: 2, total: 300.3 },
        { type: 'unpaid_fine', count: 1, total: 30 },
      ],
    });
    expect(await snapshot()).toEqual(before);
  });

  test('a saving with a normal Transaction is counted once', async () => {
    await seed(); await save(100, daysAgo(5)).expect(201);
    expect((await preview(CHOSEN)).body.laterEntries).toEqual([{ type: 'saving', count: 1, total: 100 }]);
  });

  test('a saving whose date was edited forward is counted once', async () => {
    await seed();
    const { body } = await save(100, daysAgo(40)).expect(201);
    await t.put(`/api/savings/${body._id}`, { date: daysAgo(5) }).expect(200);
    expect((await preview(CHOSEN)).body.laterEntries).toEqual([{ type: 'saving', count: 1, total: 100 }]);
  });

  test('a saving whose date and amount were both edited is listed at its full amount', async () => {
    await seed();
    const { body } = await save(500, daysAgo(40)).expect(201);
    await t.put(`/api/savings/${body._id}`, { date: daysAgo(5), amount: 550 }).expect(200);
    expect((await preview(CHOSEN)).body.laterEntries).toEqual([{ type: 'saving', count: 1, total: 550 }]);
  });

  test('the chosen day begins at Lusaka midnight, inclusive', async () => {
    await seed();
    const dayStart = lusakaInstant(CHOSEN); // 22:00Z the evening before
    await tx(10, new Date(dayStart.getTime() + 30 * 60 * 1000));
    await tx(1, dayStart);
    await tx(999, new Date(dayStart.getTime() - 30 * 60 * 1000));
    expect((await preview(CHOSEN)).body.laterEntries).toEqual([{ type: 'saving', count: 2, total: 11 }]);
  });

  test.each([
    ['missing', undefined],
    ['impossible', '2026-02-30'],
    ['in the future', daysAgo(-2)],
    ['not after the current start', OPEN_START],
  ])('startDate %s: 400', async (_n, startDate) => {
    await seed();
    const res = await preview(startDate).expect(400);
    expect(Object.keys(res.body)).toEqual(['error']);
  });

  test.each(['admin', 'treasurer', 'officer'])('%s may preview', async (token) => {
    await seed();
    await preview(CHOSEN, as(token)).expect(200);
  });

  test('a member gets 403', async () => {
    await seed();
    await preview(CHOSEN, as('member')).expect(403);
  });

  test.each([['no scope', undefined], ['a scope without groupId', {}]])('%s is refused', async (_n, groupScope) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await previewNewCycle({ user: { role: 'treasurer' }, groupScope, query: { startDate: CHOSEN } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
