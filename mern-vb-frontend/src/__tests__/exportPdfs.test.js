// Guards against the jspdf-autotable v5 regression: it no longer attaches
// doc.autoTable, so every PDF export must call autoTable(doc, opts).
import autoTable from 'jspdf-autotable';
import { exportLoansToPDF, exportSavingsToPDF, exportToPDF, exportGroupedReport } from '../lib/export';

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

test('exportLoansToPDF calls autoTable(doc, …)', () => {
  exportLoansToPDF([{ userId: { name: 'Ann' }, amount: 100, durationMonths: 3 }]);
  expect(autoTable).toHaveBeenCalledTimes(1);
});

test('exportSavingsToPDF calls autoTable(doc, …)', () => {
  exportSavingsToPDF([{ userId: { name: 'Ann' }, amount: 100, month: 1 }]);
  expect(autoTable).toHaveBeenCalledTimes(1);
});

test('exportToPDF generic path calls autoTable(doc, …)', () => {
  exportToPDF([{ a: 1 }], 'other.pdf');
  expect(autoTable).toHaveBeenCalledTimes(1);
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
