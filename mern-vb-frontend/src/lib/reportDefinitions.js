// Single source of truth for the Loans, Savings and Transactions reports.
// View page, Excel and PDF all read the same GET /reports/enhanced payload and the
// column lists below, so they cannot disagree. Pure: no React, no axios.
import { exportTableReport } from './export';

const money = (v) => `K${Number(v || 0).toLocaleString()}`;

export const REPORTS = {
  loans: {
    title: 'Loans',
    description: 'Every loan with its true balance and interest paid to date.',
    endpointType: 'loans',
    orientation: 'landscape',
    columns: [
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'loanDate', label: 'Loan date', nowrap: true },
      { key: 'borrowed', label: 'Borrowed', money: true },
      { key: 'capitalised', label: 'Capitalised', money: true, optional: 'hasCapitalised' },
      { key: 'principalPaid', label: 'Principal paid', money: true },
      { key: 'principalBalance', label: 'Principal balance', money: true },
      { key: 'interestPaid', label: 'Interest paid', money: true },
      { key: 'interestOwed', label: 'Interest owed', money: true },
      { key: 'totalOutstanding', label: 'Total outstanding', money: true },
      { key: 'status', label: 'Status' },
    ],
    lineColumns: [
      { key: 'date', label: 'Date', nowrap: true },
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'interest', label: 'Interest', money: true },
      { key: 'principal', label: 'Principal', money: true },
      { key: 'total', label: 'Total', money: true },
      { key: 'note', label: 'Note' },
    ],
    sheetNames: ['Loans', 'Payments'],
    summaryStats: (s = {}) => [
      { label: 'Loans', value: String(s.loanCount ?? 0) },
      { label: 'Borrowed', value: money(s.borrowed) },
      { label: 'Principal balance', value: money(s.principalBalance) },
      { label: 'Interest paid', value: money(s.interestPaid) },
      { label: 'Total outstanding', value: money(s.totalOutstanding) },
    ],
  },
  savings: {
    title: 'Savings',
    description: 'Savings per member, with every deposit itemised.',
    endpointType: 'savings',
    orientation: 'landscape',
    columns: [
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'deposits', label: 'Deposits' },
      { key: 'totalSaved', label: 'Total saved', money: true },
      { key: 'interestEarned', label: 'Interest earned', money: true },
      { key: 'fines', label: 'Fines', money: true },
    ],
    lineColumns: [
      { key: 'date', label: 'Date', nowrap: true },
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'month', label: 'Month' },
      { key: 'amount', label: 'Amount', money: true },
      { key: 'fine', label: 'Fine', money: true },
      { key: 'interestEarned', label: 'Interest earned', money: true },
    ],
    sheetNames: ['Savings', 'Deposits'],
    summaryStats: (s = {}) => [
      { label: 'Members', value: String(s.memberCount ?? 0) },
      { label: 'Total saved', value: money(s.totalSaved) },
      { label: 'Interest earned', value: money(s.interestEarned) },
      { label: 'Fines', value: money(s.fines) },
    ],
  },
  credit: {
    title: 'Member Credit',
    description: 'Money members have left with the group: added, used, paid out and what is left.',
    endpointType: 'credit',
    orientation: 'landscape',
    columns: [
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'added', label: 'Added', money: true },
      { key: 'used', label: 'Used', money: true },
      { key: 'paidOut', label: 'Paid out', money: true },
      { key: 'balance', label: 'Balance', money: true },
      { key: 'keptInBank', label: 'Loan money kept in bank', money: true, optional: 'hasKeptMoney' },
    ],
    lineColumns: [
      { key: 'date', label: 'Date', nowrap: true },
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'kindLabel', label: 'Entry' },
      { key: 'purpose', label: 'Purpose' },
      { key: 'forMonth', label: 'Month' },
      { key: 'amount', label: 'Amount', money: true },
      { key: 'note', label: 'Note' },
    ],
    sheetNames: ['Balances', 'History'],
    summaryStats: (s = {}) => [
      { label: 'Members', value: String(s.memberCount ?? 0) },
      { label: 'Added', value: money(s.added) },
      { label: 'Used', value: money(s.used) },
      { label: 'Paid out', value: money(s.paidOut) },
      { label: 'Balance held', value: money(s.balance) },
      ...(s.keptInBank !== undefined ? [{ label: 'Loan money kept in bank', value: money(s.keptInBank) }] : []),
    ],
  },
  transactions: {
    title: 'Transactions',
    description: 'All money movements, newest first, filterable by type.',
    endpointType: 'transactions',
    orientation: 'portrait',
    columns: [
      { key: 'date', label: 'Date', nowrap: true },
      { key: 'member', label: 'Member', mobilePrimary: true },
      { key: 'typeLabel', label: 'Type' },
      { key: 'amount', label: 'Amount', money: true },
      { key: 'note', label: 'Note' },
    ],
    lineColumns: null,
    sheetNames: ['Transactions'],
    summaryStats: (s = {}) => [
      { label: 'Transactions', value: String(s.count ?? 0) },
      { label: 'Net amount', value: money(s.net) },
    ],
  },
};

// Columns for the main table; drops optional columns the data doesn't need.
export function columnsFor(key, data = {}) {
  return REPORTS[key].columns.filter(c => !c.optional || data[c.optional]);
}

function totalsFor(columns, rows) {
  const totals = {};
  for (const c of columns) {
    if (c.money) totals[c.key] = Math.round(rows.reduce((t, r) => t + Number(r[c.key] || 0), 0) * 100) / 100;
  }
  return totals;
}

// Downloads exactly what `data` (a GET /reports/enhanced payload) contains.
export function downloadReport(key, data, { groupName, format, cycleLabel } = {}) {
  const def = REPORTS[key];
  const columns = columnsFor(key, data);
  const rows = data.rows || [];
  const sheets = [{ name: def.sheetNames[0], columns, rows, totals: totalsFor(columns, rows) }];
  if (def.lineColumns && data.lines) {
    // The credit history mixes ordinary credit with loan money kept in the bank, which
    // are never added together, so with kept money it has no total row.
    const mixedPools = key === 'credit' && data.hasKeptMoney;
    sheets.push({
      name: def.sheetNames[1], columns: def.lineColumns, rows: data.lines,
      totals: mixedPools ? undefined : totalsFor(def.lineColumns, data.lines),
    });
  }
  exportTableReport({
    title: `${def.title} Report`,
    groupName,
    subtitle: cycleLabel || data.reportTitle,
    sheets,
    format,
    report: key,
    orientation: def.orientation,
  });
}
