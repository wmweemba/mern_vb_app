// Filtering, totals and download for the Fines & Penalties page. No React, no axios.
import { exportTableReport, formatReportDate } from './export';

const money = (v) => `K${Number(v || 0).toLocaleString()}`;
const round2 = (v) => Math.round(v * 100) / 100;

export const STATUS_LABEL = { unpaid: 'Unpaid', paid: 'Paid', voided: 'Voided' };

// A voided fine counts as voided even if it had been paid.
export function fineStatus(fine) {
  if (fine.cancelled) return 'voided';
  return fine.paid ? 'paid' : 'unpaid';
}

const memberIdOf = (fine) => String(fine.userId?._id || fine.userId || '');

// Empty member / status / date means "all". date is the dd/mm/yyyy issue date.
export function filterFines(fines, { member = '', status = '', date = '' } = {}) {
  return fines.filter(f =>
    (!member || memberIdOf(f) === member)
    && (!status || fineStatus(f) === status)
    && (!date || formatReportDate(f.issuedAt) === date));
}

// issued = paid + unpaid + voided.
export function fineTotals(fines) {
  const totals = { issued: 0, paid: 0, unpaid: 0, voided: 0 };
  for (const f of fines) {
    const amount = Number(f.amount || 0);
    totals.issued += amount;
    totals[fineStatus(f)] += amount;
  }
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  return totals;
}

export function fineStats(totals) {
  return [
    { label: 'Total issued', value: money(totals.issued) },
    { label: 'Paid', value: money(totals.paid) },
    { label: 'Unpaid', value: money(totals.unpaid) },
    { label: 'Voided', value: money(totals.voided) },
  ];
}

export function memberOptions(fines) {
  const names = new Map(fines.map(f => [memberIdOf(f), f.userId?.name || 'Unknown']));
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// Distinct issue dates, newest first.
export function dateOptions(fines) {
  const sorted = [...fines].sort((a, b) => new Date(b.issuedAt) - new Date(a.issuedAt));
  return [...new Set(sorted.map(f => formatReportDate(f.issuedAt)).filter(Boolean))];
}

export function downloadFines({ fines, isOfficer, groupName, format, filterLabel }) {
  const issued = { key: 'issued', label: 'Issued' };
  const amount = { key: 'amount', label: 'Amount', money: true };
  const rest = [
    { key: 'reason', label: 'Reason' },
    { key: 'status', label: 'Status' },
    { key: 'voidReason', label: 'Void reason' },
  ];
  const columns = isOfficer
    ? [{ key: 'member', label: 'Member' }, amount, rest[0], issued, ...rest.slice(1)]
    : [issued, amount, ...rest];
  const rows = fines.map(f => ({
    member: f.userId?.name || 'Unknown',
    amount: Number(f.amount),
    reason: f.note || '',
    issued: formatReportDate(f.issuedAt),
    status: STATUS_LABEL[fineStatus(f)],
    voidReason: (f.cancelled && f.cancelReason) || '',
  }));
  // No total row: it would add voided fines to live ones. The four totals are listed separately.
  const stats = fineStats(fineTotals(fines));
  const totals = fineTotals(fines);
  exportTableReport({
    title: 'Fines & Penalties Report',
    groupName,
    subtitle: [filterLabel, ...stats.map(s => `${s.label} ${s.value}`)].filter(Boolean).join(' | '),
    sheets: [
      { name: 'Fines', columns, rows },
      {
        name: 'Summary',
        columns: [{ key: 'label', label: 'Total' }, { key: 'amount', label: 'Amount', money: true }],
        rows: ['issued', 'paid', 'unpaid', 'voided'].map((k, i) => ({ label: stats[i].label, amount: totals[k] })),
      },
    ],
    format,
    report: 'fines',
    orientation: 'landscape',
  });
}
