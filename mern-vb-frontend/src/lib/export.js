import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// ✅ Export array of objects to Excel
export function exportToExcel(data, filename = 'report.xlsx') {
  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1');
  XLSX.writeFile(workbook, filename);
}

// ✅ Specialized PDF Export: Loans
export function exportLoansToPDF(loansData, filename = 'loans_report.pdf') {
  const doc = new jsPDF();
  const headers = ['Name', 'Amount', 'Duration (months)', 'Status'];

  const body = loansData.map(loan => [
    loan.userId?.name || '',
    `K${Number(loan.amount || 0).toLocaleString()}`,
    loan.durationMonths || '',
    loan.fullyPaid ? 'Paid' : 'Active'
  ]);

  doc.setFontSize(14);
  doc.text('Loans Report', 105, 15, { align: 'center' });
  autoTable(doc, {
    head: [headers],
    body,
    startY: 25,
    styles: { fontSize: 8 },
    headStyles: { fillColor: [76, 175, 80] }
  });

  doc.save(filename);
}

// ✅ Specialized PDF Export: Savings
export function exportSavingsToPDF(savingsData, filename = 'savings_report.pdf') {
  const doc = new jsPDF();
  const headers = ['Name', 'Amount', 'Month', 'Date', 'Fine', 'Interest Earned'];

  const body = savingsData.map(s => [
    s.userId?.name || '',
    `K${Number(s.amount || 0).toLocaleString()}`,
    s.month || '',
    s.date ? new Date(s.date).toISOString().split('T')[0] : '',
    s.fine || 0,
    s.interestEarned || 0
  ]);

  doc.setFontSize(14);
  doc.text('Savings Report', 105, 15, { align: 'center' });
  autoTable(doc, {
    head: [headers],
    body,
    startY: 25,
    styles: { fontSize: 8 },
    headStyles: { fillColor: [41, 121, 255] }
  });

  doc.save(filename);
}

// ✅ Unified PDF Export Dispatcher
export function exportToPDF(data, filename = 'report.pdf') {
  if (filename.includes('loans')) {
    return exportLoansToPDF(data, filename);
  } else if (filename.includes('savings')) {
    return exportSavingsToPDF(data, filename);
  } else {
    const doc = new jsPDF();
    const keys = data.length ? Object.keys(data[0]) : [];
    const columns = keys.map(k => ({ title: k, dataKey: k }));
    autoTable(doc, { columns, body: data });
    doc.save(filename);
  }
}



// import * as XLSX from 'xlsx';
// import jsPDF from 'jspdf';
// import 'jspdf-autotable';

// // Export array of objects to Excel
// export function exportToExcel(data, filename = 'report.xlsx') {
//   const worksheet = XLSX.utils.json_to_sheet(data);
//   const workbook = XLSX.utils.book_new();
//   XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1');
//   XLSX.writeFile(workbook, filename);
// }

// // Export array of objects to PDF (columns: [{title, dataKey}])
// export function exportToPDF(data, filename = 'report.pdf', columns = null) {
//   const doc = new jsPDF();
//   if (columns) {
//     autoTable(doc, { columns, body: data });
//   } else {
//     // If no columns provided, use keys from first object
//     const keys = data.length ? Object.keys(data[0]) : [];
//     const cols = keys.map(k => ({ title: k, dataKey: k }));
//     doc.autoTable({ columns: cols, body: data });
//   }
//   doc.save(filename);
// }


// ───────────────────────── Grouped (itemised) reports ─────────────────────────
// Used by the Interest Top-Up, Loan Interest Repaid and per-type contribution
// downloads (docs/plan_report_downloads.md). Items are listed per member, followed by
// a subtotal row, with a grand total at the end.

const formatMoney = (v) => `K${Number(v || 0).toLocaleString()}`;

export function formatReportDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('en-GB');
}

// Pure. columns: [{ key, label, money? }] — exactly one `money` column is totalled.
// groups: [{ label, rows: [{[key]: value}], subtotal?, extra? }]; subtotal defaults to
// the sum of the group's money column. `extra` is appended to the subtotal label.
// Returns [{ kind: 'line'|'subtotal'|'grand', values: {[key]: value} }].
export function buildGroupedReportRows({ columns, groups, grandTotalLabel = 'Grand total', grandExtra }) {
  const moneyKey = columns.find(c => c.money)?.key;
  const firstKey = columns[0].key;
  const out = [];
  let grand = 0;
  for (const g of groups) {
    for (const r of g.rows) out.push({ kind: 'line', values: { ...r } });
    const sub = g.subtotal !== undefined
      ? Number(g.subtotal)
      : g.rows.reduce((t, r) => t + Number(r[moneyKey] || 0), 0);
    grand += sub;
    out.push({
      kind: 'subtotal',
      values: { [firstKey]: `Subtotal: ${g.label}${g.extra ? ` (${g.extra})` : ''}`, [moneyKey]: Math.round(sub * 100) / 100 },
    });
  }
  out.push({
    kind: 'grand',
    values: { [firstKey]: `${grandTotalLabel}${grandExtra ? ` (${grandExtra})` : ''}`, [moneyKey]: Math.round(grand * 100) / 100 },
  });
  return out;
}

// Pure. Turns flat lines into groups by member, sorted by name; lines sorted by date.
// lines: [{ memberId, name, date, ...rest }].
export function groupLinesByMember(lines) {
  const map = new Map();
  for (const l of lines) {
    const key = String(l.memberId);
    if (!map.has(key)) map.set(key, { label: l.name || 'Unknown', rows: [] });
    map.get(key).rows.push(l);
  }
  const groups = [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  for (const g of groups) g.rows.sort((a, b) => new Date(a.date) - new Date(b.date));
  return groups;
}

export function reportFilename(report, groupName, ext) {
  const slug = String(groupName || 'group').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';
  return `${report}_${slug}_${new Date().toISOString().slice(0, 10)}.${ext}`;
}

// format: 'pdf' | 'excel'. Money is a number in Excel (so it can be summed), "K1,234" in PDF.
export function exportGroupedReport({ title, groupName, subtitle, columns, groups, format, report, grandTotalLabel, grandExtra }) {
  const rows = buildGroupedReportRows({ columns, groups, grandTotalLabel, grandExtra });

  if (format === 'excel') {
    const data = rows.map(r => Object.fromEntries(columns.map(c => [c.label, r.values[c.key] ?? ''])));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, reportFilename(report, groupName, 'xlsx'));
    return;
  }

  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.text(groupName || '', 14, 15);
  doc.setFontSize(12);
  doc.text(title, 14, 22);
  doc.setFontSize(9);
  doc.text([subtitle, `Generated ${formatReportDate(new Date())}`].filter(Boolean).join('  |  '), 14, 28);
  const fmtCell = (c, v) => (c.money && v !== '' && v !== undefined ? formatMoney(v) : (v ?? ''));
  autoTable(doc, {
    head: [columns.map(c => c.label)],
    // Subtotal/grand rows: the label spans every column before the money column so a long
    // "Subtotal: <name> (Paid / Target / Outstanding)" label doesn't wrap in a narrow Date cell.
    body: rows.map(r => {
      if (r.kind === 'line') return columns.map(c => fmtCell(c, r.values[c.key]));
      const moneyIdx = columns.findIndex(c => c.money);
      return columns.map((c, i) => {
        if (i === 0) return { content: r.values[c.key], colSpan: Math.max(moneyIdx, 1) };
        if (i < moneyIdx) return null;
        return fmtCell(c, r.values[c.key]);
      }).filter(cell => cell !== null);
    }),
    rowPageBreak: 'avoid',
    startY: 33,
    styles: { fontSize: 8 },
    headStyles: { fillColor: [76, 175, 80] },
    columnStyles: Object.fromEntries(columns.map((c, i) => [i, c.money ? { halign: 'right' } : {}])),
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const kind = rows[data.row.index]?.kind;
      if (kind === 'subtotal' || kind === 'grand') {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = kind === 'grand' ? [220, 235, 220] : [243, 243, 243];
      }
    },
  });
  doc.save(reportFilename(report, groupName, 'pdf'));
}
