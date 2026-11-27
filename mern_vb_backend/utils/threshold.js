// Forced-borrowing threshold (docs/plan_kamesha_threshold.md section 2). Pure: no database.
//
// Find T so that the sum of max(0, T - borrowed) over all members equals the pot P,
// then round T UP to the group's rounding step. Rounding up means the group lends
// slightly more than the pot ("over-lend"), which is accepted.
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const TOLERANCE = 1e-9;

function solveExactThreshold(sortedBorrowed, pot) {
  const prefix = [0];
  for (const b of sortedBorrowed) prefix.push(prefix[prefix.length - 1] + b);
  const n = sortedBorrowed.length;
  for (let k = n; k >= 1; k--) {
    const T = (pot + prefix[k]) / k;
    if (T >= sortedBorrowed[k - 1] - TOLERANCE && (k === n || T <= sortedBorrowed[k] + TOLERANCE)) return T;
  }
  // Unreachable for a pot above 0: k = 1 or a larger k always satisfies both bounds.
  throw fail('No threshold could be calculated');
}

// `members`: [{ userId, name, borrowed }] with excluded members already removed.
// `interestRate` is the group's rate in percent.
function computeThreshold({ members, pot, roundingStep, interestRate }) {
  const P = Number(pot);
  const step = Number(roundingStep);
  const rate = Number(interestRate);
  if (!Number.isFinite(P) || P <= 0) throw fail('The amount available to lend must be above 0');
  if (!Number.isFinite(step) || step <= 0) throw fail('The rounding step must be above 0');
  if (!Number.isFinite(rate) || rate < 0) throw fail('The interest rate must be 0 or more');
  if (!Array.isArray(members) || !members.length) throw fail('There are no members to calculate a threshold for');

  const sorted = members.map(m => Number(m.borrowed) || 0).sort((a, b) => a - b);
  const exact = solveExactThreshold(sorted, P);
  // The tolerance stops a T that is already a whole step from going up one more.
  const threshold = round2(Math.ceil(exact / step - TOLERANCE) * step);

  const rows = members.map(m => {
    const forcedAmount = Math.max(0, round2(threshold - (Number(m.borrowed) || 0)));
    return { ...m, forcedAmount, interest: round2(forcedAmount * (rate / 100)) };
  });
  const sum = (key) => round2(rows.reduce((s, r) => s + r[key], 0));
  const forced = sum('forcedAmount');
  return {
    exactThreshold: round2(exact),
    threshold,
    members: rows,
    totals: {
      forced,
      interest: sum('interest'),
      overLend: round2(forced - P),
      membersForced: rows.filter(r => r.forcedAmount > 0).length,
    },
  };
}

module.exports = { computeThreshold };
