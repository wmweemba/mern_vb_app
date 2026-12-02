/** docs/plan_kamesha_phase_e.md section 1: the recompute script. */
jest.setTimeout(120000);
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const { recompute } = require('../scripts/recomputeSavingsInterest');

const GROUP = new mongoose.Types.ObjectId();
const OTHER = new mongoose.Types.ObjectId();
let server;
beforeAll(async () => { server = await MongoMemoryReplSet.create({ replSet: { count: 1 } }); await mongoose.connect(server.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await server.stop(); });

it('dry run writes nothing; --apply writes only interestEarned on open-cycle savings of that group', async () => {
  const Saving = require('../models/Savings');
  const Settings = require('../models/GroupSettings');
  const Bank = require('../models/BankBalance');
  const Tx = require('../models/Transaction');
  await Settings.create({
    groupId: GROUP, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing', defaultLoanDuration: 2, loanLimitMultiplier: 3,
    latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200, savingsInterestRate: 10, minimumSavingsMonth1: 1000,
    minimumSavingsMonthly: 1000, maximumSavingsFirst3Months: 999999, savingsShortfallFine: 500, profitSharingMethod: 'proportional',
    policies: { savingsInterest: 'time_weighted' },
  });
  await Bank.create({ groupId: GROUP, balance: 123 });
  const user = new mongoose.Types.ObjectId();
  const mk = (groupId, month, extra = {}) => Saving.create({ userId: user, groupId, month, amount: 1000, date: new Date(), interestEarned: 100, ...extra });
  const [july, dec] = [await mk(GROUP, 1), await mk(GROUP, 6)];
  const archived = await mk(GROUP, 1, { archived: true });
  const other = await mk(OTHER, 1);

  const dry = await recompute({ groupId: GROUP, apply: false });
  expect(dry.changes.map(c => [c.month, c.old, c.next])).toEqual([[1, 100, 500], [6, 100, 0]]);
  expect((await Saving.findById(july._id)).interestEarned).toBe(100);

  await recompute({ groupId: GROUP, apply: true });
  expect((await Saving.findById(july._id)).interestEarned).toBe(500);
  expect((await Saving.findById(dec._id)).interestEarned).toBe(0);
  expect((await Saving.findById(archived._id)).interestEarned).toBe(100);
  expect((await Saving.findById(other._id)).interestEarned).toBe(100);
  expect((await Bank.findOne({ groupId: GROUP })).balance).toBe(123);
  expect(await Tx.countDocuments()).toBe(0);
  // A second run has nothing left to change.
  expect((await recompute({ groupId: GROUP, apply: true })).changes).toEqual([]);
});
