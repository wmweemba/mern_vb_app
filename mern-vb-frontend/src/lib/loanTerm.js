// Loan term by amount (docs/plan_kamesha_phase_e.md section 2). The server decides the
// term when no duration is sent; this only prefills the Add Loan form so the officer can
// see it. Same rule as the server: the first band with amount <= maxAmount, or the open band.
export function termForAmount(amount, bands = []) {
  const n = Number(amount);
  if (!bands?.length || !Number.isFinite(n) || n <= 0) return null;
  for (const b of bands) {
    if (b.maxAmount === null || b.maxAmount === undefined || n <= b.maxAmount) return b.months;
  }
  return null;
}

// The duration the form should show after the amount changes. A value the officer typed
// (`touched`) is never overwritten; otherwise it follows the table, and clears when the
// amount is empty or no band applies.
export function durationAfterAmount({ amount, bands, current, touched }) {
  if (touched) return current;
  const months = termForAmount(amount, bands);
  return months === null ? (bands?.length ? '' : current) : String(months);
}
