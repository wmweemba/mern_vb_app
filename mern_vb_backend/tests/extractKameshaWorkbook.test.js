/**
 * Unit tests for scripts/extractKameshaWorkbook.js.
 *
 * Every name and figure here is made up. Real Kamesha data never goes in the repo.
 *
 * The workbook-level tests need the `xlsx` package, which is a frontend
 * dependency. They run when it can be resolved (backend node_modules, the sibling
 * frontend's node_modules, or XLSX_PATH) and are skipped otherwise.
 */
const os = require('os');
const path = require('path');
const ex = require('../scripts/extractKameshaWorkbook');

const XLSX = ex.loadXlsx();
const withXlsx = XLSX ? describe : describe.skip;

describe('classifyFine', () => {
  test('meeting fines by amount when there is no note', () => {
    expect(ex.classifyFine({ amount: 10, note: '' }).kind).toBe('meeting');
    expect(ex.classifyFine({ amount: 50, note: '' }).kind).toBe('meeting');
    expect(ex.classifyFine({ amount: 300, note: 'Missed two meetings in a row' }).kind).toBe('meeting');
  });

  test('late and missed savings come from the note', () => {
    expect(ex.classifyFine({ amount: 200, note: 'Late Subscription' }).kind).toBe('late_savings');
    expect(ex.classifyFine({ amount: 500, note: 'Failure to make savings by cutoff.' }).kind).toBe('missed_savings');
    expect(ex.classifyFine({ amount: 500, note: 'Failure to subscribe by cutoff' }).kind).toBe('missed_savings');
  });

  test('a fine equal to the loan table penalty for the month is a missed instalment', () => {
    const r = ex.classifyFine({ amount: 375, note: '', loanPenaltyAmounts: [375] });
    expect(r.kind).toBe('missed_instalment');
  });

  test('a note about the loan wins over the amount', () => {
    expect(ex.classifyFine({ amount: 300, note: 'Failure to make loan payment' }).kind).toBe('missed_instalment');
  });

  test('anything else is NOT guessed', () => {
    expect(ex.classifyFine({ amount: 75, note: '' }).kind).toBeNull();
    expect(ex.classifyFine({ amount: 200, note: 'something else' }).kind).toBeNull();
    expect(ex.classifyFine({ amount: 50, note: 'paid in kind' }).kind).toBeNull();
  });
});

describe('allocateFinePayments', () => {
  const fine = (id, monthIndex, amount) => ({ id, monthIndex, amount });

  test('matches a payment to the fine of the same amount, oldest first', () => {
    const fines = [fine('a', 0, 50), fine('b', 1, 300), fine('c', 2, 50)];
    const r = ex.allocateFinePayments(fines, [{ monthIndex: 3, amount: 300 }, { monthIndex: 3, amount: 50 }]);
    expect(r.unmatched).toEqual([]);
    expect(r.state.find((s) => s.f.id === 'b').paid).toBe(300);
    expect(r.state.find((s) => s.f.id === 'a').paid).toBe(50);
    expect(r.state.find((s) => s.f.id === 'c').paid).toBe(0);
  });

  test('a payment cannot settle a fine charged in a later month', () => {
    const r = ex.allocateFinePayments([fine('a', 3, 10)], [{ monthIndex: 1, amount: 10 }]);
    expect(r.state[0].paid).toBe(0);
    expect(r.unmatched).toEqual([{ monthIndex: 1, amount: 10 }]);
  });

  test('money beyond the fines is returned as unmatched, never forced onto a fine', () => {
    const r = ex.allocateFinePayments([fine('a', 0, 200)], [{ monthIndex: 1, amount: 210 }]);
    expect(r.state[0].paid).toBe(200);
    expect(r.unmatched).toEqual([{ monthIndex: 1, amount: 10 }]);
  });
});

describe('nthWeekday', () => {
  test('second Saturdays of cycle 2, 2026', () => {
    const dates = [7, 8, 9, 10, 11, 12].map((m) => ex.nthWeekday(2026, m, 6, 2));
    expect(dates).toEqual(['2026-07-11', '2026-08-08', '2026-09-12', '2026-10-10', '2026-11-14', '2026-12-12']);
  });
});

describe('assertOutsideRepo', () => {
  test('refuses a path inside the repository', () => {
    expect(() => ex.assertOutsideRepo(path.join(__dirname, '..', 'fixture.json'))).toThrow(/inside the repository/);
    expect(() => ex.assertOutsideRepo(path.join(__dirname, '..', '..', 'docs', 'fixture.json'))).toThrow(/inside the repository/);
  });

  test('accepts a path outside the repository', () => {
    expect(() => ex.assertOutsideRepo(path.join(os.tmpdir(), 'kamesha-fixture-test', 'fixture.json'))).not.toThrow();
  });
});

describe('validateTimes', () => {
  const credits = [
    { id: 'C1', date: '2030-01-02', time: '09:00', amount: 1000 },
    { id: 'C2', date: '2030-01-03', time: null, amount: 500 },
  ];

  test('flags an assignment that holds more than the credit', () => {
    const r = ex.validateTimes({ credits, assignments: [{ credit: 'C1', member: 'Ada', parts: [{ purpose: 'savings', amount: 1200 }] }] });
    expect(r.errors.join(' ')).toMatch(/more than it holds/);
  });

  test('flags an unknown credit and lists unassigned credits', () => {
    const r = ex.validateTimes({ credits, assignments: [{ credit: 'C9', member: 'Ada', parts: [] }, { credit: 'C1', member: 'Ada', parts: [{ purpose: 'savings', amount: 1000 }] }] });
    expect(r.errors.join(' ')).toMatch(/unknown credit C9/);
    expect(r.unassigned.map((c) => c.id)).toEqual(['C2']);
  });
});

describe('runControls', () => {
  test('fails when the roster, borrowed total or kept loans do not reproduce', () => {
    const ctx = { roster: [{ name: 'Ada' }], members: [], loans: [{ amount: 100, keptAmount: 5 }], loanSummary: { rows: [], cells: {} } };
    const results = ex.runControls(ctx);
    const failed = results.filter((c) => !c.ok).map((c) => c.label);
    expect(failed).toEqual(expect.arrayContaining(['members on the roster', 'total borrowed (member sheets)', 'kept loans (table in this script)']));
  });
});

withXlsx('parseMemberSheet (made-up workbook, columns in a different order from the real sheets)', () => {
  function buildSheet() {
    const aoa = [
      ['Month', 'Interest Earned', 'Savings', 'Fine Pending', 'Fine Paid'],
      ['July', 250, 500, null, null],
      ['August', 40, 100, 50, null, 'Missing meeting'],
      ['September', 30, 100],
      ['October', 20, 100, null, 50],
      ['November', 10, 100],
      ['December'],
      ['', 350, 900, 50, 50],
      [],
      ['Initial Loan schedule'],
      ['Month', 'Amt', '1st', '2nd'],
      ['July'],
      ['August', 3000],
      ['September', null, 1800],
      ['October', null, null, 1650],
      [],
      ['Actual Loan Payments'],
      ['Month', 'Loan obtained', 'Scheduled Loan Interest', 'Loan interest', 'Loan Payment', 'Penalty', 'Balance'],
      ['July'],
      ['August', 3000, null, null, null, null, 3000],
      ['September', null, 1800, 300, 1800, 0, 1500],
      ['October', null, 1650, 150, null, 247.5, 1897.5],
      ['November', null, null, 189.75],
      ['December'],
      ['Totals', 3000, null, 639.75, 1800],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // SUM cell under the payment column, as the real sheets have
    ws[XLSX.utils.encode_cell({ r: 24, c: 4 })] = { t: 'n', v: 1800, f: 'SUM(E19:E24)' };
    ws[XLSX.utils.encode_cell({ r: 24, c: 3 })] = { t: 'n', v: 639.75, f: 'SUM(D19:D24)' };
    return ws;
  }

  test('finds columns by header text, classifies fines and reads the printed schedule', () => {
    const issues = [];
    const parsed = ex.parseMemberSheet(XLSX, buildSheet(), 'Ada', issues);

    expect(parsed.savings.filter((s) => s.amount).map((s) => s.amount)).toEqual([500, 100, 100, 100, 100]);
    expect(parsed.savings[0].interestEarned).toBe(250);
    expect(parsed.sheetTotals.savings.value).toBe(900);

    expect(parsed.loan.amount).toBe(3000);
    expect(parsed.loan.monthTaken).toBe('2026-08');
    expect(parsed.loan.termMonths).toBe(2);
    expect(parsed.loan.printedSchedule).toEqual([
      { month: '2026-09', payment: 1800 },
      { month: '2026-10', payment: 1650 },
    ]);
    // 'Scheduled Loan Interest' is really the scheduled payment; 'Loan interest' is the interest
    const sep = parsed.loan.months.find((m) => m.month === '2026-09');
    expect(sep.sheetScheduledPayment).toBe(1800);
    expect(sep.interest).toBe(300);
    expect(parsed.headerNotes.join(' ')).toMatch(/Scheduled Loan Interest/);
    expect(parsed.sheetTotals.loanPayments).toBe(1800);

    const meeting = parsed.fines.find((f) => f.kind === 'meeting');
    expect(meeting).toMatchObject({ month: '2026-08', amount: 50, paid: true, paidMonth: '2026-10' });
    const penalty = parsed.fines.find((f) => f.kind === 'missed_instalment');
    expect(penalty).toMatchObject({ month: '2026-10', amount: 247.5, paid: false });
    expect(issues.filter((i) => i.kind === 'unclassified_fine')).toEqual([]);
  });

  test('reports an unclassifiable fine instead of guessing', () => {
    const ws = buildSheet();
    ws[XLSX.utils.encode_cell({ r: 2, c: 3 })] = { t: 'n', v: 75 }; // August fine becomes K75
    ws[XLSX.utils.encode_cell({ r: 2, c: 5 })] = { t: 's', v: 'odd' };
    const issues = [];
    const parsed = ex.parseMemberSheet(XLSX, ws, 'Ada', issues);
    expect(parsed.fines.find((f) => f.amount === 75).kind).toBeNull();
    expect(issues.some((i) => i.kind === 'unclassified_fine')).toBe(true);
  });

  test('builds a resolver that uses the alias table and unique first names', () => {
    const resolve = ex.buildResolver([{ name: 'Ada Example' }, { name: 'Bola Sample' }, { name: "Cara O'Test" }, { name: 'Cara Other' }]);
    expect(resolve('Ada')).toBe('Ada Example');
    expect(resolve('Bola Sample')).toBe('Bola Sample');
    expect(resolve('Cara')).toBeNull(); // two Caras: refuses to guess
    expect(resolve('Sample')).toBe('Bola Sample'); // unique surname
  });
});
