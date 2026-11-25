// Shared rules for the member credit ledger (docs/plan_member_credit.md section 3).
//
// Bank effect is carried by two Transaction types, both with their SIGNED amount:
//   member_credit  - cash moved in or out of the credit ledger (overpayment, deposit,
//                    refund, and their reversals)
//   credit_applied - credit used to part-fund a saving, loan payment or fine
//                    (negative), or returned by a reversal (positive). It offsets the
//                    full-value saving/loan_payment/fine row so the bank nets to cash.
// So the credit balance of a group always equals the sum of those two types.
const MemberCredit = require('../models/MemberCredit');
const Fine = require('../models/Fine');
const Loan = require('../models/Loans');
const { lockMember } = require('./memberGuard');

// Who may record, apply, refund and reverse credit.
const CREDIT_ROLES = ['admin', 'treasurer', 'loan_officer'];
const EPS = 0.005;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) });

function assertCreditRole(req) {
  if (!CREDIT_ROLES.includes(req.user?.role)) {
    throw fail(403, 'Only an admin, treasurer or loan officer may use member credit');
  }
}

// "How much of this comes from credit". Absent, '' or 0 means none.
function parseCreditAmount(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw fail(400, 'Credit amount must be a number, 0 or more');
  if (Math.abs(n - round2(n)) > 1e-9) throw fail(400, 'Credit amount can have at most 2 decimals');
  return round2(n);
}

async function getBalance(groupScope, userId, session = null) {
  const rows = await MemberCredit.find({ ...groupScope, userId, archived: { $ne: true } }).select('amount').session(session);
  return round2(rows.reduce((s, r) => s + r.amount, 0));
}

async function assertNoUnpaidFines(groupScope, userId, session) {
  const fines = await Fine.find({
    ...groupScope, userId, paid: false, cancelled: { $ne: true }, archived: { $ne: true },
  }).session(session);
  if (fines.length) {
    const total = round2(fines.reduce((s, f) => s + f.amount, 0));
    throw fail(400, `Clear ${fines.length} unpaid fine(s) totalling K${total} before using credit this way`);
  }
}

// Scheduled instalments past their due date (createdAt + month months), not fully paid.
async function findOverdueInstalments(groupScope, userId, session = null, now = new Date()) {
  const loans = await Loan.find({
    ...groupScope, userId, accrualMode: { $ne: 'revolving' }, fullyPaid: false, archived: { $ne: true },
  }).session(session);
  const overdue = [];
  for (const loan of loans) {
    for (const inst of loan.installments) {
      const due = new Date(loan.createdAt);
      due.setMonth(due.getMonth() + inst.month);
      if (!inst.paid && due < now) {
        overdue.push({ loanId: loan._id, month: inst.month, remaining: round2(inst.total - (inst.paidAmount || 0)) });
      }
    }
  }
  return overdue;
}

async function assertNothingOverdue(groupScope, userId, session) {
  const overdue = await findOverdueInstalments(groupScope, userId, session);
  if (overdue.length) {
    const total = round2(overdue.reduce((s, o) => s + o.remaining, 0));
    throw fail(400, `Pay ${overdue.length} overdue loan instalment(s) totalling K${total} before saving from credit`);
  }
}

// Takes `amount` of the member's credit inside the caller's transaction. The member
// guard is written first so two simultaneous spends conflict and the balance, re-read
// here, can never go below zero.
async function spendCredit({ groupScope, groupId, userId, amount, kind, session, ...rowFields }) {
  await lockMember(userId, session);
  const balance = await getBalance(groupScope, userId, session);
  if (amount > balance + EPS) throw fail(400, `Only K${balance} credit is available`);
  const [row] = await MemberCredit.create([{ groupId, userId, amount: -round2(amount), kind, ...rowFields }], { session });
  return row;
}

async function addCreditRow(fields, session) {
  const [row] = await MemberCredit.create([fields], { session });
  return row;
}

// Applied rows for a record that have not been reversed yet.
async function findUnreversedApplied(groupScope, match, session = null) {
  const rows = await MemberCredit.find({
    ...groupScope, ...match, kind: { $in: ['applied_saving', 'applied_loan', 'applied_fine'] },
  }).session(session);
  if (!rows.length) return [];
  const reversed = await MemberCredit.find({ ...groupScope, reversalOf: { $in: rows.map(r => r._id) } }).select('reversalOf').session(session);
  const done = new Set(reversed.map(r => String(r.reversalOf)));
  return rows.filter(r => !done.has(String(r._id)));
}

// Returns the credit behind a reversed record: writes one reversal row per applied row
// and returns the total restored. The caller moves the bank by the cash part only and
// logs a credit_applied Transaction of +restored.
async function restoreApplied({ groupScope, groupId, match, recordedBy, note, session }) {
  const rows = await findUnreversedApplied(groupScope, match, session);
  if (!rows.length) return 0;
  await lockMember(rows[0].userId, session);
  let restored = 0;
  for (const row of rows) {
    await addCreditRow({
      groupId,
      userId: row.userId,
      amount: round2(-row.amount),
      kind: 'reversal',
      purpose: row.purpose,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      installmentMonth: row.installmentMonth,
      transactionId: row.transactionId,
      reversalOf: row._id,
      recordedBy,
      note,
    }, session);
    restored += -row.amount;
  }
  return round2(restored);
}

// Overpayment rows still standing for a loan (reversing a payment does not undo them).
async function standingOverpayment(groupScope, loanId, session = null) {
  const rows = await MemberCredit.find({ ...groupScope, sourceType: 'loan', sourceId: loanId, kind: 'overpayment', archived: { $ne: true } }).session(session);
  if (!rows.length) return 0;
  const reversed = await MemberCredit.find({ ...groupScope, reversalOf: { $in: rows.map(r => r._id) } }).select('reversalOf').session(session);
  const done = new Set(reversed.map(r => String(r.reversalOf)));
  return round2(rows.filter(r => !done.has(String(r._id))).reduce((s, r) => s + r.amount, 0));
}

module.exports = {
  CREDIT_ROLES, EPS, round2, assertCreditRole, parseCreditAmount, getBalance,
  assertNoUnpaidFines, findOverdueInstalments, assertNothingOverdue,
  spendCredit, addCreditRow, findUnreversedApplied, restoreApplied, standingOverpayment,
};
