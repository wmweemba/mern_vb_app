// Arrears interest, policies.arrearsInterest = 'previous_balance'
// (docs/plan_kamesha_phase_e.md section 3). Pure functions: no database access.
//
// At the meeting for calendar month M, the next instalment's interest is
//   interest(next) = round2(rate% x base)
//   base = sum principal (all instalments)
//        + sum interest (instalments due at or before meeting M, add-ons included)
//        - sum paidAmount (all instalments)
//        + unpaid fines on this loan that exist before this review is applied
// and the add-on is max(0, interest(next) - that instalment's scheduled interest).
// Penalties charged by this meeting's own review are not in the base: they do not exist yet.
// The add-on is stored apart in installments[k].penalties.lateInterest, so the scheduled
// interest is `interest - lateInterest`. No interest runs after the last instalment (O-E1).

const { EPS, round2, monthIndex } = require('./penaltyReview');

const sum = (list, pick) => list.reduce((s, i) => s + (Number(pick(i)) || 0), 0);

// `unpaidFines`: total of unpaid, uncancelled Fines with this loan's id.
// Returns null (no line), or { installmentMonth, basis, proposedAmount }.
function arrearsInterestLine(loan, meetingMonth, unpaidFines = 0) {
  const insts = loan.installments || [];
  const loanMonth = monthIndex(loan.createdAt);
  const next = insts.find((i) => loanMonth + i.month === meetingMonth + 1);
  if (!next) return null;

  const principalTotal = sum(insts, (i) => i.principal);
  const interestToDate = sum(insts.filter((i) => loanMonth + i.month <= meetingMonth), (i) => i.interest);
  const paidTotal = sum(insts, (i) => i.paidAmount);
  const base = round2(principalTotal + interestToDate - paidTotal + unpaidFines);
  const formulaInterest = round2((base * Number(loan.interestRate)) / 100);
  const scheduledInterest = round2((next.interest || 0) - (next.penalties?.lateInterest || 0));
  const addOn = round2(formulaInterest - scheduledInterest);
  if (!(addOn > EPS)) return null;
  return {
    installmentMonth: next.month,
    proposedAmount: addOn,
    basis: {
      principalTotal: round2(principalTotal), interestToDate: round2(interestToDate), paidTotal: round2(paidTotal),
      olderUnpaidPenalties: round2(unpaidFines), base, formulaInterest, scheduledInterest,
    },
  };
}

// Adds `amount` of interest to one instalment (plan 3.3). Mutates the instalment subdocument;
// the caller saves. Returns true when it changed anything.
function applyArrearsAddOn(inst, amount) {
  const x = round2(amount);
  if (!(x > 0)) return false;
  inst.penalties = inst.penalties || {};
  inst.penalties.lateInterest = round2((inst.penalties.lateInterest || 0) + x);
  inst.interest = round2((inst.interest || 0) + x);
  inst.total = round2((inst.total || 0) + x);
  if (inst.paid) inst.paid = false;
  return true;
}

module.exports = { arrearsInterestLine, applyArrearsAddOn };
