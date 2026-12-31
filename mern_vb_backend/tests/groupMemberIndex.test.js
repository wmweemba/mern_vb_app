/**
 * The unique {clerkUserId, groupId} index must actually build (MongoDB rejects
 * $ne in partial indexes), refuse duplicates and allow many unlinked members.
 */
jest.setTimeout(120000);

const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const GroupMember = require('../models/GroupMember');

let server;
beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  await GroupMember.init(); // rejects if the index cannot be built
});
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });
beforeEach(async () => { await GroupMember.deleteMany({}); });

const groupId = new mongoose.Types.ObjectId();
const member = (clerkUserId, extra = {}) => ({ clerkUserId, groupId, name: 'M', ...extra });

it('builds the unique partial index', async () => {
  const index = (await GroupMember.collection.indexes()).find(i => i.name === 'clerkUserId_1_groupId_1');
  expect(index).toMatchObject({ unique: true, partialFilterExpression: { clerkUserId: { $type: 'string' } } });
});

it('refuses the same Clerk user twice in one group, even if the first is inactive', async () => {
  await GroupMember.create(member('user_1', { active: false }));
  await expect(GroupMember.create(member('user_1'))).rejects.toMatchObject({ code: 11000 });
});

it('allows the same Clerk user in another group', async () => {
  await GroupMember.create(member('user_1'));
  await GroupMember.create(member('user_1', { groupId: new mongoose.Types.ObjectId() }));
  expect(await GroupMember.countDocuments()).toBe(2);
});

it('allows several members with no Clerk account', async () => {
  await GroupMember.create(member(null));
  await GroupMember.create(member(null));
  await GroupMember.create({ groupId, name: 'M' });
  expect(await GroupMember.countDocuments({ clerkUserId: null })).toBe(3);
});
