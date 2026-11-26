/**
 * Phase A (docs/plan_kamesha_demo.md): rule settings. Settings only; nothing reads
 * them yet. Covers schema defaults (existing behaviour preserved), validation,
 * the PUT allowlist, the mid-cycle lock, template-switch survival and the admin PATCH.
 */
jest.setTimeout(120000);

const { MongoMemoryReplSet } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const GroupSettings = require('../models/GroupSettings');
const GroupTemplate = require('../models/GroupTemplate');
const Transaction = require('../models/Transaction');
const groupCtl = require('../controllers/groupSettingsController');
const adminCtl = require('../controllers/adminGroupSettingsController');
const { validateLoanTermByAmount, validatePenaltyRules, validatePolicies } = require('../utils/groupRuleSettings');

jest.mock('../utils/auditLog', () => ({ logAdminAction: jest.fn().mockResolvedValue() }));

let mongoServer;
const GROUP = mongoose.Types.ObjectId.createFromHexString('aaaaaaaaaaaaaaaaaaaaaaaa');
const USER = mongoose.Types.ObjectId.createFromHexString('cccccccccccccccccccccccc');

beforeAll(async () => {
  mongoServer = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongoServer.getUri());
});
afterAll(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
afterEach(async () => {
  for (const k in mongoose.connection.collections) await mongoose.connection.collections[k].deleteMany({});
});

const base = () => ({
  groupId: GROUP, groupName: 'T', cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
  defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
  savingsInterestRate: 10, minimumSavingsMonth1: 3000, minimumSavingsMonthly: 1000, maximumSavingsFirst3Months: 5000,
  savingsShortfallFine: 500, profitSharingMethod: 'proportional',
});
const mkRes = () => {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};
const put = async (body) => { const res = mkRes(); await groupCtl.updateGroupSettings({ groupId: GROUP, body }, res); return res; };
const penalty = {
  enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
  nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
};

describe('defaults preserve today\'s behaviour', () => {
  test('new settings default to inert values', async () => {
    const s = await GroupSettings.create(base());
    expect(s.policies.forcedBorrowing).toBe('none');
    expect(s.policies.savingsInterest).toBe('flat_once');
    expect(s.policies.arrearsInterest).toBe('schedule');
    expect(s.thresholdRoundingStep).toBe(1);
    expect(s.loanTermByAmount).toHaveLength(0);
    expect(s.penaltyRules.enabled).toBe(false);
  });

  test('no Kamesha amounts are imposed on a new group', async () => {
    const s = await GroupSettings.create(base());
    const pr = s.penaltyRules.toObject();
    for (const k of ['latePaymentFee', 'missedSavingsFine', 'missedInstalmentRate', 'endOfScheduleFine']) expect(pr[k]).toBeNull();
    expect(pr.meetingRule.weekday).toBeNull();
    expect(pr.paymentDeadline.time).toBeNull();
    expect(pr.nonPaymentCutoff.time).toBeNull();
  });

  test('a legacy document (no new fields stored) still loads and saves', async () => {
    const s = await GroupSettings.create(base());
    await GroupSettings.collection.updateOne({ _id: s._id }, { $unset: { policies: '', penaltyRules: '', loanTermByAmount: '', thresholdRoundingStep: '' } });
    const legacy = await GroupSettings.findById(s._id);
    legacy.groupName = 'Renamed';
    await legacy.save();
    expect(legacy.penaltyRules?.enabled ?? false).toBe(false);
  });

  test('schema rejects thresholdRoundingStep <= 0 and bad enum values', async () => {
    await expect(GroupSettings.create({ ...base(), thresholdRoundingStep: 0 })).rejects.toThrow();
    await expect(GroupSettings.create({ ...base(), thresholdRoundingStep: -5 })).rejects.toThrow();
    await expect(GroupSettings.create({ ...base(), policies: { forcedBorrowing: 'always' } })).rejects.toThrow();
  });
});

describe('validators', () => {
  test('loanTermByAmount: Kamesha bands incl. open-ended top band', () => {
    const r = validateLoanTermByAmount([
      { maxAmount: 2000, months: 1 }, { maxAmount: 5000, months: 2 }, { maxAmount: 19999, months: 3 }, { maxAmount: null, months: 4 },
    ]);
    expect(r.error).toBeUndefined();
    expect(r.value[3]).toEqual({ maxAmount: null, months: 4 });
    expect(validateLoanTermByAmount([]).value).toEqual([]);
    expect(validateLoanTermByAmount([{ months: 4 }]).error).toBeUndefined();
  });
  test.each([
    ['open-ended band not last', [{ maxAmount: null, months: 4 }, { maxAmount: 5000, months: 2 }]],
    ['descending', [{ maxAmount: 5000, months: 2 }, { maxAmount: 2000, months: 1 }]],
    ['duplicate maxAmount', [{ maxAmount: 2000, months: 1 }, { maxAmount: 2000, months: 2 }]],
    ['zero maxAmount', [{ maxAmount: 0, months: 1 }]],
    ['months 0', [{ maxAmount: 100, months: 0 }]],
    ['months 13', [{ maxAmount: 100, months: 13 }]],
    ['fractional months', [{ maxAmount: 100, months: 1.5 }]],
    ['string maxAmount', [{ maxAmount: 'abc', months: 1 }]],
    ['not an array', { maxAmount: 1, months: 1 }],
  ])('loanTermByAmount rejects %s', (_n, input) => {
    expect(validateLoanTermByAmount(input).error).toBeTruthy();
  });

  test('penaltyRules field validation', () => {
    expect(validatePenaltyRules(penalty).error).toBeUndefined();
    expect(validatePenaltyRules({ meetingRule: { weekday: 7, nth: 2 } }).error).toBeTruthy();
    expect(validatePenaltyRules({ meetingRule: { weekday: 6, nth: 0 } }).error).toBeTruthy();
    expect(validatePenaltyRules({ paymentDeadline: { daysBeforeMeeting: 1, time: '24:00' } }).error).toBeTruthy();
    expect(validatePenaltyRules({ nonPaymentCutoff: { time: '2pm' } }).error).toBeTruthy();
    expect(validatePenaltyRules({ latePaymentFee: -1 }).error).toBeTruthy();
    expect(validatePenaltyRules({ missedInstalmentRate: 101 }).error).toBeTruthy();
    expect(validatePenaltyRules({ enabled: 'yes' }).error).toBeTruthy();
  });

  test('policies: only the new keys, valid enum values', () => {
    expect(validatePolicies({ forcedBorrowing: 'threshold' }).value).toEqual({ forcedBorrowing: 'threshold' });
    expect(validatePolicies({ forcedBorrowing: 'x' }).error).toBeTruthy();
    expect(validatePolicies({ loanAccrual: 'revolving_monthly' }).error).toMatch(/template/);
  });
});

describe('penaltyRules clearing', () => {
  test('null clears each rule; the validator accepts null for every field', () => {
    const r = validatePenaltyRules({
      enabled: false, meetingRule: null, paymentDeadline: null, nonPaymentCutoff: null,
      latePaymentFee: null, missedSavingsFine: null, missedInstalmentRate: null, endOfScheduleFine: null,
    });
    expect(r.error).toBeUndefined();
    expect(r.value.meetingRule).toEqual({ weekday: null, nth: null });
  });

  test('a cleared value is cleared in the database, and enabling with anything missing is still refused', async () => {
    await GroupSettings.create(base());
    expect((await put({ penaltyRules: penalty })).statusCode).toBe(200);
    // clear one fee and one pair while keeping rules enabled -> refused, nothing changes
    let res = await put({ penaltyRules: { latePaymentFee: null } });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/latePaymentFee/);
    expect((await GroupSettings.findOne({ groupId: GROUP })).penaltyRules.latePaymentFee).toBe(200);
    // disable and clear together -> accepted
    res = await put({ penaltyRules: { enabled: false, latePaymentFee: null, meetingRule: null } });
    expect(res.statusCode).toBe(200);
    const pr = (await GroupSettings.findOne({ groupId: GROUP })).penaltyRules;
    expect(pr.enabled).toBe(false);
    expect(pr.latePaymentFee).toBeNull();
    expect(pr.meetingRule.weekday).toBeNull();
    expect(pr.missedSavingsFine).toBe(500);
  });

  test('a half-filled pair is refused', async () => {
    await GroupSettings.create(base());
    expect(validatePenaltyRules({ meetingRule: { weekday: 6 } }).error).toBeTruthy();
    expect(validatePenaltyRules({ paymentDeadline: { daysBeforeMeeting: 1 } }).error).toBeTruthy();
  });
});

describe('PUT /api/group-settings (allowlist + lock)', () => {
  test('saves all rule settings and returns them', async () => {
    await GroupSettings.create(base());
    const res = await put({
      policies: { forcedBorrowing: 'threshold', savingsInterest: 'time_weighted', arrearsInterest: 'previous_balance' },
      thresholdRoundingStep: 100,
      loanTermByAmount: [{ maxAmount: 2000, months: 1 }, { maxAmount: null, months: 4 }],
      penaltyRules: penalty,
    });
    expect(res.statusCode).toBe(200);
    const s = await GroupSettings.findOne({ groupId: GROUP });
    expect(s.policies.forcedBorrowing).toBe('threshold');
    expect(s.policies.savingsInterest).toBe('time_weighted');
    expect(s.policies.arrearsInterest).toBe('previous_balance');
    expect(s.policies.loanAccrual).toBe('scheduled_reducing'); // untouched
    expect(s.thresholdRoundingStep).toBe(100);
    expect(s.loanTermByAmount.map(b => b.maxAmount)).toEqual([2000, null]);
    expect(s.penaltyRules.enabled).toBe(true);
    expect(s.penaltyRules.latePaymentFee).toBe(200);
  });

  test('invalid input is rejected with 400 and nothing is saved', async () => {
    await GroupSettings.create(base());
    for (const body of [
      { thresholdRoundingStep: 0 }, { thresholdRoundingStep: '5' }, { thresholdRoundingStep: -1 },
      { policies: { forcedBorrowing: 'always' } }, { policies: { loanAccrual: 'revolving_monthly' } },
      { loanTermByAmount: [{ maxAmount: null, months: 4 }, { maxAmount: 5, months: 1 }] },
    ]) {
      const res = await put({ groupName: 'Changed', ...body });
      expect(res.statusCode).toBe(400);
    }
    const s = await GroupSettings.findOne({ groupId: GROUP });
    expect(s.groupName).toBe('T');
    expect(s.thresholdRoundingStep).toBe(1);
  });

  test('penalty rules cannot be enabled until every rule is set (no built-in amounts)', async () => {
    await GroupSettings.create(base());
    const res = await put({ penaltyRules: { enabled: true } });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/latePaymentFee/);
    expect((await GroupSettings.findOne({ groupId: GROUP })).penaltyRules.enabled).toBe(false);
  });

  test('savingsInterest / arrearsInterest are locked once the cycle has transactions; others are not', async () => {
    await GroupSettings.create(base());
    await Transaction.create({ userId: USER, groupId: GROUP, type: 'saving', amount: 100 });
    let res = await put({ policies: { savingsInterest: 'time_weighted' } });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/mid-cycle/);
    res = await put({ policies: { arrearsInterest: 'previous_balance' } });
    expect(res.statusCode).toBe(400);
    // Setting the value it already has is a no-op, not a change.
    res = await put({ policies: { savingsInterest: 'flat_once' } });
    expect(res.statusCode).toBe(200);
    // Non-arithmetic settings stay editable mid-cycle.
    res = await put({ policies: { forcedBorrowing: 'threshold' }, thresholdRoundingStep: 50, penaltyRules: penalty });
    expect(res.statusCode).toBe(200);
  });

  test('archived transactions do not lock', async () => {
    await GroupSettings.create(base());
    await Transaction.create({ userId: USER, groupId: GROUP, type: 'saving', amount: 100, archived: true });
    expect((await put({ policies: { savingsInterest: 'time_weighted' } })).statusCode).toBe(200);
  });
});

describe('template switch keeps the new group-level policies', () => {
  test('forcedBorrowing etc. survive; template policies still applied', async () => {
    await GroupSettings.create({ ...base(), policies: { forcedBorrowing: 'threshold', savingsInterest: 'time_weighted', arrearsInterest: 'previous_balance' } });
    await GroupTemplate.create({
      key: 'grocery', name: 'Grocery', active: true,
      policies: { loanAccrual: 'revolving_monthly', arrears: 'none', loanLimit: 'none', concurrentLoans: 'one_at_a_time', interestObligation: 'none', cycleEnd: 'pooled_external', exit: 'forfeit' },
    });
    const res = mkRes();
    await groupCtl.updateGroupTemplate({ groupId: GROUP, body: { templateKey: 'grocery' } }, res);
    expect(res.statusCode).toBe(200);
    const s = await GroupSettings.findOne({ groupId: GROUP });
    expect(s.policies.loanAccrual).toBe('revolving_monthly');
    expect(s.policies.exit).toBe('forfeit');
    expect(s.policies.forcedBorrowing).toBe('threshold');
    expect(s.policies.savingsInterest).toBe('time_weighted');
    expect(s.policies.arrearsInterest).toBe('previous_balance');
  });
});

describe('admin PATCH allowlist', () => {
  test('accepts and validates the same rule settings, with the same lock', async () => {
    await GroupSettings.create(base());
    let res = mkRes();
    await adminCtl.updateSettings({ params: { groupId: String(GROUP) }, body: { thresholdRoundingStep: 10, penaltyRules: penalty, loanTermByAmount: [{ maxAmount: null, months: 3 }] } }, res);
    expect(res.statusCode).toBe(200);
    expect((await GroupSettings.findOne({ groupId: GROUP })).thresholdRoundingStep).toBe(10);

    res = mkRes();
    await adminCtl.updateSettings({ params: { groupId: String(GROUP) }, body: { thresholdRoundingStep: -3 } }, res);
    expect(res.statusCode).toBe(400);

    await Transaction.create({ userId: USER, groupId: GROUP, type: 'saving', amount: 100 });
    res = mkRes();
    await adminCtl.updateSettings({ params: { groupId: String(GROUP) }, body: { policies: { arrearsInterest: 'previous_balance' } } }, res);
    expect(res.statusCode).toBe(400);
  });
});
