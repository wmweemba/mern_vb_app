/**
 * Removing a member: admin only, blocked while money is owed or held, savings only
 * warn, and a new invite brings the member back. Uses the real role middleware.
 */
jest.mock('@clerk/express', () => ({
  clerkMiddleware: () => (req, res, next) => next(),
  getAuth: (req) => ({ userId: req.headers?.authorization?.replace('Bearer ', '') }),
  requireAuth: () => (req, res, next) => next(),
  clerkClient: { users: { getUser: async () => ({ primaryEmailAddressId: 'e', emailAddresses: [{ id: 'e', emailAddress: 'bob@example.com' }] }) } },
}));
jest.mock('../middleware/auth', () => ({
  ...jest.requireActual('../middleware/auth'),
  verifyToken: (req, res, next) => next(),
}));
jest.mock('../middleware/resolveGroup', () => ({
  resolveGroup: (req, res, next) => {
    const mongoose = require('mongoose');
    const role = (req.headers?.authorization || '').replace('Bearer ', '');
    req.groupId = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
    req.memberId = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');
    req.groupScope = { groupId: req.groupId };
    req.role = role;
    req.user = { id: req.memberId, role, groupId: req.groupId };
    next();
  },
}));
jest.mock('../middleware/checkTrial', () => ({ checkTrial: (req, res, next) => next() }));
jest.mock('../utils/planLimits', () => ({ getMemberLimitStatus: async () => ({ atLimit: false, plan: {} }) }));
process.env.INVITE_JWT_SECRET = process.env.INVITE_JWT_SECRET || 'test-secret';

jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const GroupMember = require('../models/GroupMember');
const Group = require('../models/Group');
const Loan = require('../models/Loans');
const Fine = require('../models/Fine');
const Saving = require('../models/Savings');
const Credit = require('../models/MemberCredit');
const InviteToken = require('../models/InviteToken');

const id = (c) => mongoose.Types.ObjectId.createFromHexString(c.repeat(24));
const GROUP = id('a'); const ADMIN = id('c'); const BOB = id('d');

let server; let app;
beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(server.getUri());
  app = express();
  app.use(express.json());
  app.use('/users', require('../routes/users'));
  app.use('/invites', require('../routes/invites'));
});
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });

beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  await Group.collection.insertOne({ _id: GROUP, name: 'T', slug: 't' });
  await GroupMember.create([
    { _id: ADMIN, groupId: GROUP, role: 'admin', name: 'Ann Admin', clerkUserId: 'u_ann', isVerified: true },
    { _id: BOB, groupId: GROUP, name: 'Bob Phiri', email: 'bob@example.com', clerkUserId: 'u_bob', isVerified: true },
  ]);
});

const as = (who) => (method, url, body) => request(app)[method](url).set('Authorization', `Bearer ${who}`).send(body);
const admin = as('admin');
const bob = () => GroupMember.findById(BOB);
const base = { userId: BOB, groupId: GROUP };
const addLoan = (o) => Loan.create({ ...base, amount: 100, durationMonths: 1, interestRate: 10, ...o });
const addFine = (o) => Fine.create({ ...base, username: 'Bob Phiri', amount: 50, issuedBy: ADMIN, ...o });
const addCredit = (o) => Credit.create({ ...base, amount: 25, kind: 'deposit', ...o });

test.each(['treasurer', 'loan_officer', 'member'])('%s cannot remove or check', async (role) => {
  expect((await as(role)('delete', `/users/${BOB}`)).status).toBe(403);
  expect((await as(role)('get', `/users/${BOB}/removal-check`)).status).toBe(403);
  expect((await bob()).active).toBe(true);
});

test.each([
  ['open loan', () => addLoan()],
  ['unpaid fine', () => addFine()],
  ['credit', () => addCredit()],
  ['kept loan money', () => addCredit({ purpose: 'retained_loan', sourceType: 'loan', sourceId: id('f') })],
])('%s blocks removal', async (_, setup) => {
  await setup();
  const res = await admin('delete', `/users/${BOB}`);
  expect(res.status).toBe(409);
  expect(res.body.blockers).toHaveLength(1);
  expect((await bob()).active).toBe(true);
});

test('settled and archived records do not block; savings only warn', async () => {
  await addLoan({ fullyPaid: true });
  await addFine({ paid: true });
  await addFine({ cancelled: true });
  await addLoan({ archived: true });
  await Saving.create({ ...base, month: 1, amount: 500 });
  const check = await admin('get', `/users/${BOB}/removal-check`);
  expect(check.body.blockers).toEqual([]);
  expect(check.body.warnings[0]).toContain('K500');
  expect((await admin('delete', `/users/${BOB}`)).status).toBe(200);
  expect((await bob()).active).toBe(false);
  expect(await Saving.countDocuments()).toBe(1);
  expect((await admin('delete', `/users/${BOB}`)).status).toBe(404);
});

test('an admin cannot remove themselves', async () => {
  const res = await admin('delete', `/users/${ADMIN}`);
  expect(res.status).toBe(409);
});

test('removal cancels unused invites, and a new one restores the same record', async () => {
  const invite = (token) => InviteToken.create({ token, groupId: GROUP, role: 'member', name: 'Bob Phiri', email: 'bob@example.com', invitedBy: ADMIN, expiresAt: new Date(Date.now() + 1e6) });
  await invite('old');
  await admin('delete', `/users/${BOB}`);
  expect(await InviteToken.countDocuments()).toBe(0);

  const token = jwt.sign({ groupId: String(GROUP), role: 'member', name: 'Bob Phiri' }, process.env.INVITE_JWT_SECRET, { algorithm: 'HS256' });
  await invite(token);
  const res = await as('u_bob')('post', '/invites/accept', { token });
  expect(res.status).toBe(201);
  expect(res.body.member.id).toBe(String(BOB));
  expect((await bob()).active).toBe(true);
});

test('a joined member can be renamed but not re-emailed, and names stay distinct', async () => {
  expect((await admin('put', `/users/${BOB}`, { name: 'Bob P', email: 'bob@example.com' })).status).toBe(200);
  expect((await admin('put', `/users/${BOB}`, { email: 'x@example.com' })).status).toBe(409);
  expect((await admin('put', `/users/${BOB}`, { name: 'Ann Admin' })).status).toBe(409);
});

const mintInvite = async () => {
  const token = jwt.sign({ groupId: String(GROUP), role: 'member', name: 'Bob Phiri' }, process.env.INVITE_JWT_SECRET, { algorithm: 'HS256' });
  await InviteToken.create({ token, groupId: GROUP, role: 'member', name: 'Bob Phiri', invitedBy: ADMIN, expiresAt: new Date(Date.now() + 1e6) });
  return token;
};

test('an invite link with no email cannot bring a removed member back', async () => {
  const token = await mintInvite();
  await admin('delete', `/users/${BOB}`);
  const res = await as('u_bob')('post', '/invites/accept', { token });
  expect(res.status).toBe(403);
  expect((await bob()).active).toBe(false);
});

test('accepting one invite twice at once creates one member and no server error', async () => {
  await GroupMember.init();
  const token = await mintInvite();
  const accept = () => as('u_new')('post', '/invites/accept', { token });
  const statuses = (await Promise.all([accept(), accept()])).map(r => r.status).sort();
  expect(statuses[0]).toBe(201);
  expect([400, 409]).toContain(statuses[1]);
  expect(await GroupMember.countDocuments({ clerkUserId: 'u_new' })).toBe(1);
});

test('losing the race on the unique index answers 409', async () => {
  const token = await mintInvite();
  const spy = jest.spyOn(GroupMember, 'create').mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
  const res = await as('u_new')('post', '/invites/accept', { token });
  spy.mockRestore();
  expect(res.status).toBe(409);
});

test('only officers can create or list invite links', async () => {
  expect((await as('member')('post', '/invites', { name: 'X', role: 'treasurer' })).status).toBe(403);
  expect((await as('member')('get', '/invites')).status).toBe(403);
  expect(await InviteToken.countDocuments()).toBe(0);
  expect((await as('treasurer')('post', '/invites', { name: 'X' })).status).toBe(201);
});
