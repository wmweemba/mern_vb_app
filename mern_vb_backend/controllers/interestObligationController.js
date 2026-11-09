// Interest Obligation report (docs/plan_configurable_group_rules.md Phase 3).
// The target is stored (GroupSettings.interestObligationAmount); everything else is
// derived from Loan/Contribution records so it can never drift out of sync with them —
// same "derive, don't store" rule the plan applies to the loan-limit cap.
const GroupMember = require('../models/GroupMember');
const Loan = require('../models/Loans');
const Contribution = require('../models/Contribution');
const { getSettings } = require('./groupSettingsController');

function round2(n) {
  return +Number(n).toFixed(2);
}

// Interest actually paid on a loan, regardless of accrual family. Revolving loans
// record each interest payment as its own ledger entry; scheduled loans don't, so a
// paid (or interest-covered partial) installment's interest portion is credited
// instead — mirrors the interest-first allocation convention already used elsewhere
// in the app (utils/strategies/loanAccrual/scheduledCommon.js).
function interestPaidOnLoan(loan) {
  if (loan.accrualMode === 'revolving') {
    return (loan.entries || [])
      .filter(e => e.type === 'interest_payment')
      .reduce((sum, e) => sum + e.amount, 0);
  }
  return (loan.installments || []).reduce((sum, inst) => {
    if (inst.paid) return sum + inst.interest;
    if (inst.paidAmount > 0) return sum + Math.min(inst.paidAmount, inst.interest);
    return sum;
  }, 0);
}

// Itemised companion to interestPaidOnLoan(): one line per interest payment, for the
// downloadable Loan Interest Repaid report. Kept separate (not a refactor of
// interestPaidOnLoan) — a unit test asserts the two always reconcile.
// Revolving: a reversed payment and its negative reversal entry are both left out;
// they net to zero in interestPaidOnLoan, so the per-loan sums still match.
function interestPaymentLines(loan) {
  if (loan.accrualMode === 'revolving') {
    return (loan.entries || [])
      .filter(e => e.type === 'interest_payment' && e.amount > 0 && !e.reversalOf && !e.reversedAt)
      .map(e => ({ date: e.date, amount: e.amount, source: 'Revolving payment' }));
  }
  const lines = [];
  for (const inst of loan.installments || []) {
    let amount = 0;
    if (inst.paid) amount = inst.interest;
    else if (inst.paidAmount > 0) amount = Math.min(inst.paidAmount, inst.interest);
    if (amount > 0) lines.push({ date: inst.paymentDate, amount, source: `Installment ${inst.month}` });
  }
  return lines;
}

// Builds one row per member. `onlyMemberId` scopes to a single member (self-serve).
async function buildReport(req, onlyMemberId) {
  const settings = await getSettings(req.groupId);
  const target = round2(Number(settings.interestObligationAmount) || 0);

  const memberFilter = { ...req.groupScope, active: true, deletedAt: null };
  if (onlyMemberId) memberFilter._id = onlyMemberId;
  const members = await GroupMember.find(memberFilter).select('name');

  const loans = await Loan.find({ ...req.groupScope, archived: { $ne: true } });
  const contributions = await Contribution.find({
    ...req.groupScope, archived: { $ne: true }, cancelled: { $ne: true }, countsTowardInterestObligation: true,
  });

  const loansByMember = new Map();
  for (const loan of loans) {
    const key = String(loan.userId);
    loansByMember.set(key, (loansByMember.get(key) || 0) + interestPaidOnLoan(loan));
  }

  const contributionsByMember = new Map();
  for (const c of contributions) {
    const key = String(c.userId);
    contributionsByMember.set(key, (contributionsByMember.get(key) || 0) + c.amount);
  }

  return members.map(member => {
    const key = String(member._id);
    const creditedFromLoans = round2(loansByMember.get(key) || 0);
    const creditedFromContributions = round2(contributionsByMember.get(key) || 0);
    const credited = round2(creditedFromLoans + creditedFromContributions);
    return {
      memberId: member._id,
      name: member.name,
      target,
      creditedFromLoans,
      creditedFromContributions,
      credited,
      shortfall: round2(Math.max(0, target - credited)),
    };
  });
}

exports.getInterestObligationReport = async (req, res) => {
  try {
    const settings = await getSettings(req.groupId);
    const rows = await buildReport(req);
    res.json({ target: round2(Number(settings.interestObligationAmount) || 0), rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to build interest obligation report', details: err.message });
  }
};

// Exported for direct unit testing (pure function, no DB/HTTP needed).
exports.interestPaidOnLoan = interestPaidOnLoan;
exports.interestPaymentLines = interestPaymentLines;

// Itemised loan interest payments (active members, non-archived loans — same scope as
// buildReport) for the Loan Interest Repaid download.
exports.getLoanInterestLines = async (req, res) => {
  try {
    const members = await GroupMember.find({ ...req.groupScope, active: true, deletedAt: null }).select('name');
    const nameById = new Map(members.map(m => [String(m._id), m.name]));
    const loans = await Loan.find({ ...req.groupScope, archived: { $ne: true } });

    const rows = [];
    for (const loan of loans) {
      const name = nameById.get(String(loan.userId));
      if (name === undefined) continue;
      for (const line of interestPaymentLines(loan)) {
        rows.push({
          memberId: loan.userId,
          name,
          loanId: loan._id,
          date: line.date,
          amount: round2(line.amount),
          source: line.source,
        });
      }
    }
    res.json({ rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to build loan interest lines', details: err.message });
  }
};

exports.getMyInterestObligation = async (req, res) => {
  try {
    const [row] = await buildReport(req, req.memberId);
    if (!row) return res.status(404).json({ error: 'Member not found' });
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load interest obligation', details: err.message });
  }
};
