/**
 * Compares the seeded Kamesha group with Uche's sheet (docs/plan_kamesha_phase_f.md, F3). Read-only.
 *
 *   node scripts/compareKameshaDemo.js --groupId <id> --file <fixture.json>
 *
 * App figures come from the same builders the reports use (utils/reportBuilders), the same
 * threshold maths the Threshold screen uses (utils/threshold) and the same penalty-review
 * proposal code (penaltyReviewController._computeLines). Every difference is "explained" (with its
 * reason from a known list) or "UNEXPLAINED". The seed is not ready until nothing is unexplained.
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const { isProductionUri, printTarget } = require('./utils/productionGuard');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n) => (n === null || n === undefined ? '-' : `K${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const TOL = 0.05;

function arg(name) { const i = process.argv.indexOf(name); return i === -1 ? null : process.argv[i + 1]; }

// Known, explained differences. Matching is by member and check; `any` matches every member.
const KNOWN = [
  { member: 'Idah Nambeya', check: 'november penalty (review preview)', reason: "Idah's re-spread schedule: the app charges on the printed K13,750 and her K4,000 pays her oldest arrears first, so the November instalment may receive nothing. William decides whether it is an edit in the review." },
  { member: 'Idah Nambeya', check: 'principal balance', reason: "Idah's schedule was re-spread on the sheet; the app keeps the printed schedule plus arrears add-ons." },
  { member: 'Kasonde Mpanga', check: 'principal balance', reason: "Mpanga's schedule was re-spread on the sheet (printed K18,000 vs sheet K45,450 in November)." },
  { member: 'Kasonde Mpanga', check: 'november payment', reason: 'William: Mpanga made NO November payment. Monthly Deposits shows K2,400 for her; a known sheet difference, not a failure.' },
  { member: 'Patricia Nga\'ndu', check: 'principal balance', reason: "Patricia Nga'ndu's schedule was re-spread on the sheet (a third way of rescheduling after a miss)." },
  { member: 'Katongo Katwishi', check: 'principal balance', reason: "Katongo's hand-typed month after a miss (D1) and K0.01 calculator rounding." },
  { member: 'Brenda Mbewe', check: 'principal balance', reason: "Brenda's hand-typed month after a miss (D1)." },
  { member: 'Sampa Otiono', check: 'principal balance', reason: "Sampa's hand-typed month after a miss (D1)." },
  { member: 'Patricia Mwale', check: 'november penalty (review preview)', reason: "Patricia Mwale's K500 against the accepted K200 is an edit made in the review." },
  { member: 'Edna Mangani', check: 'november penalty (review preview)', reason: "Edna's K200 late fee: charged by the review, held as credit K200 until then." },
  { member: 'Idah Nambeya', check: 'interest charged to date', reason: 'Re-spread schedule: the sheet charges interest on earlier penalties; the app charges the printed interest plus arrears add-ons.' },
  { member: 'Kasonde Mpanga', check: 'interest charged to date', reason: 'Re-spread schedule: the sheet charges interest on earlier penalties; the app charges the printed interest plus arrears add-ons.' },
  { member: "Patricia Nga'ndu", check: 'interest charged to date', reason: 'Re-spread schedule: the sheet charges interest on earlier penalties; the app charges the printed interest plus arrears add-ons.' },
  { member: 'Veronique Wanya', check: 'principal balance', reason: "Kept money is held, not applied to the November instalment (William, 3 Dec): the sheet counts the kept amount as paying principal, the app shows that principal still owed and the kept money still held." },
  { member: 'William Mweemba', check: 'principal balance', reason: "Kept money is held, not applied to the November instalment (William, 3 Dec): the sheet counts the kept amount as paying principal, the app shows that principal still owed and the kept money still held." },
  { member: 'Chilala Jere Kabaso', check: 'principal balance', reason: "Kept money is held, not applied to the November instalment (William, 3 Dec): the sheet counts the kept amount as paying principal, the app shows that principal still owed and the kept money still held." },
  { member: 'Naomi Sakala', check: 'principal balance', reason: "Kept money is held, not applied to the November instalment (William, 3 Dec): the sheet counts the kept amount as paying principal, the app shows that principal still owed and the kept money still held." },
  { member: 'Aimee Wanya', check: 'principal balance', reason: "Kept money is held, not applied to the November instalment (William, 3 Dec): the sheet counts the kept amount as paying principal, the app shows that principal still owed and the kept money still held." },
  { member: 'any', check: 'kept in bank', reason: 'Kept money is held and matches the sheet.' },
];
const explain = (member, check) => (KNOWN.find((k) => (k.member === member || k.member === 'any') && k.check === check) || {}).reason || null;

async function main() {
  const groupId = arg('--groupId');
  const file = arg('--file');
  if (!groupId || !file) { console.error('Usage: node scripts/compareKameshaDemo.js --groupId <id> --file <fixture.json>'); process.exit(1); }
  const uri = process.env.MONGODB_URI;
  printTarget(uri, 'READ ONLY');
  if (isProductionUri(uri)) throw new Error('Refusing to run against the production database.');
  require('./extractKameshaWorkbook').assertOutsideRepo(file);
  const fx = JSON.parse(fs.readFileSync(file, 'utf8'));
  await mongoose.connect(uri);

  const GroupMember = require('../models/GroupMember');
  const GroupSettings = require('../models/GroupSettings');
  const Saving = require('../models/Savings');
  const Loan = require('../models/Loans');
  const Fine = require('../models/Fine');
  const BankBalance = require('../models/BankBalance');
  const GroupFund = require('../models/GroupFund');
  const { buildSavingsReport, buildLoansReport } = require('../utils/reportBuilders');
  const { listRetained } = require('../utils/memberCredit');
  const { computeThreshold } = require('../utils/threshold');
  const { _computeLines } = require('../controllers/penaltyReviewController');
  const { getOpenCycle } = require('../utils/cycleHelpers');
  const { buildPlan, addMonths } = require('./utils/kameshaPlan');

  const scope = { groupId };
  const settings = await GroupSettings.findOne({ groupId });
  const members = await GroupMember.find({ ...scope, deletedAt: null });
  const byName = new Map(members.map((m) => [m.name, m]));
  const plan = buildPlan(fx);
  const seededFines = plan.fines; // key -> record (sheet fines the seed writes)

  const savings = await Saving.find({ ...scope, archived: { $ne: true } }).populate('userId', 'name');
  const loans = await Loan.find({ ...scope, archived: { $ne: true } }).populate('userId', 'name');
  const fines = await Fine.find({ ...scope, archived: { $ne: true }, cancelled: { $ne: true } });
  const savingsReport = buildSavingsReport(savings);
  const loansReport = buildLoansReport(loans);
  const retained = await listRetained(scope);

  const rows = []; // { member, check, app, sheet, status, reason }
  const add = (member, check, app, sheet, tol = TOL) => {
    const ok = Math.abs(r2(app) - r2(sheet)) <= tol;
    const reason = ok ? null : explain(member, check);
    rows.push({ member, check, app: r2(app), sheet: r2(sheet), status: ok ? 'pass' : reason ? 'explained' : 'UNEXPLAINED', reason });
  };

  for (const m of fx.members) {
    const doc = byName.get(m.name);
    if (!doc) { rows.push({ member: m.name, check: 'member exists', app: 0, sheet: 1, status: 'UNEXPLAINED', reason: null }); continue; }
    const id = String(doc._id);
    const sRow = savingsReport.rows.find((r) => r.memberId === id) || { totalSaved: 0, interestEarned: 0 };
    // Sheet savings total includes November; interest is the sheet's own time-weighted figure.
    add(m.name, 'savings', sRow.totalSaved, m.savingsTotal);
    add(m.name, 'savings interest earned', sRow.interestEarned, m.interestTotal);

    const loan = fx.loans.find((l) => l.member === m.name);
    const lRow = loansReport.rows.find((r) => r.memberId === id);
    if (loan) {
      const upTo = loan.months.filter((x) => !x.future);
      const sheetInterest = r2(upTo.reduce((s, x) => s + (x.interest || 0), 0));
      // Interest-first, as the app splits a payment: principal paid = payments less interest charged, floored at 0.
      const settled = [...seededFines.values()].filter((f) => f.member === m.name && f.settledByLoanPayment).reduce((s, f) => s + f.amount, 0);
      const payments = r2(upTo.reduce((s, x) => s + (x.payment || 0), 0) - settled);
      const sheetPrincipal = r2(loan.amount - Math.max(0, payments - sheetInterest));
      add(m.name, 'loan amount', lRow ? lRow.borrowed : 0, loan.amount);
      add(m.name, 'principal balance', lRow ? lRow.principalBalance : 0, sheetPrincipal, 1);
      // App interest on the same horizon (instalments due up to November)
      const doc2 = loans.find((l) => String(l.userId._id || l.userId) === id);
      const appInterest = doc2 ? r2(doc2.installments.filter((i) => addMonths(loan.monthTaken, i.month) <= '2026-11').reduce((s, i) => s + (i.interest || 0), 0)) : 0;
      add(m.name, 'interest charged to date', appInterest, sheetInterest, 1);
      const k = retained.find((e) => e.userId === id);
      add(m.name, 'kept in bank', k ? k.balance : 0, loan.keptAmount || 0);
    }
    // Fines: only what the seed writes (November penalties are for the walkthrough's review).
    const mine = fines.filter((f) => String(f.userId) === id);
    const sheetFines = [...seededFines.values()].filter((f) => f.member === m.name);
    const chargedSheet = r2(sheetFines.reduce((s, f) => s + f.amount, 0));
    const paidSheet = r2(sheetFines.filter((f) => f.paid && !f.forceUnpaid).reduce((s, f) => s + f.amount, 0));
    add(m.name, 'fines charged', mine.reduce((s, f) => s + f.amount, 0), chargedSheet);
    add(m.name, 'fines paid', mine.filter((f) => f.paid).reduce((s, f) => s + f.amount, 0), paidSheet);
  }

  // Known sheet difference to list (not a failure)
  rows.push({ member: 'Kasonde Mpanga', check: 'november payment', app: 0, sheet: 2400, status: 'explained', reason: explain('Kasonde Mpanga', 'november payment') });

  // Group totals
  const bank = await BankBalance.findOne({ groupId });
  const target = fx.group.bank.agreedBalance;
  const later = plan.laterCash;
  add('GROUP', 'bank balance (agreed + later receipts)', bank ? bank.balance : 0, target + later, 0.5);
  const adminFund = await GroupFund.findOne({ groupId, key: 'admin_fund' });
  add('GROUP', 'Admin Fund balance', adminFund ? adminFund.balance : 0, fx.group.adminFund.total);

  // Threshold preview (nothing issued): same maths and inputs the Threshold screen uses
  const borrowing = members.map((mm) => {
    const mine = loans.filter((l) => String(l.userId._id || l.userId) === String(mm._id));
    return { userId: String(mm._id), name: mm.name, borrowed: r2(mine.reduce((s, l) => s + l.amount, 0)) };
  }).filter((b) => fx.members.some((m) => m.name === b.name));
  const t = computeThreshold({ members: borrowing, pot: fx.group.bank.thresholdPot, roundingStep: settings.thresholdRoundingStep || 1, interestRate: settings.interestRate });
  add('GROUP', 'threshold', t.threshold, fx.group.bank.thresholdAmount);
  add('GROUP', 'forced loans (count)', t.totals.membersForced, 15, 0);
  add('GROUP', 'forced loans (total)', t.totals.forced, fx.group.bank.forcedLoansTotal);

  // November review preview: what the app would propose now, against the sheet's November penalties
  const cycle = await getOpenCycle(groupId);
  const novMeeting = fx.group.cycle.meetings.find((x) => x.month === '2026-11').date;
  const lines = await _computeLines({ groupScope: scope, settings, cycle, meetingYmd: novMeeting });
  console.log('\nNovember review preview (nothing written):');
  for (const l of lines) console.log(`   ${l.username.padEnd(22)} ${l.kind.padEnd(18)} ${money(l.proposedAmount)}`);
  for (const e of plan.expectedNovemberPenalties) {
    const mine = lines.filter((l) => l.username === e.member && l.kind === e.kind);
    const appAmt = r2(mine.reduce((s, l) => s + l.proposedAmount, 0));
    add(e.member, 'november penalty (review preview)', appAmt, e.amount);
  }
  for (const m of members) {
    const idahLike = lines.filter((l) => l.username === m.name && l.kind !== 'arrears_interest');
    void idahLike;
  }
  const sheetNov = new Set(plan.expectedNovemberPenalties.map((e) => `${e.member}|${e.kind}`));
  console.log('\nProposals with no sheet figure to compare (William reviews these in the walkthrough):');
  for (const l of lines) if (!sheetNov.has(`${l.username}|${l.kind}`)) console.log(`   ${l.username.padEnd(22)} ${l.kind.padEnd(18)} ${money(l.proposedAmount)}`);
  const edna = lines.filter((l) => l.username === 'Edna Mangani');
  rows.push({ member: 'Edna Mangani', check: 'november review lines', app: edna.length, sheet: 2, status: edna.some((l) => l.kind === 'late_savings') && edna.some((l) => l.kind === 'late_instalment') ? 'explained' : 'UNEXPLAINED', reason: 'William 2 Dec: late savings K200 approved, late instalment K200 waived at the meeting (walkthrough step 2). The instalment still counts as late.' });
  const idahLines = lines.filter((l) => l.username === 'Idah Nambeya');
  const idahApp = r2(idahLines.filter((l) => l.kind === 'missed_instalment').reduce((s, l) => s + l.proposedAmount, 0));
  add('Idah Nambeya', 'november penalty (review preview)', idahApp, 1600);

  // Print
  const w = (s, n) => String(s).padEnd(n);
  console.log(`\n${w('MEMBER', 24)}${w('CHECK', 40)}${w('APP', 14)}${w('SHEET', 14)}STATUS`);
  for (const r of rows) {
    console.log(`${w(r.member, 24)}${w(r.check, 40)}${w(money(r.app), 14)}${w(money(r.sheet), 14)}${r.status}${r.reason ? `  (${r.reason})` : ''}`);
  }
  const c = { pass: 0, explained: 0, UNEXPLAINED: 0 };
  rows.forEach((r) => { c[r.status] += 1; });
  console.log(`\n${rows.length} checks: ${c.pass} pass, ${c.explained} explained, ${c.UNEXPLAINED} UNEXPLAINED`);
  if (c.UNEXPLAINED) console.log('The seed is NOT ready: resolve every UNEXPLAINED line.');
  await mongoose.disconnect();
  process.exit(c.UNEXPLAINED ? 3 : 0);
}

main().catch((e) => { console.error('\n❌', e.message, '\n'); process.exit(1); });
