jest.mock('../models/Cycle', () => ({
  findOne: jest.fn(),
}));

const Cycle = require('../models/Cycle');
const { buildSettingsSnapshot, computeCycleEndDate, resolveEntryDate, parseCycleStartDate } = require('../utils/cycleHelpers');

describe('computeCycleEndDate', () => {
  test('adds the cycle length in months to the start date', () => {
    const end = computeCycleEndDate(new Date('2026-06-01T00:00:00.000Z'), 6);
    expect(end.toISOString().slice(0, 10)).toBe('2026-12-01');
  });
});

describe('buildSettingsSnapshot', () => {
  test('drops Mongo bookkeeping fields but keeps parameters and policies', () => {
    const fakeSettings = {
      toObject: () => ({
        _id: 'x', __v: 0, groupId: 'g1', createdAt: new Date(), updatedAt: new Date(),
        interestRate: 10, policies: { loanAccrual: 'scheduled_reducing' },
      }),
    };
    const snapshot = buildSettingsSnapshot(fakeSettings);
    expect(snapshot).toEqual({ interestRate: 10, policies: { loanAccrual: 'scheduled_reducing' } });
  });
});

describe('resolveEntryDate', () => {
  const groupId = 'group1';

  beforeEach(() => {
    Cycle.findOne.mockReset();
  });

  // Mimics a Mongoose Query: thenable directly (so `await Cycle.findOne(...)`
  // resolves without `.session()` ever being called, matching real usage from
  // controllers that don't pass a session), and `.session()` chains back to
  // itself so the session-passing path also resolves correctly.
  function mockCycleQuery(cycle) {
    const thenable = {
      session: () => thenable,
      then: (resolve) => resolve(cycle),
    };
    Cycle.findOne.mockReturnValue(thenable);
  }

  test('no requested date returns "now"', async () => {
    const before = Date.now();
    const result = await resolveEntryDate(groupId, undefined);
    expect(result.getTime()).toBeGreaterThanOrEqual(before);
  });

  test('an invalid date string is rejected with a 400', async () => {
    await expect(resolveEntryDate(groupId, 'not-a-date')).rejects.toMatchObject({ status: 400 });
  });

  test('no open Cycle document accepts any date (pre-Phase-5 groups)', async () => {
    mockCycleQuery(null);
    const result = await resolveEntryDate(groupId, '2020-01-01');
    expect(result.toISOString().slice(0, 10)).toBe('2020-01-01');
  });

  test('a date inside the open cycle bounds is accepted', async () => {
    mockCycleQuery({ startDate: new Date('2026-06-01'), endDate: new Date('2026-11-30') });
    const result = await resolveEntryDate(groupId, '2026-07-15');
    expect(result.toISOString().slice(0, 10)).toBe('2026-07-15');
  });

  test('a date before the open cycle start is rejected with a 400', async () => {
    mockCycleQuery({ startDate: new Date('2026-06-01'), endDate: new Date('2026-11-30') });
    await expect(resolveEntryDate(groupId, '2026-01-01')).rejects.toMatchObject({ status: 400 });
  });

  test('a date after the open cycle end is rejected with a 400', async () => {
    mockCycleQuery({ startDate: new Date('2026-06-01'), endDate: new Date('2026-11-30') });
    await expect(resolveEntryDate(groupId, '2027-01-01')).rejects.toMatchObject({ status: 400 });
  });

  test('the day the cycle opened is accepted, whatever time it was opened', async () => {
    mockCycleQuery({ startDate: new Date('2026-12-31T05:45:00Z'), endDate: new Date('2027-06-30T05:45:00Z') });
    await expect(resolveEntryDate(groupId, '2026-12-31')).resolves.toBeInstanceOf(Date);
    await expect(resolveEntryDate(groupId, '2027-06-30')).resolves.toBeInstanceOf(Date);
    await expect(resolveEntryDate(groupId, '2026-12-30')).rejects.toMatchObject({ status: 400 });
  });

  test('the cycle start day is the Lusaka day, not the UTC day', async () => {
    mockCycleQuery({ startDate: new Date('2026-12-31T22:30:00Z'), endDate: new Date('2027-06-30T22:30:00Z') });
    await expect(resolveEntryDate(groupId, '2026-12-31')).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('2027-01-01'),
    });
    await expect(resolveEntryDate(groupId, '2027-01-01')).resolves.toBeInstanceOf(Date);
  });
});

describe('parseCycleStartDate', () => {
  const now = new Date('2026-12-31T10:00:00Z');

  test('returns UTC midnight to store and the instant the Lusaka day begins', () => {
    const { startDate, dayStart } = parseCycleStartDate('2026-12-01', null, now);
    expect(startDate.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(dayStart.toISOString()).toBe('2026-11-30T22:00:00.000Z');
  });

  test.each([undefined, null, '', 'junk', '2026-2-01', '2026-02-30', '2026-13-01', '2026-12-01T00:00:00Z', ['2026-12-01'], {}, 20261201])(
    'rejects %p with a 400',
    (value) => {
      expect(() => parseCycleStartDate(value, null, now)).toThrow(expect.objectContaining({ status: 400 }));
    }
  );

  test('"future" is judged by the Lusaka day', () => {
    const late = new Date('2026-12-31T22:30:00Z');
    expect(() => parseCycleStartDate('2027-01-01', null, late)).not.toThrow();
    expect(() => parseCycleStartDate('2027-01-01', null, now)).toThrow('future');
  });

  test('must be after the open cycle\'s Lusaka start day', () => {
    const openStart = new Date('2026-05-31T22:30:00Z');
    expect(() => parseCycleStartDate('2026-06-01', openStart, now)).toThrow('after the current cycle');
    expect(() => parseCycleStartDate('2026-05-31', openStart, now)).toThrow('after the current cycle');
    expect(() => parseCycleStartDate('2026-06-02', openStart, now)).not.toThrow();
  });
});
