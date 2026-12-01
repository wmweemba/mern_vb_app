// Pure helpers for the Threshold page. All money figures come from the server; nothing
// here recalculates the threshold.
import { formatK, round2 } from './memberCredit';

export const forcedMembers = (calc) => (calc?.members || []).filter(m => m.forcedAmount > 0);

export const noteLinesTotal = (lines = []) => round2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0));

// Kept amounts to send: only for members who have a forced loan, and only above 0.
export function retainedPayload(retained, calc) {
  return Object.fromEntries(forcedMembers(calc)
    .map(m => [String(m.userId), Number(retained[String(m.userId)]) || 0])
    .filter(([, v]) => v > 0));
}

// Members whose kept amount is below 0 or above their forced loan.
export function invalidRetained(retained, calc) {
  return forcedMembers(calc).filter((m) => {
    const v = Number(retained[String(m.userId)] || 0);
    return !(v >= 0 && v <= m.forcedAmount + 0.005);
  });
}

// The server's cash figures when the forced loans are more than the free cash (kept
// amounts included), otherwise null. The server calculates the shortfall.
export const overLendOf = (calc) => (calc?.shortfall > 0.005 ? calc : null);

export const overLendText = (c) => `These forced loans total ${formatK(c.totals.forced)} but only ${formatK(c.cashAvailable)} is free (bank ${formatK(c.bankBalance)} less ${formatK(c.keptInBank)} kept in the bank for members' loans). Over-lend ${formatK(c.shortfall)}.`;

export const overLendConfirmLabel = (c) => `I confirm an over-lend of ${formatK(c.shortfall)} that comes out of money kept for members' loans`;

// "Over-lend of K1,100 confirmed by Theresa on 01/12/2026", for the issued view and
// exports; null when none was needed.
export function confirmedOverLendText(threshold) {
  const c = threshold?.overLendConfirmed;
  if (!c) return null;
  const who = threshold.members?.find(m => String(m.userId) === String(c.by))?.name;
  return `Over-lend of ${formatK(c.amount)} confirmed${who ? ` by ${who}` : ''} on ${new Date(c.at).toLocaleDateString('en-GB', { timeZone: 'Africa/Lusaka' })}`;
}

export function summaryCards(calc) {
  return [
    { label: 'Exact threshold', value: formatK(calc.exactThreshold) },
    { label: 'Threshold used', value: formatK(calc.threshold) },
    { label: 'Members forced', value: String(forcedMembers(calc).length) },
    { label: 'Total forced', value: formatK(calc.totals.forced) },
    { label: 'Total interest', value: formatK(calc.totals.interest) },
    { label: 'Over-lend', value: formatK(calc.totals.overLend) },
  ];
}

// "Create 15 one-month loans totalling K125,800 (K8,000 kept in bank, K117,800 paid out)?"
export function issueConfirmText(saved) {
  const count = forcedMembers(saved).length;
  const total = saved.totals.forced;
  const kept = saved.totals.retained || 0;
  return `Create ${count} one-month loan${count === 1 ? '' : 's'} totalling ${formatK(total)} (${formatK(kept)} kept in bank, ${formatK(round2(total - kept))} paid out)?`;
}

const monthLabel = (key) => new Date(`${key}-15T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Every month from the cycle start (or the first loan) to the latest loan, no gaps.
export function cycleMonths(members, cycleStartDate) {
  const keys = members.flatMap(m => (m.monthly || []).map(x => x.month));
  if (!keys.length) return [];
  const start = cycleStartDate ? new Date(new Date(cycleStartDate).getTime() + 2 * 3600 * 1000).toISOString().slice(0, 7) : null;
  const sorted = [...keys, ...(start ? [start] : [])].sort();
  const months = [];
  let [y, m] = sorted[0].split('-').map(Number);
  const last = sorted[sorted.length - 1];
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    months.push(key);
    if (key >= last) return months;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
}

// Laid out like the group's "Loan Summary" sheet. Returns { columns, rows, footer };
// money cells are numbers so Excel can add them up.
export function buildThresholdExport({ calc, noteLines = [], cycleStartDate }) {
  const months = cycleMonths(calc.members, cycleStartDate);
  const columns = [
    { key: 'no', label: 'No.' },
    { key: 'member', label: 'Member' },
    ...months.map(key => ({ key, label: monthLabel(key), money: true })),
    { key: 'total', label: 'Total Loan', money: true },
    { key: 'forced', label: 'Forced loan', money: true },
    { key: 'interest', label: 'Interest Forced Loan', money: true },
  ];
  const rows = calc.members.map((m, i) => {
    const byMonth = Object.fromEntries((m.monthly || []).map(x => [x.month, x.amount]));
    return {
      no: i + 1,
      member: m.excluded ? `${m.name} (excluded)` : m.name,
      ...Object.fromEntries(months.map(key => [key, byMonth[key] || ''])),
      total: m.borrowed,
      forced: m.forcedAmount || '',
      interest: m.interest || '',
    };
  });
  const sum = (key) => round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
  rows.push({
    no: '', member: 'Total',
    ...Object.fromEntries([...months, 'total', 'forced', 'interest'].map(key => [key, sum(key)])),
  });
  const footer = [
    ...noteLines.map(l => ({ label: l.label, amount: Number(l.amount) || 0 })),
    { label: 'Balance for forced loans', amount: calc.pot },
    { label: 'Minimum loan amount', amount: calc.threshold },
  ];
  const confirmedText = confirmedOverLendText(calc);
  if (confirmedText) {
    footer.push({ label: `${confirmedText}, from money kept for members' loans`, amount: calc.overLendConfirmed.amount });
  }
  return { columns, rows, footer };
}
