// Builders for the downloadable itemised reports (docs/plan_report_downloads.md).
// Pure data shaping lives here; rendering/saving is in export.js.
import { exportGroupedReport, groupLinesByMember, formatReportDate } from './export';

const money = (v) => `K${Number(v || 0).toLocaleString()}`;
const idOf = (u) => String(u?._id || u || 'unknown');

const contributionColumns = [
  { key: 'date', label: 'Date' },
  { key: 'member', label: 'Member' },
  { key: 'type', label: 'Type' },
  { key: 'amount', label: 'Amount', money: true },
  { key: 'recordedBy', label: 'Recorded by' },
  { key: 'note', label: 'Note' },
];

function contributionLines(list) {
  return list
    .filter(c => !c.cancelled)
    .map(c => ({
      memberId: idOf(c.userId),
      name: c.userId?.name,
      date: c.date,
      dateText: formatReportDate(c.date),
      member: c.userId?.name || 'Unknown',
      type: c.typeName || c.contributionTypeId?.name || '',
      amount: Number(c.amount),
      recordedBy: c.recordedBy?.name || '',
      note: c.note || '',
    }));
}

// Swap the raw date for its display text in a group's rows.
const display = (groups) => groups.map(g => ({ ...g, rows: g.rows.map(r => ({ ...r, date: r.dateText })) }));

// Report 1 — contributions that credit the interest obligation.
export function downloadInterestTopUp({ contributions, groupName, format }) {
  const lines = contributionLines(contributions.filter(c => c.countsTowardInterestObligation === true));
  exportGroupedReport({
    title: 'Interest Top-Up Report', groupName, format, report: 'interest-topup',
    columns: contributionColumns, groups: display(groupLinesByMember(lines)),
  });
}

// Report 2 — itemised loan interest payments from GET /reports/interest-obligation/loan-interest.
export function downloadLoanInterest({ rows, groupName, format }) {
  const lines = rows.map(r => ({ ...r, dateText: formatReportDate(r.date), member: r.name }));
  exportGroupedReport({
    title: 'Loan Interest Repaid Report', groupName, format, report: 'loan-interest',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'member', label: 'Member' },
      { key: 'source', label: 'Source' },
      { key: 'amount', label: 'Amount', money: true },
    ],
    groups: display(groupLinesByMember(lines)),
  });
}

// Report 3 — any contribution type. `liability` is the matching entry from
// GET /reports/contribution-liability (or null): when present, every active member is
// listed (including those who paid nothing) with Paid / Target / Outstanding.
export function downloadContributionType({ contributions, typeId, typeName, liability, groupName, format }) {
  const matching = contributions.filter(c => c.contributionTypeId?._id === typeId || c.typeName === typeName);
  const lines = contributionLines(matching);
  const columns = contributionColumns.filter(c => c.key !== 'type');
  let groups = groupLinesByMember(lines);
  let grandExtra;

  if (liability) {
    const byId = new Map(groups.map(g => [String(g.rows[0].memberId), g]));
    groups = liability.rows.map(r => {
      const g = byId.get(String(r.memberId)) || { rows: [] };
      return {
        label: r.name, rows: g.rows,
        subtotal: r.paid,
        extra: `Paid ${money(r.paid)} / Target ${money(r.target)} / Outstanding ${money(r.outstanding)}`,
      };
    }).sort((a, b) => a.label.localeCompare(b.label));
    const sum = (k) => liability.rows.reduce((t, r) => t + Number(r[k] || 0), 0);
    grandExtra = `Paid ${money(sum('paid'))} / Target ${money(sum('target'))} / Outstanding ${money(sum('outstanding'))}`;
  }

  exportGroupedReport({
    title: `${typeName} Report`, groupName, format, report: typeName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    columns, groups: display(groups), grandExtra,
  });
}
