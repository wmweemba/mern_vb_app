/**
 * Reads Uche's Kamesha workbook (and the November arrival-times JSON) and emits
 * the JSON fixture that the Phase F seed (scripts/seedGroupFromFixture.js)
 * consumes. Same split as the Grace migration: reading a spreadsheet and writing
 * to a financial database are different jobs, and the artifact in between is
 * reviewable by a human (Opus, William, the accountants).
 *
 *   node scripts/extractKameshaWorkbook.js <workbook.xlsx> <times.json> <out.json>
 *
 * The output holds real member names and finances. It is NEVER committed and
 * this script refuses to write it anywhere inside the repository. Keep it on
 * Drive. Unit tests use made-up names and figures only.
 *
 * Design rules (docs/plan_kamesha_phase_f.md section 3, F1):
 *  - Columns are found by header TEXT, never by position (member sheets differ).
 *  - Sheet tab -> member names go through an explicit alias table.
 *  - Fines are classified by kind from the sheet's note text, column and amount.
 *    Anything that cannot be classified is REPORTED, never guessed.
 *  - Control totals are asserted. Any mismatch exits non-zero and writes nothing.
 *  - Corrections are applied in code and logged on every run.
 *
 * `xlsx` is a frontend dependency, not a backend one. It is resolved from the
 * backend first and then from the sibling frontend's node_modules.
 */
const fs = require('fs');
const path = require('path');

// ── Constants ────────────────────────────────────────────────────────────────

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const YEAR = 2026;
const CYCLE_MONTHS = ['july', 'august', 'september', 'october', 'november', 'december'];
const NOVEMBER = 4; // index into CYCLE_MONTHS
const FIRST_FUTURE = 5; // December: shown on the sheet but not yet happened

const monthKey = (i) => `${YEAR}-${String(7 + i).padStart(2, '0')}`;

/** Sheet tabs that are not members. Verified empty by the extractor. */
const NON_MEMBER_SHEETS = {
  Julia: 'Blank January-June template: no savings, loans or fines on it, and not on the Dashboard roster.',
};
const NON_MEMBER_SHEET_NAMES = ['Dashboard', 'Loan Summary', 'Monthly Deposits'];

/** Sheet tab -> canonical full name (the Dashboard spelling). */
const SHEET_ALIASES = {
  'patricia m': 'Patricia Mwale',
  mpanga: 'Kasonde Mpanga',
  'patricia ngandu': "Patricia Nga'ndu",
  'caroline aimee': 'Aimee Wanya',
  // first-name tabs resolve by unique first-name match against the roster
};

/** Other spellings seen on Monthly Deposits and the bank statements. */
const NAME_VARIANTS = {
  'loecrisia mwanamoonga': 'Leocrisia Mwanamoonga',
  'veronque wanya': 'Veronique Wanya',
  'oliver mwenyachanya': 'Oliver Mwenechanya',
  'patricia ngandu': "Patricia Nga'ndu",
  'patricia nga’ndu': "Patricia Nga'ndu",
};

/**
 * Loans kept in the bank (plan_kamesha_demo.md O3, William 2026-11-27). Not on
 * the sheet per member, only as the K24,666.67 aggregate on Loan Summary.
 */
const KEPT_LOANS = {
  'William Mweemba': 6666.67,
  'Chilala Jere Kabaso': 10000,
  'Veronique Wanya': 2000,
  'Patricia Mwale': 2000,
  'Naomi Sakala': 2000,
  'Aimee Wanya': 2000,
};

/** Meeting-fine amounts (constitution): joined late, missed meeting, two missed. */
const MEETING_FINE_AMOUNTS = [10, 50, 300];

const CONTROL_TOTALS = {
  members: 20,
  totalBorrowed: 395700,
  agreedBankBalance: 150456.8,
  keptLoans: 24666.67,
  thresholdPot: 125790.13,
  forcedLoansTotal: 125800,
  thresholdAmount: 20100,
  futureSavings: 3000,
  adminFund: 1110, // William's November notes; the sheet has no per-member admin fees
  statementCreditsTotal: 84598, // 84,794.92 total credits less K196.92 interest, 14th Nov statement
};

/** Group settings from plan section 4, using the GroupSettings schema field names. */
const GROUP_SETTINGS = {
  interestRate: 10,
  interestMethod: 'reducing',
  loanMode: 'scheduled',
  savingsInterestRate: 10,
  cycleLengthMonths: 6,
  minimumSavingsMonth1: 3000,
  minimumSavingsMonthly: 1000,
  maximumSavingsFirst3Months: 5000,
  policies: {
    loanAccrual: 'scheduled_reducing',
    loanLimit: 'none',
    forcedBorrowing: 'threshold',
    savingsInterest: 'time_weighted',
    arrearsInterest: 'previous_balance',
  },
  thresholdRoundingStep: 100,
  loanTermByAmount: [
    { maxAmount: 2000, months: 1 },
    { maxAmount: 5000, months: 2 },
    { maxAmount: 19999, months: 3 },
    { maxAmount: null, months: 4 },
  ],
  penaltyRules: {
    enabled: true,
    meetingRule: { weekday: 6, nth: 2 },
    paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
    nonPaymentCutoff: { time: '14:00' },
    latePaymentFee: 200,
    missedSavingsFine: 500,
    missedInstalmentRate: 15,
    endOfScheduleFine: 1000,
  },
};

// ── Small helpers ────────────────────────────────────────────────────────────

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const isNum = (v) => typeof v === 'number' && !Number.isNaN(v);
const num = (v) => (isNum(v) ? v : 0);
const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const norm = (s) => clean(s).toLowerCase().replace(/[’‘`]/g, "'");
const nameKey = (s) => norm(s).replace(/'/g, '');

function loadXlsx() {
  const candidates = [
    'xlsx',
    path.join(REPO_ROOT, 'mern-vb-frontend', 'node_modules', 'xlsx'),
    // a worktree has no node_modules of its own: fall back to the main checkout
    ...(process.env.XLSX_PATH ? [process.env.XLSX_PATH] : []),
  ];
  for (const c of candidates) {
    try { return require(c); } catch (_) { /* try the next one */ }
  }
  return null;
}

/** Second Saturday of the given month (the group's meeting rule). */
function nthWeekday(year, month1, weekday, nth) {
  const first = new Date(Date.UTC(year, month1 - 1, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${year}-${String(month1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthIndexOf(label) {
  const t = norm(label);
  if (!t) return -1;
  return CYCLE_MONTHS.findIndex((m) => m === t || m.startsWith(t.slice(0, 3)) && t.slice(0, 3).length === 3 && m.slice(0, 3) === t.slice(0, 3));
}

// ── Worksheet access ─────────────────────────────────────────────────────────

/** Absolute-coordinate view of a worksheet (sheets start at A1 or A2). */
function makeGrid(XLSX, ws) {
  const ref = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1');
  const cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  return {
    lastRow: ref.e.r,
    lastCol: ref.e.c,
    raw: cell,
    v(r, c) { const x = cell(r, c); return x ? x.v : undefined; },
    f(r, c) { const x = cell(r, c); return x && x.f ? String(x.f) : null; },
    text(r, c) { return clean(this.v(r, c)); },
    rowCells(r) {
      const out = [];
      for (let c = 0; c <= ref.e.c; c++) {
        const v = this.v(r, c);
        if (v !== undefined && v !== null && v !== '') out.push({ c, v });
      }
      return out;
    },
  };
}

/** Map header cells to keys by regex (first matching rule per column; first column per key). */
function mapColumns(grid, headerRow, rules) {
  const cols = {};
  const unmatched = [];
  for (let c = 0; c <= Math.min(grid.lastCol, 30); c++) {
    const text = norm(grid.v(headerRow, c));
    if (!text) continue;
    const rule = rules.find((r) => r.re.test(text));
    if (rule && cols[rule.key] === undefined) cols[rule.key] = c;
    else if (!rule) unmatched.push({ c, text });
  }
  return { cols, unmatched };
}

const SAVINGS_RULES = [
  { key: 'month', re: /^month$/ },
  { key: 'savings', re: /^savings?$/ },
  { key: 'interest', re: /^interest earned$/ },
  { key: 'admin', re: /^a(d)?min\.? fees?$/ },
  { key: 'finePaid', re: /^fine\s*(payment|paid)s?$/ },
  { key: 'fine', re: /^fines?(\s*pending)?$/ },
  { key: 'loanDisbursed', re: /^loan$/ },
  { key: 'loanPayment', re: /^(actual )?loan payment$/ },
  { key: 'futureSavings', re: /^future savings$/ },
  { key: 'pending', re: /^pend/ },
  { key: 'totalDeposits', re: /^total deposits?$/ },
];

const SCHEDULE_RULES = [
  { key: 'month', re: /^month$/ },
  { key: 'amount', re: /^amt$/ },
];

// "Scheduled ..." headers are matched on the prefix because the sheets mislabel
// them: 'Scheduled Loan Interest' (Leocrisia), 'Schedueld Loan interest' (Mpanga)
// and 'Scheduled Interest Repayment' (Naomi, Theresa) all hold the scheduled PAYMENT.
const ACTUAL_RULES = [
  { key: 'month', re: /^month$/ },
  { key: 'obtained', re: /^loan obtained$/ },
  { key: 'scheduled', re: /^sched/ },
  { key: 'interest', re: /^loan interest$/ },
  { key: 'interest2', re: /^loan 2 interest$/ },
  { key: 'payment', re: /^(actual )?loan (payment|repayment)s?$/ },
  { key: 'penalty', re: /^penalty$/ },
  { key: 'balance', re: /^balance$/ },
];

const INSTALMENT_HEADER = /^(\d)(st|nd|rd|th)$/;

// ── Fine classification ──────────────────────────────────────────────────────

/**
 * Classify a fine charged in the savings table.
 * Returns { kind, basis } with kind null when it cannot be classified.
 * `loanPenaltyAmounts` are the Penalty-column amounts for the same month.
 */
function classifyFine({ amount, note, loanPenaltyAmounts = [] }) {
  const n = norm(note);
  const matchesLoanPenalty = loanPenaltyAmounts.some((a) => Math.abs(a - amount) < 0.01);
  if (matchesLoanPenalty) return { kind: 'missed_instalment', basis: 'amount equals the loan table penalty for the month' };
  if (/loan|instal|outstanding/.test(n)) return { kind: 'missed_instalment', basis: 'note mentions the loan' };
  if (/(saving|subscri)/.test(n) && /(cutoff|cut-off|failure|fail)/.test(n)) return { kind: 'missed_savings', basis: 'note: failure to save or subscribe by the cutoff' };
  if (/(late)/.test(n) && /(subscri|saving)/.test(n)) return { kind: 'late_savings', basis: 'note: late subscription' };
  if (/meeting/.test(n) && MEETING_FINE_AMOUNTS.includes(amount)) return { kind: 'meeting', basis: 'note mentions a meeting' };
  if (!n && MEETING_FINE_AMOUNTS.includes(amount)) return { kind: 'meeting', basis: 'amount only (no note): K10, K50 and K300 are the meeting fines' };
  return { kind: null, basis: 'not classified' };
}

/**
 * Match fine payments to charged fines. Exact-amount match first (oldest first),
 * then the oldest outstanding fine receives the rest. Payments left with no fine
 * to cover are returned as `unmatched` and never forced onto a fine.
 */
function allocateFinePayments(fines, payments) {
  const state = fines.map((f) => ({ f, paid: 0 }));
  const unmatched = [];
  const links = [];
  for (const p of [...payments].sort((a, b) => a.monthIndex - b.monthIndex)) {
    let left = p.amount;
    // a payment can only settle a fine already charged in that month or earlier
    const eligible = state.filter((s) => s.f.monthIndex <= p.monthIndex);
    const exact = eligible.find((s) => Math.abs(s.f.amount - s.paid - left) < 0.01);
    const order = exact ? [exact, ...eligible.filter((s) => s !== exact)] : eligible;
    for (const s of order) {
      if (left <= 0.004) break;
      const owed = r2(s.f.amount - s.paid);
      if (owed <= 0.004) continue;
      const take = Math.min(owed, left);
      s.paid = r2(s.paid + take);
      left = r2(left - take);
      links.push({ fineId: s.f.id, month: monthKey(p.monthIndex), amount: take });
      if (s.paid >= s.f.amount - 0.004) s.paidMonthIndex = p.monthIndex;
    }
    if (left > 0.004) unmatched.push({ monthIndex: p.monthIndex, amount: left });
  }
  return { state, unmatched, links };
}

// ── Member sheet parser ──────────────────────────────────────────────────────

function findRow(grid, test, from = 0, to = grid.lastRow) {
  for (let r = from; r <= Math.min(to, grid.lastRow); r++) if (test(r)) return r;
  return -1;
}

function totalCell(grid, row, col) {
  // the total sits on the totals row, or on the row below it (Florence)
  for (const r of [row, row + 1]) {
    const v = grid.v(r, col);
    if (isNum(v)) return { value: r2(v), formula: grid.f(r, col), row: r };
  }
  return null;
}

function parseMemberSheet(XLSX, ws, sheetName, issues) {
  const g = makeGrid(XLSX, ws);
  const out = {
    sheet: sheetName,
    headerNotes: [],
    savings: [],
    futureSavings: [],
    chargedFines: [],
    finePayments: [],
    loan: null,
    sheetTotals: {},
  };

  // 1. Savings table
  const sHeader = findRow(g, (r) => norm(g.v(r, 0)) === 'month' && g.rowCells(r).some((x) => /^savings?$/.test(norm(x.v))));
  if (sHeader < 0) throw new Error(`${sheetName}: savings table header not found`);
  const sMap = mapColumns(g, sHeader, SAVINGS_RULES);
  const sc = sMap.cols;
  if (sc.savings === undefined || sc.interest === undefined) throw new Error(`${sheetName}: savings/interest columns not found`);

  const monthRows = {};
  for (let r = sHeader + 1; r <= sHeader + 8; r++) {
    const mi = monthIndexOf(g.v(r, 0));
    if (mi >= 0) monthRows[mi] = r;
  }
  const lastMonthRow = Math.max(...Object.values(monthRows));
  const sTotalsRow = lastMonthRow + 1;

  const notesByMonth = {};
  const rawFines = [];
  const rawPayments = [];
  for (let mi = 0; mi < CYCLE_MONTHS.length; mi++) {
    const r = monthRows[mi];
    if (r === undefined) continue;
    const savings = num(g.v(r, sc.savings));
    const interest = num(g.v(r, sc.interest));
    // note text: any string in the row beyond column A, ignoring stray single characters
    const note = g.rowCells(r)
      .filter((x) => x.c > 0 && typeof x.v === 'string' && clean(x.v).length > 1 && clean(x.v) !== '-')
      .map((x) => clean(x.v)).join(' | ');
    notesByMonth[mi] = note;
    const admin = sc.admin !== undefined ? num(g.v(r, sc.admin)) : 0;
    if (admin) issues.push({ kind: 'admin_fee_on_sheet', member: sheetName, message: `Admin Fees cell is filled for ${monthKey(mi)}: K${admin}` });
    out.savings.push({ month: monthKey(mi), monthIndex: mi, amount: r2(savings), interestEarned: r2(interest), note: note || null, future: mi >= FIRST_FUTURE });
    const fine = sc.fine !== undefined ? num(g.v(r, sc.fine)) : 0;
    const paid = sc.finePaid !== undefined ? num(g.v(r, sc.finePaid)) : 0;
    if (fine) rawFines.push({ monthIndex: mi, amount: r2(fine), note });
    if (paid) rawPayments.push({ monthIndex: mi, amount: r2(paid) });
    const fut = sc.futureSavings !== undefined ? num(g.v(r, sc.futureSavings)) : 0;
    if (fut) out.futureSavings.push({ month: monthKey(mi), amount: r2(fut) });
  }

  // 2. Printed schedule
  const schLabel = findRow(g, (r) => /loan schedule/.test(norm(g.v(r, 0))), sHeader + 1);
  let schedule = null;
  let actualLabel = findRow(g, (r) => /^actual loan payments/.test(norm(g.v(r, 0))), sHeader + 1);
  if (actualLabel < 0) throw new Error(`${sheetName}: 'Actual Loan Payments' block not found`);
  if (schLabel >= 0) {
    const schHeader = findRow(g, (r) => norm(g.v(r, 0)) === 'month', schLabel, actualLabel);
    const instCols = [];
    for (let c = 0; c <= g.lastCol; c++) if (INSTALMENT_HEADER.test(norm(g.v(schHeader, c)))) instCols.push(c);
    const amtCol = mapColumns(g, schHeader, SCHEDULE_RULES).cols.amount;
    const loans = [];
    const instalments = [];
    for (let r = schHeader + 1; r < actualLabel; r++) {
      const mi = monthIndexOf(g.v(r, 0));
      if (mi < 0) continue;
      const amt = num(g.v(r, amtCol));
      if (amt > 0) loans.push({ monthIndex: mi, amount: r2(amt), row: r });
      for (const c of instCols) {
        const v = g.v(r, c);
        if (isNum(v) && v > 0) instalments.push({ monthIndex: mi, month: monthKey(mi), payment: r2(v), column: norm(g.v(schHeader, c)) });
      }
    }
    // the stray 'B/4' divisor next to the label: cached value is the instalment size
    let divisorTerm = null;
    for (let r = schLabel; r <= schLabel + 1; r++) {
      for (let c = 2; c <= g.lastCol; c++) {
        const f = g.f(r, c);
        const m = f && /^\(?B\d+\)?\/(\d+)\)?$/.exec(f.replace(/\s/g, ''));
        if (m && isNum(g.v(r, c)) && g.v(r, c) > 0 && loans[0]) divisorTerm = { divisor: +m[1], instalmentSize: r2(g.v(r, c)) };
      }
    }
    schedule = { loans, instalments, divisorTerm };
  }

  // 3. Actual loan table
  const aHeader = findRow(g, (r) => norm(g.v(r, 0)) === 'month' && /loan obtained/.test(norm(g.v(r, 1))), actualLabel);
  if (aHeader < 0) throw new Error(`${sheetName}: actual loan table header not found`);
  const aMap = mapColumns(g, aHeader, ACTUAL_RULES);
  const ac = aMap.cols;
  for (const key of ['obtained', 'interest', 'payment']) {
    if (ac[key] === undefined) throw new Error(`${sheetName}: loan table column '${key}' not found`);
  }
  if (ac.scheduled !== undefined) {
    const h = clean(g.v(aHeader, ac.scheduled));
    if (/interest/i.test(h)) out.headerNotes.push(`column '${h}' holds the scheduled PAYMENT (value equals the printed instalment), not interest`);
  }
  if (ac.interest2 !== undefined) {
    for (let r = aHeader + 1; r < aHeader + 8; r++) if (num(g.v(r, ac.interest2))) issues.push({ kind: 'unread_column', member: sheetName, message: `'Loan 2 Interest' column has a value on row ${r + 1}` });
  }
  const aMonths = [];
  let aLastRow = aHeader;
  let obtained = null;
  for (let r = aHeader + 1; r <= aHeader + 8; r++) {
    const mi = monthIndexOf(g.v(r, 0));
    if (mi < 0) continue;
    aLastRow = r;
    const ob = num(g.v(r, ac.obtained));
    if (ob > 0) {
      if (obtained) throw new Error(`${sheetName}: more than one loan on the sheet (unsupported)`);
      obtained = { monthIndex: mi, amount: r2(ob) };
    }
    const note = g.rowCells(r)
      .filter((x) => x.c > 0 && typeof x.v === 'string' && clean(x.v).length > 1)
      .filter((x) => x.c !== ac.balance)
      .map((x) => clean(x.v)).join(' | ');
    aMonths.push({
      month: monthKey(mi),
      monthIndex: mi,
      interest: isNum(g.v(r, ac.interest)) ? r2(g.v(r, ac.interest)) : null,
      sheetScheduledPayment: ac.scheduled !== undefined && isNum(g.v(r, ac.scheduled)) ? r2(g.v(r, ac.scheduled)) : null,
      payment: isNum(g.v(r, ac.payment)) ? r2(g.v(r, ac.payment)) : null,
      penalty: ac.penalty !== undefined && isNum(g.v(r, ac.penalty)) ? r2(g.v(r, ac.penalty)) : null,
      balance: ac.balance !== undefined && isNum(g.v(r, ac.balance)) ? r2(g.v(r, ac.balance)) : null,
      note: note || null,
      future: mi >= FIRST_FUTURE,
    });
  }
  // loan totals row: the row holding SUM formulas under the table
  const aTotalsRow = findRow(g, (r) => ['obtained', 'interest', 'payment'].some((k) => /^SUM\(/i.test(g.f(r, ac[k]) || '')), aLastRow + 1, aLastRow + 8);
  out.sheetTotals.loanPayments = aTotalsRow >= 0 && isNum(g.v(aTotalsRow, ac.payment)) ? r2(g.v(aTotalsRow, ac.payment)) : null;
  out.sheetTotals.loanInterest = aTotalsRow >= 0 && isNum(g.v(aTotalsRow, ac.interest)) ? r2(g.v(aTotalsRow, ac.interest)) : null;

  if (obtained) {
    if (schedule && schedule.loans.length && (schedule.loans[0].monthIndex !== obtained.monthIndex || Math.abs(schedule.loans[0].amount - obtained.amount) > 0.01)) {
      issues.push({ kind: 'loan_mismatch', member: sheetName, message: `printed schedule loan (${schedule.loans[0].month || monthKey(schedule.loans[0].monthIndex)} K${schedule.loans[0].amount}) differs from the actual table (${monthKey(obtained.monthIndex)} K${obtained.amount})` });
    }
    const instalments = (schedule ? schedule.instalments : []).map(({ month, payment }) => ({ month, payment }));
    out.loan = {
      monthTaken: monthKey(obtained.monthIndex),
      monthIndex: obtained.monthIndex,
      amount: obtained.amount,
      termMonths: instalments.length,
      printedSchedule: instalments,
      divisorTerm: schedule ? schedule.divisorTerm : null,
      months: aMonths.map(({ monthIndex, ...rest }) => rest),
    };
  } else if (aMonths.some((m) => m.payment || m.interest)) {
    issues.push({ kind: 'loan_without_amount', member: sheetName, message: 'loan table has payments or interest but no loan amount' });
  }

  // 4. Sheet SUM cells
  out.sheetTotals.savings = totalCell(g, sTotalsRow, sc.savings);
  out.sheetTotals.interest = totalCell(g, sTotalsRow, sc.interest);
  out.sheetTotals.fine = sc.fine !== undefined ? totalCell(g, sTotalsRow, sc.fine) : null;
  out.sheetTotals.finePaid = sc.finePaid !== undefined ? totalCell(g, sTotalsRow, sc.finePaid) : null;
  out.sheetTotals.futureSavings = sc.futureSavings !== undefined ? totalCell(g, sTotalsRow, sc.futureSavings) : null;

  // 5. Fines: classify and match payments
  const loanPenaltiesByMonth = {};
  if (out.loan) {
    for (const m of aMonths) if (m.penalty && m.penalty > 0) (loanPenaltiesByMonth[m.monthIndex] = loanPenaltiesByMonth[m.monthIndex] || []).push(m.penalty);
  }
  const fines = [];
  rawFines.forEach((rf, i) => {
    const cls = classifyFine({ amount: rf.amount, note: rf.note, loanPenaltyAmounts: loanPenaltiesByMonth[rf.monthIndex] || [] });
    fines.push({ id: `${sheetName}#f${i + 1}`, monthIndex: rf.monthIndex, month: monthKey(rf.monthIndex), amount: rf.amount, kind: cls.kind, kindBasis: cls.basis, note: rf.note || null, source: 'savings table' });
  });
  // loan-table penalties that are not already a savings-table fine
  for (const m of aMonths) {
    if (!(m.penalty > 0)) continue;
    if (fines.some((f) => f.monthIndex === m.monthIndex && f.kind === 'missed_instalment' && Math.abs(f.amount - m.penalty) < 0.01)) {
      const f = fines.find((x) => x.monthIndex === m.monthIndex && x.kind === 'missed_instalment' && Math.abs(x.amount - m.penalty) < 0.01);
      f.loanMonth = m.month;
      f.source = 'savings table and loan table';
      continue;
    }
    fines.push({ id: `${sheetName}#p${m.month}`, monthIndex: m.monthIndex, month: m.month, amount: m.penalty, kind: 'missed_instalment', kindBasis: 'loan table Penalty column', note: m.note, loanMonth: m.month, source: 'loan table' });
  }
  fines.sort((a, b) => a.monthIndex - b.monthIndex);

  const memberFines = fines.filter((f) => f.source === 'savings table' || f.source === 'savings table and loan table');
  const alloc = allocateFinePayments(memberFines, rawPayments);
  for (const s of alloc.state) {
    s.f.paidAmount = s.paid;
    s.f.paid = s.paid >= s.f.amount - 0.004;
    s.f.paidMonth = s.paidMonthIndex !== undefined ? monthKey(s.paidMonthIndex) : null;
  }
  // loan-table-only penalties: the sheet folds them into the loan balance
  const lastBalance = out.loan ? [...aMonths].filter((m) => !m.future && m.balance !== null).pop() : null;
  const loanCleared = lastBalance && lastBalance.balance === 0;
  for (const f of fines) {
    if (f.source === 'loan table') {
      f.paidAmount = loanCleared ? f.amount : 0;
      f.paid = !!loanCleared;
      f.paidMonth = loanCleared ? lastBalance.month : null;
      f.paidBasis = loanCleared ? 'loan balance is zero after the last payment' : 'sheet does not separate penalty payments: treated as unpaid';
    }
  }
  // Payments with no fine behind them are left for build(): it records one as a
  // same-month meeting fine ONLY if Monthly Deposits confirms it. Never guessed here.
  out.unmatchedFinePayments = alloc.unmatched.map((u) => ({ ...u, note: notesByMonth[u.monthIndex] || null }));
  for (const f of fines) {
    if (f.kind === null) issues.push({ kind: 'unclassified_fine', member: sheetName, message: `${f.month} fine K${f.amount} note "${f.note || ''}" could not be classified` });
    if (f.kindBasis && /loan table penalty/.test(f.kindBasis) && /meeting/i.test(f.note || '')) {
      issues.push({ kind: 'note_conflict', member: sheetName, message: `${f.month} K${f.amount}: classified missed_instalment (it equals the loan table penalty) but the row's note says "${f.note}". The note probably belongs to an earlier K50 fine.` });
    }
  }
  out.fines = fines.map(({ monthIndex, ...rest }) => rest);
  out.finePayments = rawPayments.map((p) => ({ month: monthKey(p.monthIndex), amount: p.amount }));
  out.savingsMonthRows = monthRows;
  return out;
}

// ── Roster, Loan Summary, Monthly Deposits ───────────────────────────────────

function readRoster(XLSX, wb, issues) {
  const dash = makeGrid(XLSX, wb.Sheets.Dashboard);
  const roster = [];
  for (let r = 3; r <= 30; r++) {
    const no = dash.v(r, 0);
    const name = clean(dash.v(r, 1));
    if (!isNum(no) || !name) continue;
    roster.push({ number: no, name });
  }
  const loanSummary = makeGrid(XLSX, wb.Sheets['Loan Summary']);
  const lsNames = [];
  for (let r = 1; r <= 20; r++) lsNames.push(clean(loanSummary.v(r, 1)));
  const mismatched = roster.filter((m, i) => nameKey(m.name) !== nameKey(lsNames[i] || ''));
  if (mismatched.length) issues.push({ kind: 'roster_mismatch', member: null, message: `Dashboard and Loan Summary rosters differ: ${mismatched.map((m) => m.name).join(', ')}` });
  return roster;
}

function buildResolver(roster) {
  const byFull = new Map(roster.map((m) => [nameKey(m.name), m.name]));
  const byFirst = new Map();
  for (const m of roster) {
    const first = nameKey(m.name).split(' ')[0];
    byFirst.set(first, [...(byFirst.get(first) || []), m.name]);
  }
  return function resolve(label) {
    const k = nameKey(label);
    if (!k) return null;
    if (SHEET_ALIASES[k]) return SHEET_ALIASES[k];
    if (NAME_VARIANTS[k]) return NAME_VARIANTS[k];
    if (byFull.has(k)) return byFull.get(k);
    const candidates = byFirst.get(k.split(' ')[0]) || [];
    if (candidates.length === 1 && k.split(' ').length === 1) return candidates[0];
    // 'Mpanga', 'Chilala' etc: unique surname/word match
    const hits = roster.filter((m) => nameKey(m.name).split(' ').includes(k));
    if (hits.length === 1) return hits[0].name;
    return null;
  };
}

function readLoanSummary(XLSX, wb) {
  const g = makeGrid(XLSX, wb.Sheets['Loan Summary']);
  const rows = [];
  for (let r = 1; r <= 20; r++) {
    const name = clean(g.v(r, 1));
    if (!name) continue;
    const byMonth = {};
    for (let c = 2; c <= 7; c++) {
      const v = g.v(r, c);
      if (isNum(v) && v > 0) byMonth[monthKey(c - 2)] = r2(v);
    }
    rows.push({ name, byMonth, totalLoan: isNum(g.v(r, 8)) ? r2(g.v(r, 8)) : null, forcedLoan: r2(num(g.v(r, 9))) });
  }
  // the labelled cells beside the table
  const cells = {};
  for (let r = 20; r <= 50; r++) {
    const label = norm(g.v(r, 1));
    if (/nov 26 bank balance/.test(label)) cells.bankBalance = g.v(r, 2);
    if (/less retained loan/.test(label)) cells.keptLoans = g.v(r, 2);
    if (/balance for forced loans/.test(label)) cells.pot = g.v(r, 2);
  }
  for (let r = 20; r <= 50; r++) if (/minimum loan amount/.test(norm(g.v(r, 9)))) cells.threshold = g.v(r, 10);
  cells.totalBorrowed = g.v(21, 8);
  cells.forcedTotal = g.v(22, 9);
  return { rows, cells };
}

function excelSerialToIso(n) {
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
}

/** Monthly Deposits month blocks: { month: { 'Full Name': {savings, admin, fine, loan} } } */
function readMonthlyDeposits(XLSX, wb, resolve, issues) {
  const g = makeGrid(XLSX, wb.Sheets['Monthly Deposits']);
  const blocks = {};
  let current = null;
  let cols = null;
  for (let r = 0; r <= g.lastRow && r < 400; r++) {
    const a = g.v(r, 0);
    if (isNum(a) && a > 40000) {
      const iso = excelSerialToIso(a);
      current = iso.slice(0, 7);
      blocks[current] = { startDate: iso, rows: {} };
      cols = null;
      continue;
    }
    if (!current) continue;
    if (norm(a) === 'member') {
      cols = {};
      for (let c = 1; c <= 8; c++) {
        const t = norm(g.v(r, c));
        if (/^saving/.test(t)) cols.savings = c;
        else if (/admin/.test(t)) cols.admin = c;
        else if (/^fine/.test(t)) cols.fine = c;
        else if (/loan payment/.test(t)) cols.loan = c;
      }
      continue;
    }
    if (!cols || !clean(a)) continue;
    if (/^total/.test(norm(a))) { current = null; continue; }
    const name = resolve(a);
    if (!name) { issues.push({ kind: 'unknown_name', member: null, message: `Monthly Deposits ${a}: name not on the roster` }); continue; }
    blocks[current].rows[name] = {
      savings: r2(num(g.v(r, cols.savings))),
      admin: r2(num(g.v(r, cols.admin))),
      fine: r2(num(g.v(r, cols.fine))),
      loan: r2(num(g.v(r, cols.loan))),
    };
  }
  return blocks;
}

// ── Times JSON ───────────────────────────────────────────────────────────────

function validateTimes(times) {
  const errors = [];
  const credits = times.credits || [];
  const ids = new Set();
  for (const c of credits) {
    if (!c.id || ids.has(c.id)) errors.push(`duplicate or missing credit id ${c.id}`);
    ids.add(c.id);
  }
  const used = {};
  for (const a of times.assignments || []) {
    if (!ids.has(a.credit)) { errors.push(`assignment for unknown credit ${a.credit}`); continue; }
    const credit = credits.find((c) => c.id === a.credit);
    const sum = r2((a.parts || []).reduce((s, p) => s + p.amount, 0));
    used[a.credit] = r2((used[a.credit] || 0) + sum);
    if (sum - credit.amount > 0.01) errors.push(`credit ${a.credit} (K${credit.amount}) assigned K${sum}, more than it holds`);
  }
  return { errors, credits, unassigned: credits.filter((c) => !(c.id in used) || Math.abs(used[c.id] - c.amount) > 0.01).map((c) => ({ ...c, assignedAmount: used[c.id] || 0 })) };
}

// ── Assemble the fixture ─────────────────────────────────────────────────────

function build({ XLSX, wb, times, workbookName, timesName }) {
  const issues = [];
  const roster = readRoster(XLSX, wb, issues);
  const resolve = buildResolver(roster);
  const loanSummary = readLoanSummary(XLSX, wb);
  const deposits = readMonthlyDeposits(XLSX, wb, resolve, issues);

  const members = [];
  const ignoredSheets = [];
  const seenNames = new Set();
  for (const sheetName of wb.SheetNames) {
    if (NON_MEMBER_SHEET_NAMES.includes(sheetName)) continue;
    if (NON_MEMBER_SHEETS[sheetName]) {
      ignoredSheets.push({ sheet: sheetName, reason: NON_MEMBER_SHEETS[sheetName] });
      const g = makeGrid(XLSX, wb.Sheets[sheetName]);
      let filled = 0;
      for (let r = 1; r <= 30; r++) for (let c = 1; c <= 10; c++) if (isNum(g.v(r, c)) && g.v(r, c) !== 0) filled++;
      if (filled > 0) {
        const cells = [];
        for (let r = 1; r <= 30; r++) for (let c = 1; c <= 10; c++) if (isNum(g.v(r, c)) && g.v(r, c) !== 0) cells.push(`${XLSX.utils.encode_cell({ r, c })}=${g.v(r, c)}${g.f(r, c) ? ' (formula)' : ''} [${clean(g.v(r, 0)) || 'row ' + (r + 1)}]`);
        issues.push({ kind: 'ignored_sheet_has_data', member: sheetName, message: `${sheetName} is not a member sheet but has non-zero cells: ${cells.join(', ')}. Not seeded.` });
      }
      continue;
    }
    const name = resolve(sheetName);
    if (!name) throw new Error(`Sheet '${sheetName}' matches no roster member. Add it to SHEET_ALIASES or NON_MEMBER_SHEETS.`);
    if (seenNames.has(name)) throw new Error(`Two sheets resolve to ${name}`);
    seenNames.add(name);
    const parsed = parseMemberSheet(XLSX, wb.Sheets[sheetName], sheetName, issues);
    const rosterEntry = roster.find((m) => m.name === name);
    members.push({ ref: `M${String(rosterEntry.number).padStart(2, '0')}`, number: rosterEntry.number, name, ...parsed, member: name });
  }
  for (const m of roster) if (!seenNames.has(m.name)) throw new Error(`Roster member ${m.name} has no sheet`);
  members.sort((a, b) => a.number - b.number);

  // Fine payments with no fine row behind them. Recorded as a same-month meeting
  // fine only when the amount is K10/K50/K300 AND Monthly Deposits shows the same
  // fine total for that member and month. Otherwise reported and NOT recorded.
  for (const m of members) {
    (m.unmatchedFinePayments || []).forEach((u, i) => {
      const mk = monthKey(u.monthIndex);
      const block = (deposits[mk] || { rows: {} }).rows[m.name];
      const paidThatMonth = r2(m.finePayments.filter((p) => p.month === mk).reduce((s, p) => s + p.amount, 0));
      if (MEETING_FINE_AMOUNTS.includes(u.amount) && block && Math.abs(block.fine - paidThatMonth) < 0.01) {
        m.fines.push({ id: `${m.sheet}#u${i + 1}`, month: mk, amount: u.amount, kind: 'meeting', kindBasis: 'fine payment with no fine row; K10/K50/K300 and Monthly Deposits shows the same fine total, so a meeting fine charged and paid that month', note: u.note, source: 'fine payment only', synthesized: true, paid: true, paidAmount: u.amount, paidMonth: mk });
        issues.push({ kind: 'payment_without_fine', member: m.name, message: `${mk} fine payment K${u.amount} has no fine row; recorded as a meeting fine charged and paid that month (Monthly Deposits agrees)` });
      } else {
        issues.push({ kind: 'unmatched_fine_payment', member: m.name, message: `${mk} fine payment K${u.amount} has no fine row to cover it${block ? ` and Monthly Deposits shows K${block.fine} against the sheet's K${paidThatMonth}` : ''}. NOT recorded as a fine; the cash is still counted in the November sheet figures.` });
      }
    });
    m.fines.sort((a, b) => a.month.localeCompare(b.month));
  }

  // loans, with kept amounts and Loan Summary cross-check
  const loans = [];
  for (const m of members) {
    if (!m.loan) continue;
    const kept = KEPT_LOANS[m.name] || 0;
    const ls = loanSummary.rows.find((x) => nameKey(x.name) === nameKey(m.name));
    const lsAmount = ls ? ls.byMonth[m.loan.monthTaken] : undefined;
    if (lsAmount === undefined || Math.abs(lsAmount - m.loan.amount) > 0.01) {
      issues.push({ kind: 'loan_summary_mismatch', member: m.name, message: `Loan Summary shows ${JSON.stringify(ls && ls.byMonth)}, member sheet shows ${m.loan.monthTaken} K${m.loan.amount}` });
    }
    const printed = m.loan.printedSchedule;
    const actualScheduledRows = m.loan.months.filter((x) => x.sheetScheduledPayment).map((x) => ({ month: x.month, payment: x.sheetScheduledPayment }));
    const diffs = [];
    for (const row of m.loan.months) {
      const p = printed.find((x) => x.month === row.month);
      if (row.sheetScheduledPayment && (!p || Math.abs(p.payment - row.sheetScheduledPayment) > 0.01)) {
        diffs.push({ month: row.month, printed: p ? p.payment : null, sheet: row.sheetScheduledPayment });
      }
    }
    if (diffs.length) issues.push({ kind: 'schedule_differs', member: m.name, message: `printed schedule vs the actual table's scheduled payment: ${diffs.map((d) => `${d.month} printed ${d.printed === null ? 'none' : 'K' + d.printed} / sheet K${d.sheetScheduledPayment === undefined ? d.sheet : d.sheet}`).join('; ')}` });
    if (m.loan.divisorTerm) {
      const t = r2(m.loan.amount / m.loan.divisorTerm.instalmentSize);
      if (Math.round(t) !== printed.length) issues.push({ kind: 'term_divisor_differs', member: m.name, message: `the sheet's own instalment-size cell implies ${Math.round(t)} instalments but the printed schedule has ${printed.length}` });
    }
    const tableTerm = actualScheduledRows.length;
    if (tableTerm && tableTerm !== printed.length) {
      issues.push({ kind: 'term_differs', member: m.name, message: `printed schedule has ${printed.length} instalment(s) but the actual table lists ${tableTerm} scheduled payment(s) (${actualScheduledRows.map((x) => x.month.slice(5)).join(', ')}). Using the printed schedule as the plan says; seed should check.` });
    }
    loans.push({
      member: m.name,
      memberRef: m.ref,
      monthTaken: m.loan.monthTaken,
      amount: m.loan.amount,
      termMonths: printed.length,
      termMonthsFromActualTable: tableTerm || null,
      printedSchedule: printed,
      keptAmount: kept,
      months: m.loan.months,
    });
  }

  // Sheet-vs-Monthly-Deposits for November (informational)
  const nov = deposits[monthKey(NOVEMBER)] || { rows: {} };
  const novemberSheet = {};
  for (const m of members) {
    const sv = m.savings.find((s) => s.monthIndex === NOVEMBER);
    const finesPaid = r2(m.finePayments.filter((p) => p.month === monthKey(NOVEMBER)).reduce((s, p) => s + p.amount, 0));
    const lm = m.loan ? m.loan.months.find((x) => x.month === monthKey(NOVEMBER)) : null;
    novemberSheet[m.name] = {
      savings: sv ? sv.amount : 0,
      fines: finesPaid,
      loan: lm && lm.payment ? lm.payment : 0,
      interest: lm && lm.interest ? lm.interest : 0,
    };
    const block = nov.rows[m.name];
    const kept = KEPT_LOANS[m.name] || 0;
    if (!block) continue;
    const s = novemberSheet[m.name];
    const diff = [];
    if (Math.abs(block.savings - s.savings) > 0.01) diff.push(`savings block K${block.savings} vs sheet K${s.savings}`);
    if (Math.abs(block.fine - s.fines) > 0.01) diff.push(`fines block K${block.fine} vs sheet K${s.fines}`);
    if (Math.abs(block.loan - s.loan) > 0.5 && !(kept && Math.abs(block.loan - (s.loan - Math.min(kept, s.loan - s.interest))) < 0.5)) diff.push(`loan block K${block.loan} vs sheet K${s.loan}`);
    if (diff.length) issues.push({ kind: 'november_block_differs', member: m.name, message: `Monthly Deposits November vs member sheet: ${diff.join('; ')}` });
  }

  return { issues, roster, members, loans, loanSummary, deposits, ignoredSheets, novemberSheet, resolve, times, workbookName, timesName };
}

// ── Control totals (asserted BEFORE corrections) ─────────────────────────────

function runControls(ctx) {
  const results = [];
  const check = (label, actual, expected, tol = 0.011) => {
    const ok = actual !== null && actual !== undefined && Math.abs(actual - expected) <= tol;
    results.push({ label, actual, expected, ok });
  };
  check('members on the roster', ctx.roster.length, CONTROL_TOTALS.members, 0);
  check('members with a sheet', ctx.members.length, CONTROL_TOTALS.members, 0);
  const borrowed = r2(ctx.loans.reduce((s, l) => s + l.amount, 0));
  check('total borrowed (member sheets)', borrowed, CONTROL_TOTALS.totalBorrowed);
  check('total borrowed (Loan Summary cell)', isNum(ctx.loanSummary.cells.totalBorrowed) ? r2(ctx.loanSummary.cells.totalBorrowed) : null, CONTROL_TOTALS.totalBorrowed);
  const lsRowsSum = r2(ctx.loanSummary.rows.reduce((s, x) => s + num(x.totalLoan), 0));
  check('total borrowed (Loan Summary rows)', lsRowsSum, CONTROL_TOTALS.totalBorrowed);
  const kept = r2(ctx.loans.reduce((s, l) => s + l.keptAmount, 0));
  check('kept loans (table in this script)', kept, CONTROL_TOTALS.keptLoans);
  const c = ctx.loanSummary.cells;
  check('Loan Summary bank balance', isNum(c.bankBalance) ? r2(c.bankBalance) : null, CONTROL_TOTALS.agreedBankBalance);
  check('Loan Summary kept-loans deduction', isNum(c.keptLoans) ? r2(c.keptLoans) : null, CONTROL_TOTALS.keptLoans);
  check('threshold pot (cell)', isNum(c.pot) ? r2(c.pot) : null, CONTROL_TOTALS.thresholdPot);
  check('threshold pot (bank - kept)', r2(CONTROL_TOTALS.agreedBankBalance - kept), CONTROL_TOTALS.thresholdPot);
  check('threshold amount (cell)', isNum(c.threshold) ? c.threshold : null, CONTROL_TOTALS.thresholdAmount);
  check('forced loans total (cell)', isNum(c.forcedTotal) ? r2(c.forcedTotal) : null, CONTROL_TOTALS.forcedLoansTotal);
  const future = r2(ctx.members.reduce((s, m) => s + m.futureSavings.reduce((a, f) => a + f.amount, 0), 0));
  check('future savings total', future, CONTROL_TOTALS.futureSavings);

  for (const m of ctx.members) {
    const sumSavings = r2(m.savings.reduce((s, x) => s + x.amount, 0));
    const sumInterest = r2(m.savings.reduce((s, x) => s + x.interestEarned, 0));
    const t = m.sheetTotals;
    check(`${m.name}: savings total vs SUM cell`, sumSavings, t.savings ? t.savings.value : null);
    check(`${m.name}: interest total vs SUM cell`, sumInterest, t.interest ? t.interest.value : null);
    // independent recompute of the sheet's savings interest: deposit x 10% x months left (counting its own)
    const recomputed = r2(m.savings.reduce((s, x) => s + x.amount * 0.1 * (CYCLE_MONTHS.length - 1 - x.monthIndex), 0));
    check(`${m.name}: interest recomputed from deposits`, recomputed, sumInterest);
    if (m.loan) {
      const sumPay = r2(m.loan.months.reduce((s, x) => s + num(x.payment), 0));
      if (m.sheetTotals.loanPayments === null) results.push({ label: `${m.name}: loan payments vs SUM cell`, actual: sumPay, expected: null, ok: true, skipped: true });
      else check(`${m.name}: loan payments vs SUM cell`, sumPay, m.sheetTotals.loanPayments);
      if (m.sheetTotals.loanInterest !== null) check(`${m.name}: loan interest vs SUM cell`, r2(m.loan.months.reduce((s, x) => s + num(x.interest), 0)), m.sheetTotals.loanInterest);
    }
    if (t.fine) check(`${m.name}: fines charged vs SUM cell`, r2(m.fines.filter((f) => f.source === 'savings table' || f.source === 'savings table and loan table').reduce((s, f) => s + f.amount, 0)), t.fine.value);
    if (t.finePaid) check(`${m.name}: fine payments vs SUM cell`, r2(m.finePayments.reduce((s, p) => s + p.amount, 0)), t.finePaid.value);
    if (t.futureSavings) check(`${m.name}: future savings vs SUM cell`, r2(m.futureSavings.reduce((s, f) => s + f.amount, 0)), t.futureSavings.value);
  }
  return results;
}

// ── November payments and times ──────────────────────────────────────────────

function buildNovemberPayments(ctx, log) {
  const times = ctx.times || { credits: [], assignments: [], laterReceipts: [] };
  const credits = new Map((times.credits || []).map((c) => [c.id, c]));
  const arrivalsFor = (member, purpose) => {
    const out = [];
    for (const a of times.assignments || []) {
      const c = credits.get(a.credit);
      for (const p of a.parts || []) {
        if ((p.member || a.member) === member && p.purpose === purpose) {
          out.push({ amount: p.amount, date: c.date, time: c.time || null, reference: c.reference || null, channel: c.channel || null, sender: c.sender || null, creditId: c.id, confidence: a.confidence || null, note: a.note || null, source: 'bank statement' });
        }
      }
    }
    for (const lr of times.laterReceipts || []) {
      for (const p of lr.parts || []) {
        if ((p.member || lr.member) === member && p.purpose === purpose) {
          out.push({ amount: p.amount, date: lr.date || null, time: lr.time || null, reference: null, channel: lr.channel || null, sender: null, creditId: lr.id, laterReceipt: true, confidence: lr.confidence || null, note: lr.note || null, source: lr.source || 'later receipt' });
        }
      }
    }
    return out.sort((x, y) => `${x.date || ''}${x.time || ''}`.localeCompare(`${y.date || ''}${y.time || ''}`));
  };

  const payments = [];
  for (const m of ctx.members) {
    const s = ctx.novemberSheet[m.name];
    const kept = KEPT_LOANS[m.name] || 0;
    if (s.savings) payments.push({ member: m.name, purpose: 'savings', sheetAmount: s.savings, cashAmount: s.savings, arrivals: arrivalsFor(m.name, 'savings') });
    if (s.fines) payments.push({ member: m.name, purpose: 'fine', sheetAmount: s.fines, cashAmount: s.fines, arrivals: arrivalsFor(m.name, 'fine') });
    if (s.loan) {
      const principalPart = r2(s.loan - s.interest);
      const fromKept = kept ? r2(Math.min(kept, principalPart)) : 0;
      payments.push({ member: m.name, purpose: 'loan', sheetAmount: s.loan, keptApplied: fromKept, cashAmount: r2(s.loan - fromKept), arrivals: arrivalsFor(m.name, 'loan') });
    }
  }
  // Fine payments made on someone else's behalf (Edna's K200 inside Katongo's later receipt)
  return { payments, arrivalsFor };
}

function attachChecks(payments, issues) {
  for (const p of payments) {
    const covered = r2(p.arrivals.reduce((s, a) => s + a.amount, 0));
    p.coveredByStatement = covered;
    p.uncovered = r2(p.cashAmount - covered);
    if (Math.abs(p.uncovered) > 0.5) {
      issues.push({ kind: p.uncovered > 0 ? 'no_arrival_time' : 'over_covered', member: p.member, message: `November ${p.purpose}: sheet K${p.cashAmount} cash, bank credits assigned K${covered} (${p.uncovered > 0 ? 'K' + p.uncovered + ' has no arrival time' : 'assigned more than the sheet shows'})` });
    }
  }
}

// ── Corrections, applied after the controls and logged on every run ──────────

const CORRECTIONS = [
  {
    id: 'idah-nov-payment',
    member: 'Idah Nambeya',
    reason: "Idah's November loan payment of K4,000 is missing from Uche's member sheet (it is on Monthly Deposits). Added (O2).",
    apply({ ctx, payments }) {
      const m = ctx.members.find((x) => x.name === this.member);
      const lm = m.loan.months.find((x) => x.month === monthKey(NOVEMBER));
      const before = lm.payment;
      if (before && before > 0) throw new Error('Idah correction: the sheet already has a November payment; correction no longer needed');
      lm.payment = 4000;
      const interest = lm.interest || 0;
      void interest;
      payments.push({ member: this.member, purpose: 'loan', sheetAmount: 4000, cashAmount: 4000, keptApplied: 0, arrivals: ctx.arrivalsFor(this.member, 'loan'), correction: this.id });
      return `November loan payment ${before === null ? 'blank' : before} -> 4000`;
    },
  },
  {
    id: 'idah-nov-penalty-dropped',
    member: 'Idah Nambeya',
    reason: "Idah's K4,000 November penalty on the sheet is dropped (O2): the review proposes K1,600 (15% of K14,666.67 - K4,000).",
    apply({ ctx }) {
      const m = ctx.members.find((x) => x.name === this.member);
      const idx = m.fines.findIndex((f) => f.month === monthKey(NOVEMBER) && f.kind === 'missed_instalment');
      if (idx < 0) throw new Error("Idah correction: no November loan penalty found to drop");
      const [f] = m.fines.splice(idx, 1);
      if (f.amount !== 4000) throw new Error(`Idah correction: expected a K4,000 penalty, found K${f.amount}`);
      const lm = m.loan.months.find((x) => x.month === monthKey(NOVEMBER));
      lm.penaltyDropped = lm.penalty;
      lm.penalty = null;
      return `dropped November missed_instalment K${f.amount}`;
    },
  },
  {
    id: 'edna-nov-instalment-late',
    member: 'Edna Mangani',
    reason: "Edna's November instalment of K2,750 was LATE and she was charged the K200 late fee (William, answer 1 after the F1 review). It stays on the bank's Saturday 14 Nov 05:24 arrival, after the Friday deadline.",
    apply({ payments }) {
      const p = payments.find((x) => x.member === this.member && x.purpose === 'loan');
      if (!p) throw new Error('Edna correction: no November loan payment found');
      const a = p.arrivals.find((x) => x.date === '2026-11-14' && x.time === '05:24');
      if (!a) throw new Error('Edna correction: the 14 Nov 05:24 arrival is not on her November instalment');
      a.late = true;
      p.correction = this.id;
      return 'loan arrival kept at 2026-11-14 05:24 (late, after the deadline); the K200 fine is correct';
    },
  },
  {
    id: 'term-overrides',
    member: 'Veronique Wanya / Patricia Mwale / Naomi Sakala / Aimee Wanya',
    reason: 'William: Veronique, Patricia Mwale and Naomi get 2 instalments, and Aimee gets 1. The printed schedule is rebuilt from the loan calculator for that term.',
    apply({ ctx }) {
      const calc = require('../utils/loanCalculator');
      const out = [];
      for (const [name, term] of [['Veronique Wanya', 2], ['Patricia Mwale', 2], ['Naomi Sakala', 2], ['Aimee Wanya', 1]]) {
        const loan = ctx.loans.find((l) => l.member === name);
        if (!loan) throw new Error(`term override: no loan for ${name}`);
        const before = loan.termMonths;
        const sched = calc(loan.amount, term, GROUP_SETTINGS.interestRate, 'reducing').schedule;
        const [y, m] = loan.monthTaken.split('-').map(Number);
        loan.termMonthsPrinted = before;
        loan.termMonths = term;
        loan.printedSchedule = sched.map((s) => {
          const d = new Date(Date.UTC(y, m - 1 + s.month, 1));
          return { month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, payment: s.total };
        });
        out.push(`${name} ${before}->${term}`);
      }
      return out.join(', ');
    },
  },
  {
    id: 'mpanga-nov-not-paid',
    member: 'Kasonde Mpanga',
    reason: "William: Mpanga made NO payment in November. The K2,400 that Monthly Deposits shows for her is not seeded; the compare report lists it as a known sheet difference.",
    apply({ ctx, payments }) {
      const m = ctx.members.find((x) => x.name === this.member);
      const lm = m.loan && m.loan.months.find((x) => x.month === monthKey(NOVEMBER));
      if (lm && lm.payment > 0) throw new Error('Mpanga correction: her sheet now shows a November payment; revisit');
      if (payments.some((p) => p.member === this.member && p.purpose === 'loan')) throw new Error('Mpanga correction: a November loan payment exists for her');
      return 'no November payment seeded (Monthly Deposits K2,400 is a known sheet difference)';
    },
  },
  {
    id: 'katongo-saturday-times',
    member: 'Katongo Katwishi',
    reason: "Katongo's Saturday payments are timed 05:34 (K2,835, on the statement) and 13:27 (K3,200, a later receipt).",
    apply({ payments }) {
      const loan = payments.find((x) => x.member === this.member && x.purpose === 'loan');
      if (!loan) throw new Error('Katongo correction: no November loan payment found');
      const at534 = loan.arrivals.find((a) => a.date === '2026-11-14' && a.time === '05:34' && a.amount === 2835);
      const at1327 = payments.flatMap((p) => p.arrivals).find((a) => a.laterReceipt && a.date === '2026-11-14' && a.time === '13:27' && a.creditId && a.amount >= 2900);
      if (!at534) throw new Error('Katongo correction: the K2,835 payment at 05:34 is not in the times file');
      if (!at1327) throw new Error('Katongo correction: the K3,200 later receipt at 13:27 is not in the times file');
      return 'confirmed 05:34 (K2,835) and 13:27 (K3,200) are present';
    },
  },
  {
    id: 'later-receipts',
    member: 'Patricia Mwale / Katongo Katwishi',
    reason: "Patricia Mwale's K1,950 and Katongo's K3,200 are later receipts: they came after the K150,456.80 bank balance and are posted last (O4).",
    apply({ ctx, payments, later }) {
      const out = [];
      for (const lr of ctx.times.laterReceipts || []) {
        for (const p of payments) for (const a of p.arrivals) if (a.creditId === lr.id) a.laterReceipt = true;
        later.push({ id: lr.id, member: lr.member, amount: r2((lr.parts || []).reduce((s, p) => s + p.amount, 0)), date: lr.date || null, time: lr.time || null, parts: lr.parts, source: lr.source || null, note: lr.note || null });
        out.push(`${lr.member} K${later[later.length - 1].amount}`);
      }
      const names = later.map((l) => l.member);
      for (const need of ['Patricia Mwale', 'Katongo Katwishi']) if (!names.includes(need)) throw new Error(`later receipt for ${need} is missing from the times file`);
      return `marked as later receipts: ${out.join(', ')}`;
    },
  },
];

// ── Summary report ───────────────────────────────────────────────────────────

const money = (n) => (n === null || n === undefined ? '-' : `K${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);

function printSummary(fixture, controls, corrections, issues, timesCheck) {
  const out = [];
  const line = (s = '') => out.push(s);
  line('\nKamesha workbook extraction');
  line(`  Source: ${fixture.source.workbook}   Times: ${fixture.source.times}\n`);
  line('MEMBERS');
  for (const m of fixture.members) {
    line(`\n${m.ref} ${m.name}  (tab '${m.sheet}')`);
    const sav = m.savings.filter((s) => !s.future && s.amount).map((s) => `${s.month.slice(5)}:${s.amount}`).join(' ');
    line(`  savings ${money(m.savingsTotal)}  [${sav}]  interest earned ${money(m.interestTotal)}${m.futureSavings.length ? `  future savings ${m.futureSavings.map((f) => money(f.amount)).join(',')}` : ''}`);
    const loan = fixture.loans.find((l) => l.member === m.name);
    if (loan) {
      line(`  loan ${money(loan.amount)} taken ${loan.monthTaken}, ${loan.termMonths} instalment(s) printed [${loan.printedSchedule.map((p) => `${p.month.slice(5)}:${p.payment}`).join(' ')}]${loan.termMonthsFromActualTable && loan.termMonthsFromActualTable !== loan.termMonths ? `  (actual table lists ${loan.termMonthsFromActualTable})` : ''}${loan.keptAmount ? `  KEPT ${money(loan.keptAmount)}` : ''}`);
      const past = loan.months.filter((x) => !x.future).map((x) => `${x.month.slice(5)} int ${x.interest ?? '-'} paid ${x.payment ?? '-'}${x.penalty ? ` pen ${x.penalty}` : ''}`).join(' | ');
      line(`        ${past}`);
    }
    const byKind = {};
    for (const f of m.fines) { const k = f.kind || 'UNCLASSIFIED'; (byKind[k] = byKind[k] || []).push(`${f.month.slice(5)} ${money(f.amount)}${f.paid ? ' paid' : ' unpaid'}`); }
    line(`  fines ${Object.keys(byKind).length ? Object.entries(byKind).map(([k, v]) => `${k}: ${v.join(', ')}`).join(' ; ') : 'none'}`);
    const pays = fixture.novemberPayments.filter((p) => p.member === m.name);
    for (const p of pays) {
      const arr = p.arrivals.length ? p.arrivals.map((a) => `${money(a.amount)} ${a.date || 'no date'}${a.time ? ' ' + a.time : ''}${a.laterReceipt ? ' LATER' : ''}${a.onTimeOverride ? ' ON-TIME(correction)' : ''}${a.confidence && a.confidence !== 'name+amount' ? ` (${a.confidence})` : ''}`).join('; ') : 'NO BANK CREDIT';
      line(`  Nov ${p.purpose} ${money(p.sheetAmount)}${p.keptApplied ? ` (cash ${money(p.cashAmount)}, kept ${money(p.keptApplied)})` : ''} <- ${arr}`);
    }
  }
  line('\nCORRECTIONS APPLIED');
  corrections.forEach((c) => line(`  - [${c.id}] ${c.member}: ${c.result}\n      ${c.reason}`));
  line('\nLATER RECEIPTS');
  fixture.laterReceipts.forEach((l) => line(`  - ${l.member} ${money(l.amount)} ${l.date || 'date unknown'} ${l.time || ''}`));
  line('\nIGNORED SHEETS');
  fixture.ignoredSheets.forEach((s) => line(`  - ${s.sheet}: ${s.reason}`));
  line('\nUNASSIGNED BANK CREDITS (no member attributed)');
  if (timesCheck.unassigned.length === 0) line('  none');
  timesCheck.unassigned.forEach((c) => line(`  - ${c.id} ${c.date} ${c.time || ''} ${money(c.amount)} ${c.sender || ''} ${c.reference || ''}${c.assignedAmount ? ` (assigned ${money(c.assignedAmount)})` : ''}`));
  line('\nISSUES: unclassified, ambiguous or unexplained');
  if (issues.length === 0) line('  none');
  const byKind = {};
  issues.forEach((i) => (byKind[i.kind] = byKind[i.kind] || []).push(i));
  for (const [k, list] of Object.entries(byKind)) {
    line(`  ${k} (${list.length})`);
    list.forEach((i) => line(`    - ${i.member ? i.member + ': ' : ''}${i.message}`));
  }
  line('\nCONTROL TOTALS');
  const failed = controls.filter((c) => !c.ok);
  const key = controls.filter((c) => !/: /.test(c.label));
  key.forEach((c) => line(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.label.padEnd(44)} ${String(c.actual).padStart(12)}  (expected ${c.expected})`));
  const memberChecks = controls.filter((c) => /: /.test(c.label));
  line(`  ${memberChecks.every((c) => c.ok) ? "PASS" : "FAIL"}  per-member SUM-cell checks: ${memberChecks.filter((c) => c.ok && !c.skipped).length} agree, ${memberChecks.filter((c) => c.skipped).length} n/a (sheet has no SUM cell for it), ${memberChecks.filter((c) => !c.ok).length} fail`);
  failed.filter((c) => /: /.test(c.label)).forEach((c) => line(`  FAIL  ${c.label}: ${c.actual} vs ${c.expected}`));
  line(`\n${failed.length ? `${failed.length} control total(s) FAILED. Nothing written.` : 'All control totals reproduce.'}`);
  console.log(out.join('\n'));
}

// ── Main ─────────────────────────────────────────────────────────────────────

function assertOutsideRepo(outPath) {
  const resolved = path.resolve(outPath);
  const rel = path.relative(REPO_ROOT, resolved);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  if (inside) {
    throw new Error(`Refusing to write ${resolved}: it is inside the repository. The fixture holds real member finances and must stay on Drive.`);
  }
  if (/[\\/]\.claude[\\/]worktrees[\\/]/.test(resolved)) throw new Error(`Refusing to write inside a worktree: ${resolved}`);
}

function extract({ XLSX, workbookPath, timesPath }) {
  const wb = XLSX.readFile(workbookPath);
  const times = JSON.parse(fs.readFileSync(timesPath, 'utf8'));
  const ctx = build({ XLSX, wb, times, workbookName: path.basename(workbookPath), timesName: path.basename(timesPath) });

  const timesCheck = validateTimes(times);
  const controls = runControls(ctx);
  const creditSum = r2((times.credits || []).reduce((s, c) => s + c.amount, 0));
  controls.push({ label: 'bank statement credits (times file, less interest)', actual: creditSum, expected: CONTROL_TOTALS.statementCreditsTotal, ok: Math.abs(creditSum - CONTROL_TOTALS.statementCreditsTotal) < 0.011 || (times.credits || []).length === 0 });
  if (timesCheck.errors.length) timesCheck.errors.forEach((e) => controls.push({ label: `times file: ${e}`, actual: 1, expected: 0, ok: false }));

  // November payments and corrections
  ctx.arrivalsFor = null;
  const { payments, arrivalsFor } = buildNovemberPayments(ctx);
  ctx.arrivalsFor = arrivalsFor;
  const later = [];
  const corrections = [];
  for (const c of CORRECTIONS) {
    const result = c.apply({ ctx, payments, later });
    corrections.push({ id: c.id, member: c.member, reason: c.reason, result });
  }
  attachChecks(payments, ctx.issues);

  // Idah's missing payment is a correction: refresh totals that depend on it AFTER controls
  const failed = controls.filter((c) => !c.ok);

  const fixture = {
    generatedAt: new Date().toISOString(),
    containsRealMemberData: true,
    source: { workbook: ctx.workbookName, times: ctx.timesName, note: "Uche's workbook (17 Nov), the agreed source" },
    group: {
      name: 'Kamesha Village Bankers',
      settings: GROUP_SETTINGS,
      cycle: {
        number: 2,
        startMonth: monthKey(0),
        endMonth: monthKey(5),
        months: 6,
        meetings: CYCLE_MONTHS.map((_, i) => ({ month: monthKey(i), date: nthWeekday(YEAR, 7 + i, 6, 2), future: i >= FIRST_FUTURE })),
      },
      bank: {
        agreedBalance: CONTROL_TOTALS.agreedBankBalance,
        keptLoansDeduction: CONTROL_TOTALS.keptLoans,
        thresholdPot: CONTROL_TOTALS.thresholdPot,
        thresholdAmount: CONTROL_TOTALS.thresholdAmount,
        forcedLoansTotal: CONTROL_TOTALS.forcedLoansTotal,
        note: 'O4: agreed figure; equals the 14 Nov statement closing balance. Katongo K3,200 and Patricia Mwale K1,950 are later receipts.',
      },
      adminFund: { total: CONTROL_TOTALS.adminFund, source: "William's November notes (txt). The workbook's Admin Fees columns are all empty, so there is no per-member breakdown.", perMember: null },
      veroniqueCredit: { amount: 400, source: "Veronique's sheet: 'k400 kept in Bank towards december Savings'; 'Veronique surplus K400' in William's notes" },
    },
    members: ctx.members.map((m) => ({
      ref: m.ref,
      name: m.name,
      sheet: m.sheet,
      savings: m.savings.filter((s) => !s.future).map(({ monthIndex, future, ...rest }) => rest),
      savingsTotal: r2(m.savings.reduce((s, x) => s + x.amount, 0)),
      interestTotal: r2(m.savings.reduce((s, x) => s + x.interestEarned, 0)),
      futureSavings: m.futureSavings,
      fines: m.fines,
      headerNotes: m.headerNotes,
      sheetTotals: m.sheetTotals,
    })),
    loans: ctx.loans,
    novemberPayments: payments,
    laterReceipts: later,
    corrections,
    ignoredSheets: ctx.ignoredSheets,
    unassignedCredits: timesCheck.unassigned,
    issues: ctx.issues,
    controlTotals: controls,
  };
  return { fixture, controls, corrections, issues: ctx.issues, timesCheck, failed };
}

function main() {
  const [, , workbookPath, timesPath, outPath] = process.argv;
  if (!workbookPath || !timesPath || !outPath) {
    console.error('Usage: node scripts/extractKameshaWorkbook.js <workbook.xlsx> <times.json> <out.json>');
    process.exit(1);
  }
  if (/\.pdf$/i.test(timesPath)) {
    console.error('Give the times JSON, not the statement PDF. The arrival times are read from the PDF statements by hand into that JSON (see docs/plan_kamesha_phase_f.md F1).');
    process.exit(1);
  }
  try { assertOutsideRepo(outPath); } catch (e) { console.error(`\n${e.message}\n`); process.exit(1); }
  const XLSX = loadXlsx();
  if (!XLSX) { console.error("Cannot load 'xlsx'. It is a frontend dependency: run with NODE_PATH=<repo>/mern-vb-frontend/node_modules or set XLSX_PATH."); process.exit(1); }

  let result;
  try { result = extract({ XLSX, workbookPath, timesPath }); } catch (e) { console.error(`\nExtraction error: ${e.message}\n`); process.exit(1); }
  printSummary(result.fixture, result.controls, result.corrections, result.issues, result.timesCheck);
  if (result.failed.length) process.exit(1);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result.fixture, null, 2));
  console.log(`\nWrote ${path.resolve(outPath)}\n`);
}

if (require.main === module) main();

module.exports = {
  classifyFine,
  allocateFinePayments,
  mapColumns,
  makeGrid,
  parseMemberSheet,
  buildResolver,
  validateTimes,
  nthWeekday,
  monthIndexOf,
  assertOutsideRepo,
  loadXlsx,
  extract,
  build,
  runControls,
  CONTROL_TOTALS,
  KEPT_LOANS,
  SAVINGS_RULES,
  ACTUAL_RULES,
};
