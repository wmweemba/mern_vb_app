import * as XLSX from 'xlsx';
import { columnsFor, downloadReport, REPORTS } from '../lib/reportDefinitions';

jest.mock('xlsx', () => ({
  utils: { json_to_sheet: jest.fn(() => ({})), book_new: jest.fn(() => ({})), book_append_sheet: jest.fn() },
  writeFile: jest.fn(),
}));
jest.mock('jspdf-autotable', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('jspdf', () => ({ __esModule: true, default: jest.fn() }));

test('columnsFor includes Capitalised only when hasCapitalised', () => {
  expect(columnsFor('loans', { hasCapitalised: false }).some(c => c.key === 'capitalised')).toBe(false);
  expect(columnsFor('loans', { hasCapitalised: true }).some(c => c.key === 'capitalised')).toBe(true);
});

test('downloadReport(loans) Excel produces Loans and Payments sheets', () => {
  XLSX.utils.book_append_sheet.mockClear();
  downloadReport('loans', { rows: [{ member: 'A', borrowed: 10 }], lines: [{ member: 'A', total: 5 }] }, { groupName: 'G', format: 'excel' });
  expect(XLSX.utils.book_append_sheet.mock.calls.map(c => c[2])).toEqual(['Loans', 'Payments']);
});

test('summaryStats formats money', () => {
  expect(REPORTS.loans.summaryStats({ loanCount: 2, borrowed: 3500 })[1].value).toBe('K3,500');
});
