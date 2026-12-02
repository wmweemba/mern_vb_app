// Loan term by amount (docs/plan_kamesha_phase_e.md section 2, constitution 8.6).
// Bands are stored ascending as { maxAmount, months }; maxAmount null is the open top band.
// No bands, or an amount no band reaches, gives the group's defaultLoanDuration.

function termForAmount(amount, settings) {
  const n = Number(amount);
  const bands = settings.loanTermByAmount || [];
  if (Number.isFinite(n)) {
    for (const band of bands) {
      if (band.maxAmount === null || band.maxAmount === undefined || n <= band.maxAmount) return band.months;
    }
  }
  return settings.defaultLoanDuration;
}

module.exports = { termForAmount };
