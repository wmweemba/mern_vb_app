// Guards against the jspdf-autotable v5 regression: it no longer attaches
// doc.autoTable, so every PDF export must call autoTable(doc, opts).
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { exportTableReport, exportGroupedReport } from '../lib/export';

jest.mock('xlsx', () => ({
  utils: { json_to_sheet: jest.fn(() => ({})), book_new: jest.fn(() => ({})), book_append_sheet: jest.fn() },
  writeFile: jest.fn(),
}));
jest.mock('jspdf-autotable', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('jspdf', () => ({
  __esModule: true,
  // Deliberately no autoTable method on the instance, like jspdf-autotable v5.
  default: jest.fn().mockImplementation(() => ({
    setFontSize: jest.fn(), text: jest.fn(), save: jest.fn(),
  })),
}));

beforeEach(() => autoTable.mockClear());

test('exportTableReport PDF calls autoTable(doc, …) with a totals row', () => {
  exportTableReport({
    title: 'T', groupName: 'G', format: 'pdf', report: 'r', orientation: 'landscape',
    sheets: [{ name: 'A', columns: [{ key: 'm', label: 'M' }, { key: 'v', label: 'V', money: true }], rows: [{ m: 'x', v: 5 }], totals: { v: 5 } }],
  });
  expect(autoTable).toHaveBeenCalledTimes(1);
  expect(autoTable.mock.calls[0][1].body).toHaveLength(2);
});

test('exportTableReport Excel appends one worksheet per sheet', () => {
  XLSX.utils.book_append_sheet.mockClear();
  const cols = [{ key: 'm', label: 'M' }];
  exportTableReport({
    title: 'T', groupName: 'G', format: 'excel', report: 'r',
    sheets: [{ name: 'One', columns: cols, rows: [{ m: 'a' }] }, { name: 'Two', columns: cols, rows: [] }],
  });
  expect(XLSX.utils.book_append_sheet.mock.calls.map(c => c[2])).toEqual(['One', 'Two']);
});

test('exportGroupedReport PDF calls autoTable(doc, …) with subtotal and grand rows', () => {
  exportGroupedReport({
    title: 'T', groupName: 'G', format: 'pdf', report: 'r',
    columns: [{ key: 'd', label: 'D' }, { key: 'amount', label: 'Amount', money: true }],
    groups: [{ label: 'Ann', rows: [{ d: 'x', amount: 5 }] }],
  });
  expect(autoTable).toHaveBeenCalledTimes(1);
  expect(autoTable.mock.calls[0][1].body).toHaveLength(3); // line, subtotal, grand
});
