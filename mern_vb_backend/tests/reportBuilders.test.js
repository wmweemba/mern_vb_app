const rm = require('../utils/strategies/loanAccrual/revolvingMonthly');
const {
  buildLoanRow,
  buildLoansReport,
  buildSavingsReport,
  buildTransactionsReport,
  TRANSACTION_TYPE_LABELS,
} = require('../utils/reportBuilders');

const user = { _id: 'u1', name: 'Maluba Siakapa' };
let idCounter = 0;

// Real strategy-built ledger on a plain object; entries get _ids so reversePayment can find them.
function newLoan(amount, extra = {}) {
  const loan = {
    _id: `loan${++idCounter}`,
    userId: user,
    accrualMode: 'revolving',
    amount,
    createdAt: new Date('2026-06-30'),
    fullyPaid: false,
    interestOutstanding: 0,
    principalBalance: 0,
    entries: [],
    ...extra,
  };
  Object.assign(loan, rm.onDisburse(null, amount, { date: new Date('2026-06-30T08:00:00Z') }));
  tagIds(loan);
  return loan;
}
function tagIds(loan) {
  loan.entries.forEach(e => { if (!e._id) e._id = `e${++idCounter}`; });
}
const day = n => new Date(Date.UTC(2026, 6, n, 9, 0, 0));

function simonLoan() {
  const loan = newLoan(3500);
  [['2026-07', 1], ['2026-08', 5], ['2026-09', 5]].forEach(([p, d]) => {
    rm.accrue(loan, { periodLabel: p, rate: 10, date: day(d) });
    rm.applyPayment(loan, 350, { toInterest: 350, toPrincipal: 0 }, { date: day(d + 1) });
  });
  rm.applyPayment(loan, 350, { toInterest: 350, toPrincipal: 0 }, { date: day(20), chargeInterestShortfall: true });
  rm.applyPayment(loan, 900, { toInterest: 0, toPrincipal: 900 }, { date: day(25) });
  tagIds(loan);
  return loan;
}

describe('buildLoanRow / buildLoansReport', () => {
  test("Simon's Maluba case", () => {
    const row = buildLoanRow(simonLoan());
    expect(row).toMatchObject({
      borrowed: 3500, principalPaid: 900, principalBalance: 2600,
      interestPaid: 1400, interestOwed: 0, totalOutstanding: 2600, mode: 'revolving', status: 'Active',
    });
  });

  test('reversed payment restores never-paid state and drops out of lines', () => {
    const loan = newLoan(3500);
    rm.applyPayment(loan, 900, { toInterest: 0, toPrincipal: 900 }, { date: day(5) });
    tagIds(loan);
    const entry = loan.entries.find(e => e.type === 'principal_payment');
    rm.reversePayment(loan, entry._id, { date: day(6) });
    tagIds(loan);
    const report = buildLoansReport([loan]);
    expect(report.rows[0]).toMatchObject({ principalPaid: 0, principalBalance: 3500, totalOutstanding: 3500 });
    expect(report.lines).toHaveLength(0);
  });

  test('capitalisation', () => {
    const loan = newLoan(1000);
    rm.accrue(loan, { periodLabel: '2026-07', rate: 10, date: day(1) });
    rm.accrue(loan, { periodLabel: '2026-08', rate: 10, capitalise: true, date: day(2) });
    tagIds(loan);
    const report = buildLoansReport([loan]);
    const r = report.rows[0];
    expect(r.capitalised).toBe(100);
    expect(r.principalBalance).toBe(r.borrowed + r.capitalised - r.principalPaid);
    expect(report.hasCapitalised).toBe(true);
  });

  test('top-up sums both disbursements', () => {
    const loan = newLoan(3500);
    rm.onDisburse(loan, 1400, { date: day(2) });
    tagIds(loan);
    expect(buildLoanRow(loan).borrowed).toBe(4900);
  });

  test('scheduled loan interest-first split', () => {
    const loan = {
      _id: 's1', userId: user, accrualMode: 'scheduled', amount: 4000, createdAt: new Date('2026-06-01'), fullyPaid: false,
      installments: [
        { month: 1, principal: 1000, interest: 200, total: 1200, paid: true, paidAmount: 1200, paymentDate: day(1) },
        { month: 2, principal: 1000, interest: 200, total: 1200, paid: false, paidAmount: 150, paymentDate: day(2) },
        { month: 3, principal: 1000, interest: 200, total: 1200, paid: false, paidAmount: 500, paymentDate: day(3) },
        { month: 4, principal: 1000, interest: 200, total: 1200, paid: false, paidAmount: 0 },
      ],
    };
    const row = buildLoanRow(loan);
    expect(row.principalPaid).toBe(1300); // 1000 + 0 + 300
    expect(row.interestPaid).toBe(550); // 200 + 150 + 200
    expect(row.principalBalance).toBe(2700);
    expect(row.interestOwed).toBe(250); // 800 - 550
    expect(row.totalOutstanding).toBe(2950);
  });

  test('lines reconcile with row totals', () => {
    const scheduled = {
      _id: 's2', userId: user, accrualMode: 'scheduled', amount: 2000, createdAt: new Date('2026-06-01'),
      installments: [
        { month: 1, principal: 1000, interest: 100, total: 1100, paid: true, paidAmount: 1100, paymentDate: day(1) },
        { month: 2, principal: 1000, interest: 100, total: 1100, paid: false, paidAmount: 400, paymentDate: day(2) },
      ],
    };
    for (const loan of [simonLoan(), scheduled]) {
      const { rows, lines } = buildLoansReport([loan]);
      expect(+lines.reduce((s, l) => s + l.interest, 0).toFixed(2)).toBe(rows[0].interestPaid);
      expect(+lines.reduce((s, l) => s + l.principal, 0).toFixed(2)).toBe(rows[0].principalPaid);
    }
  });

  test('in-month interest charge is noted on the payment line', () => {
    const { lines } = buildLoansReport([simonLoan()]);
    expect(lines.some(l => l.note === 'In-month interest charged')).toBe(true);
  });
});

describe('buildSavingsReport', () => {
  test('excludes cancelled and totals per member', () => {
    const r = buildSavingsReport([
      { userId: user, amount: 100, month: 'Jan', date: day(1) },
      { userId: user, amount: 50, fine: 5, month: 'Feb', date: day(2) },
      { userId: user, amount: 999, month: 'Mar', date: day(3), cancelled: true },
    ]);
    expect(r.rows).toEqual([{ memberId: 'u1', member: 'Maluba Siakapa', deposits: 2, totalSaved: 150, interestEarned: 0, fines: 5 }]);
    expect(r.lines).toHaveLength(2);
    expect(r.summary).toMatchObject({ memberCount: 1, totalSaved: 150, fines: 5 });
  });
});

describe('buildTransactionsReport', () => {
  const txs = [
    { userId: user, type: 'loan_payment', amount: 350, createdAt: day(2), note: 'a' },
    { userId: user, type: 'saving', amount: 100, createdAt: day(3) },
  ];
  test('labels, newest first, and filter keeps unfiltered types', () => {
    const all = buildTransactionsReport(txs);
    expect(all.rows[0].typeLabel).toBe('Saving');
    const f = buildTransactionsReport(txs, { type: 'loan_payment' });
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0].typeLabel).toBe('Loan repayment');
    expect(f.summary).toEqual({ count: 1, net: 350 });
    expect(f.types.map(t => t.value).sort()).toEqual(['loan_payment', 'saving']);
  });
  test('labels cover the Transaction enum', () => {
    const Transaction = require('../models/Transaction');
    const enumVals = Transaction.schema.path('type').enumValues;
    enumVals.forEach(v => expect(TRANSACTION_TYPE_LABELS[v]).toBeDefined());
  });
});
