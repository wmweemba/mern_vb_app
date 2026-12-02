import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// ───────────────────────── Grouped (itemised) reports ─────────────────────────
// Used by the Interest Top-Up and per-type contribution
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

// Generic table report. sheets: [{ name, columns: [{ key, label, money? }], rows, totals? }].
// Excel writes one worksheet per sheet (money stays numeric); PDF renders sheets[0] only.
export function exportTableReport({ title, groupName, subtitle, sheets, format, report, orientation = 'portrait' }) {
  const withTotals = (sheet) => {
    if (!sheet.totals) return sheet.rows;
    return [...sheet.rows, { ...sheet.totals, [sheet.columns[0].key]: 'Total' }];
  };

  if (format === 'excel') {
    const wb = XLSX.utils.book_new();
    for (const sheet of sheets) {
      const data = withTotals(sheet).map(r => Object.fromEntries(sheet.columns.map(c => [c.label, r[c.key] ?? ''])));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), sheet.name);
    }
    XLSX.writeFile(wb, reportFilename(report, groupName, 'xlsx'));
    return;
  }

  const sheet = sheets[0];
  const doc = new jsPDF({ orientation });
  doc.setFontSize(14);
  doc.text(groupName || '', 14, 15);
  doc.setFontSize(12);
  doc.text(title, 14, 22);
  doc.setFontSize(9);
  doc.text([subtitle, `Generated ${formatReportDate(new Date())}`].filter(Boolean).join('  |  '), 14, 28);
  const fmt = (c, v) => (c.money && v !== '' && v !== undefined ? formatMoney(v) : (v ?? ''));
  const body = sheet.rows.map(r => sheet.columns.map(c => fmt(c, r[c.key])));
  if (sheet.totals) {
    body.push(sheet.columns.map((c, i) => (i === 0 ? 'Total' : fmt(c, sheet.totals[c.key]))));
  }
  const lastIdx = body.length - 1;
  autoTable(doc, {
    head: [sheet.columns.map(c => c.label)],
    body,
    startY: 33,
    rowPageBreak: 'avoid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [76, 175, 80] },
    columnStyles: Object.fromEntries(sheet.columns.map((c, i) => [i, c.money ? { halign: 'right' } : {}])),
    didParseCell: (data) => {
      if (sheet.totals && data.section === 'body' && data.row.index === lastIdx) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [220, 235, 220];
      }
    },
  });
  doc.save(reportFilename(report, groupName, 'pdf'));
}

// Forced-borrowing sheet: the member table followed by the footer lines
// ({ label, amount }). columns/rows/footer come from lib/threshold.js.
export function exportThreshold({ groupName, subtitle, columns, rows, footer, format }) {
  const title = 'Loan Summary: Forced Loans';
  if (format === 'excel') {
    const aoa = [
      columns.map(c => c.label),
      ...rows.map(r => columns.map(c => r[c.key] ?? '')),
      [],
      ...footer.map(f => ['', f.label, f.amount]),
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Loan Summary');
    XLSX.writeFile(wb, reportFilename('forced-loans', groupName, 'xlsx'));
    return;
  }
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14);
  doc.text(groupName || '', 14, 15);
  doc.setFontSize(12);
  doc.text(title, 14, 22);
  doc.setFontSize(9);
  doc.text([subtitle, `Generated ${formatReportDate(new Date())}`].filter(Boolean).join('  |  '), 14, 28);
  const cell = (c, v) => (c.money && v !== '' && v !== undefined ? formatMoney(v) : (v ?? ''));
  autoTable(doc, {
    head: [columns.map(c => c.label)],
    body: rows.map(r => columns.map(c => cell(c, r[c.key]))),
    startY: 33,
    rowPageBreak: 'avoid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [76, 175, 80] },
    columnStyles: Object.fromEntries(columns.map((c, i) => [i, c.money ? { halign: 'right' } : {}])),
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === rows.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [220, 235, 220];
      }
    },
  });
  autoTable(doc, {
    body: footer.map(f => [f.label, formatMoney(f.amount)]),
    startY: doc.lastAutoTable.finalY + 6,
    theme: 'grid',
    // The footer is read as one block: never split it across pages.
    pageBreak: 'avoid',
    rowPageBreak: 'avoid',
    styles: { fontSize: 8 },
    columnStyles: { 0: { cellWidth: 70 }, 1: { cellWidth: 40, halign: 'right' } },
    tableWidth: 110,
  });
  doc.save(reportFilename('forced-loans', groupName, 'pdf'));
}

// Penalty list for one meeting. columns/rows come from lib/penaltyReview.js; the last row
// is the total.
export function exportPenaltyReview({ groupName, subtitle, columns, rows, format }) {
  const title = 'Penalty Review';
  if (format === 'excel') {
    const aoa = [columns.map(c => c.label), ...rows.map(r => columns.map(c => r[c.key] ?? ''))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Penalties');
    XLSX.writeFile(wb, reportFilename('penalty-review', groupName, 'xlsx'));
    return;
  }
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14);
  doc.text(groupName || '', 14, 15);
  doc.setFontSize(12);
  doc.text(title, 14, 22);
  doc.setFontSize(9);
  doc.text([subtitle, `Generated ${formatReportDate(new Date())}`].filter(Boolean).join('  |  '), 14, 28);
  const cell = (c, v) => (c.money && v !== '' && v !== undefined ? formatMoney(v) : (v ?? ''));
  autoTable(doc, {
    head: [columns.map(c => c.label)],
    body: rows.map(r => columns.map(c => cell(c, r[c.key]))),
    startY: 33,
    rowPageBreak: 'avoid',
    styles: { fontSize: 8 },
    headStyles: { fillColor: [76, 175, 80] },
    columnStyles: Object.fromEntries(columns.map((c, i) => [i, c.money ? { halign: 'right' } : {}])),
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === rows.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [220, 235, 220];
      }
    },
  });
  doc.save(reportFilename('penalty-review', groupName, 'pdf'));
}
