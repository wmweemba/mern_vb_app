// What stands in the way of removing a member. Money owed by the member (open loans,
// unpaid fines) or held for them (credit, money kept for a loan) blocks removal.
// Savings only warn: the group decides when to pay them out.
const GroupMember = require('../models/GroupMember');
const Loan = require('../models/Loans');
const Fine = require('../models/Fine');
const Saving = require('../models/Savings');
const { getBalance, listRetained, round2, EPS } = require('./memberCredit');

const sum = (rows, pick) => round2(rows.reduce((s, r) => s + (Number(pick(r)) || 0), 0));

async function checkRemoval({ groupScope, member, actingMemberId, session = null }) {
  const userId = member._id;
  const open = { ...groupScope, userId, archived: { $ne: true } };
  const blockers = [];
  const warnings = [];

  if (String(userId) === String(actingMemberId)) blockers.push('You cannot remove yourself.');
  if (member.role === 'admin') {
    const others = await GroupMember.countDocuments({
      ...groupScope, _id: { $ne: userId }, role: 'admin', active: true, deletedAt: null, clerkUserId: { $ne: null },
    }).session(session);
    if (!others) blockers.push('This is the only admin of the group.');
  }

  const loans = await Loan.find({ ...open, fullyPaid: false }).select('_id').session(session);
  if (loans.length) blockers.push(`Has ${loans.length} unpaid loan(s).`);

  const fines = await Fine.find({ ...open, paid: false, cancelled: { $ne: true } }).select('amount').session(session);
  if (fines.length) blockers.push(`Has ${fines.length} unpaid fine(s) totalling K${sum(fines, f => f.amount)}.`);

  const credit = await getBalance(groupScope, userId, session);
  if (Math.abs(credit) > EPS) blockers.push(`Has K${credit} credit with the group.`);
  const kept = sum(await listRetained(groupScope, { userId }, session), e => e.balance);
  if (kept > EPS) blockers.push(`Has K${kept} kept in the bank for a loan.`);

  const savings = sum(
    await Saving.find({ ...open, cancelled: { $ne: true } }).select('amount').session(session),
    s => s.amount,
  );
  if (savings > EPS) {
    warnings.push(`Has K${savings} in savings this cycle. Removing them does not pay it out; the records stay.`);
  }

  return { blockers, warnings };
}

module.exports = { checkRemoval };
