const mongoose = require('mongoose');
const MemberCredit = require('../models/MemberCredit');
const GroupMember = require('../models/GroupMember');
const Fine = require('../models/Fine');
const { updateBankBalance } = require('./bankBalanceController');
const { logTransaction } = require('./transactionController');
const { parseReceivedAt } = require('../utils/receivedAt');
const { lockMember } = require('../utils/memberGuard');
const {
  EPS, RETAINED, round2, getBalance, getRetainedBalance, listRetainedWithLoans,
  assertNoUnpaidFines, findOverdueInstalments, addCreditRow,
} = require('../utils/memberCredit');
const Loan = require('../models/Loans');
const { sendServerError } = require('../utils/sendServerError');

const OFFICERS = ['admin', 'treasurer', 'loan_officer'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const sendError = (res, err, fallback) => {
  if (!err.status) return sendServerError(res, err, fallback);
  return res.status(err.status).json({ error: err.message, details: err.message });
};

async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

function positiveAmount(value) {
  const n = Number(value);
  if (value === '' || value === null || !Number.isFinite(n) || n <= 0) throw fail(400, 'Amount must be a number above 0');
  if (Math.abs(n - round2(n)) > 1e-9) throw fail(400, 'Amount can have at most 2 decimals');
  return round2(n);
}

// By name (what the forms send) or id. `includeInactive` lets a member who has left be
// paid out: their credit would otherwise block the cycle from closing.
async function findMember(req, { username, userId }, includeInactive = false) {
  const filter = { ...req.groupScope };
  if (!includeInactive) Object.assign(filter, { active: true, deletedAt: null });
  let member = null;
  if (username) member = await GroupMember.findOne({ ...filter, name: username });
  else if (userId && mongoose.isValidObjectId(userId)) member = await GroupMember.findOne({ ...filter, _id: userId });
  if (!member) throw fail(400, 'Member not found');
  return member;
}

const rowsFor = (req, userId) => MemberCredit.find({ ...req.groupScope, userId, archived: { $ne: true } }).sort({ createdAt: -1, _id: -1 });

// Loan money kept in the bank is reported per loan, never inside the credit balance.
const publicRetained = ({ loanId, loanAmount, balance }) => ({ loanId, loanAmount, balance });

async function memberView(req, userId) {
  const rows = await rowsFor(req, userId);
  const general = rows.filter(r => r.purpose !== RETAINED);
  return {
    userId,
    balance: round2(general.reduce((s, r) => s + r.amount, 0)),
    retained: (await listRetainedWithLoans(req.groupScope, { userId })).map(publicRetained),
    history: rows,
  };
}

// GET /api/member-credit/me
exports.getOwnCredit = async (req, res) => {
  try {
    res.json(await memberView(req, req.memberId));
  } catch (err) { sendError(res, err, 'Failed to fetch credit'); }
};

// GET /api/member-credit  - every member with credit history this cycle, with the
// balance (which may be zero, so the history stays reachable) (officers)
exports.getBalances = async (req, res) => {
  try {
    if (!OFFICERS.includes(req.user.role)) throw fail(403, 'Forbidden: insufficient permissions');
    const rows = await MemberCredit.find({ ...req.groupScope, archived: { $ne: true } }).populate('userId', 'name');
    const byMember = new Map();
    for (const r of rows) {
      const id = String(r.userId?._id || r.userId);
      const cur = byMember.get(id) || { userId: id, name: r.userId?.name || '', balance: 0 };
      if (r.purpose !== RETAINED) cur.balance = round2(cur.balance + r.amount);
      byMember.set(id, cur);
    }
    const kept = await listRetainedWithLoans(req.groupScope);
    for (const cur of byMember.values()) {
      cur.retained = kept.filter(e => e.userId === cur.userId).map(publicRetained);
    }
    res.json([...byMember.values()].sort((a, b) => a.name.localeCompare(b.name)));
  } catch (err) { sendError(res, err, 'Failed to fetch credit balances'); }
};

// GET /api/member-credit/available?username=  - what a payment form needs
exports.getAvailable = async (req, res) => {
  try {
    const member = await findMember(req, { username: req.query.username, userId: req.query.userId });
    const [balance, unpaidFines, overdue] = await Promise.all([
      getBalance(req.groupScope, member._id),
      Fine.countDocuments({ ...req.groupScope, userId: member._id, paid: false, cancelled: { $ne: true }, archived: { $ne: true } }),
      findOverdueInstalments(req.groupScope, member._id),
    ]);
    res.json({ userId: member._id, balance, unpaidFines, overdueInstalments: overdue.length });
  } catch (err) { sendError(res, err, 'Failed to fetch available credit'); }
};

// GET /api/member-credit/:userId  - officers: any member; members: only their own
exports.getMemberCredit = async (req, res) => {
  try {
    const { userId } = req.params;
    if (!OFFICERS.includes(req.user.role) && String(userId) !== String(req.memberId)) {
      throw fail(403, 'You can only see your own credit');
    }
    if (!mongoose.isValidObjectId(userId)) throw fail(404, 'Member not found');
    const member = await GroupMember.findOne({ _id: userId, ...req.groupScope });
    if (!member) throw fail(404, 'Member not found');
    res.json({ ...(await memberView(req, member._id)), name: member.name });
  } catch (err) { sendError(res, err, 'Failed to fetch credit'); }
};

// POST /api/member-credit/deposit  - money left with the group ahead of time
exports.deposit = async (req, res) => {
  try {
    const { note, purpose = 'future_savings', forMonth } = req.body;
    const amount = positiveAmount(req.body.amount);
    if (!['general', 'future_savings'].includes(purpose)) throw fail(400, 'Invalid purpose');
    let month;
    if (forMonth !== undefined && forMonth !== null && forMonth !== '') {
      month = Number(forMonth);
      if (!Number.isInteger(month) || month < 1) throw fail(400, 'Month must be a whole number, 1 or more');
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) throw fail(400, 'Note must be text of at most 500 characters');
    const receivedAt = parseReceivedAt(req.body.receivedAt);
    const member = await findMember(req, req.body);

    const row = await inTransaction(async (session) => {
      await lockMember(member._id, session);
      const tx = await logTransaction({
        userId: member._id, type: 'member_credit', amount, groupId: req.groupId, receivedAt,
        note: note || (purpose === 'future_savings' ? 'Future savings left with the group' : 'Credit deposit'),
      }, session);
      const created = await addCreditRow({
        groupId: req.groupId, userId: member._id, amount, kind: 'deposit', purpose,
        forMonth: month, transactionId: tx._id, receivedAt, note, recordedBy: req.memberId,
      }, session);
      await updateBankBalance(amount, req.groupId, session);
      return created;
    });
    res.status(201).json({ message: 'Credit recorded', credit: row, balance: await getBalance(req.groupScope, member._id) });
  } catch (err) { sendError(res, err, 'Failed to record credit'); }
};

// POST /api/member-credit/refund  - pay credit back out to the member, or (with
// purpose 'retained_loan' and loanId) pay out money kept in the bank for a loan
exports.refund = async (req, res) => {
  try {
    const amount = positiveAmount(req.body.amount);
    const { note, purpose, loanId } = req.body;
    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) throw fail(400, 'Note must be text of at most 500 characters');
    const isRetained = purpose === RETAINED;
    if (loanId && !isRetained) throw fail(400, "A loanId is only used with purpose 'retained_loan'");
    if (isRetained && !mongoose.isValidObjectId(loanId)) throw fail(400, 'Choose the loan whose kept money is being paid out');
    const member = await findMember(req, req.body, true);

    const { row, balance } = await inTransaction(async (session) => {
      await lockMember(member._id, session);
      let pool = {};
      let available;
      if (isRetained) {
        // Allowed while fines are unpaid: it is the member's own loan cash.
        const loan = await Loan.findOne({ _id: loanId, userId: member._id, ...req.groupScope, archived: { $ne: true } }).session(session);
        if (!loan) throw fail(404, 'Loan not found');
        available = await getRetainedBalance(req.groupScope, loan._id, session);
        if (amount > available + EPS) throw fail(400, `Only K${available} is kept in the bank for this loan`);
        pool = { purpose: RETAINED, sourceType: 'loan', sourceId: loan._id };
      } else {
        await assertNoUnpaidFines(req.groupScope, member._id, session);
        available = await getBalance(req.groupScope, member._id, session);
        if (amount > available + EPS) throw fail(400, `Only K${available} credit is available`);
      }
      const tx = await logTransaction({
        userId: member._id, type: 'member_credit', amount: -amount, groupId: req.groupId, referenceId: pool.sourceId,
        note: note || (isRetained ? 'Money kept in the bank paid out' : 'Credit paid out'),
      }, session);
      const created = await addCreditRow({
        groupId: req.groupId, userId: member._id, amount: -amount, kind: 'refund', ...pool,
        transactionId: tx._id, note, recordedBy: req.memberId,
      }, session);
      await updateBankBalance(-amount, req.groupId, session);
      return { row: created, balance: round2(available - amount) };
    });
    res.json({ message: isRetained ? 'Kept money paid out' : 'Credit paid out', credit: row, balance });
  } catch (err) { sendError(res, err, 'Failed to pay out credit'); }
};

// POST /api/member-credit/:id/reverse  - undo a deposit or overpayment recorded wrongly
exports.reverseCredit = async (req, res) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body.cancelReason === 'string' ? req.body.cancelReason.trim() : '';
    if (!reason) throw fail(400, 'A cancel reason is required to reverse a credit entry');
    if (!mongoose.isValidObjectId(id)) throw fail(404, 'Credit entry not found');

    const reversal = await inTransaction(async (session) => {
      const row = await MemberCredit.findOne({ _id: id, ...req.groupScope }).session(session);
      if (!row) throw fail(404, 'Credit entry not found');
      if (!['deposit', 'overpayment'].includes(row.kind)) throw fail(400, 'Only a deposit or overpayment entry can be reversed');
      if (row.archived) throw fail(400, 'Cannot reverse a credit entry from a closed cycle');
      if (row.purpose === RETAINED && row.kind === 'deposit') throw fail(409, 'Pay out the kept money, or delete the loan');
      await lockMember(row.userId, session);
      if (await MemberCredit.exists({ ...req.groupScope, reversalOf: row._id }).session(session)) {
        throw fail(400, 'This entry is already reversed');
      }
      const balance = await getBalance(req.groupScope, row.userId, session);
      if (row.amount > balance + EPS) {
        throw fail(400, `Cannot reverse: only K${balance} credit is left, and reversing K${row.amount} would take it below zero`);
      }
      const tx = await logTransaction({
        userId: row.userId, type: 'member_credit', amount: -row.amount, groupId: req.groupId,
        note: `Credit entry reversed: ${reason}`,
      }, session);
      const created = await addCreditRow({
        groupId: req.groupId, userId: row.userId, amount: -row.amount, kind: 'reversal', purpose: row.purpose,
        sourceType: row.sourceType, sourceId: row.sourceId, transactionId: tx._id,
        reversalOf: row._id, note: reason, recordedBy: req.memberId,
      }, session);
      await updateBankBalance(-row.amount, req.groupId, session);
      return created;
    });
    res.json({ message: 'Credit entry reversed', credit: reversal });
  } catch (err) { sendError(res, err, 'Failed to reverse credit entry'); }
};
