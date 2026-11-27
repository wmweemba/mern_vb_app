/** docs/plan_kamesha_phase_d.md Part 2: the pure threshold solver. */
const { computeThreshold } = require('../utils/threshold');

const NOVEMBER_2026 = {
  Chansa: 20000, Katongo: 13700, Uche: 6000, Idah: 50000, Sampa: 15000, Florence: 15000, Leocrisia: 30000,
  Veronique: 4000, 'Patricia Mwale': 4000, William: 20000, Mpanga: 60000, Oliver: 20000, Farai: 10000,
  Chilala: 20000, Brenda: 30000, Edna: 5000, Naomi: 4000, Theresa: 15000, 'Patricia Ngandu': 50000, Aimee: 4000,
};
const list = (obj) => Object.entries(obj).map(([name, borrowed]) => ({ userId: name, name, borrowed }));
const run = (members, pot, roundingStep = 1, interestRate = 10) => computeThreshold({ members, pot, roundingStep, interestRate });

test('golden: November 2026', () => {
  const r = run(list(NOVEMBER_2026), 125790.13);
  expect(r.exactThreshold).toBe(20099.34);
  expect(r.threshold).toBe(20100);
  expect(r.totals).toEqual({ forced: 125800, interest: 12580, overLend: 9.87, membersForced: 15 });
  const forced = Object.fromEntries(r.members.filter(m => m.forcedAmount > 0).map(m => [m.name, m.forcedAmount]));
  expect(forced).toEqual({
    Uche: 14100, Veronique: 16100, 'Patricia Mwale': 16100, Naomi: 16100, Aimee: 16100, Edna: 15100, Farai: 10100,
    Katongo: 6400, Sampa: 5100, Florence: 5100, Theresa: 5100, Chansa: 100, William: 100, Oliver: 100, Chilala: 100,
  });
  expect(r.members.find(m => m.name === 'Uche').interest).toBe(1410);
});

test('a pot large enough forces everyone', () => {
  const r = run(list({ a: 100, b: 200, c: 300 }), 1000);
  expect([r.threshold, r.totals.membersForced]).toEqual([534, 3]);
  expect(r.totals.overLend).toBe(2);
});

test('a threshold exactly on a step is not rounded up again', () => {
  const r = run(list({ a: 0, b: 100 }), 300, 100);
  expect([r.exactThreshold, r.threshold, r.totals.overLend]).toEqual([200, 200, 0]);
  // Floating point noise (0.1 + 0.2) must not push a whole step up either.
  expect(run(list({ a: 0.1, b: 0.2 }), 1999.7, 1).threshold).toBe(1000);
});

test('step 100 rounds up', () => {
  const r = run(list(NOVEMBER_2026), 125790.13, 100);
  expect([r.threshold, r.totals.forced]).toEqual([20100, 125800]);
  expect(run(list({ a: 0 }), 101, 100).threshold).toBe(200);
});

test('a single member', () => {
  const r = run(list({ a: 500 }), 250.5);
  expect([r.exactThreshold, r.threshold, r.members[0].forcedAmount]).toEqual([750.5, 751, 251]);
});

test('ties in borrowed are treated alike', () => {
  const r = run(list({ a: 100, b: 100, c: 100, d: 900 }), 300);
  expect(r.members.map(m => m.forcedAmount)).toEqual([100, 100, 100, 0]);
});

test('refuses a bad pot, no members or a bad step', () => {
  const one = list({ a: 0 });
  for (const args of [[one, 0], [one, -1], [one, 'x'], [[], 100], [one, 100, 0], [one, 100, -1]]) {
    expect(() => run(...args)).toThrow(expect.objectContaining({ status: 400 }));
  }
});
