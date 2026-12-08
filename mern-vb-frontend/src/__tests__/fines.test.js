import * as XLSX from 'xlsx';
import { filterFines, fineTotals, fineStats, memberOptions, dateOptions, downloadFines } from '../lib/fines';

jest.mock('xlsx', () => ({
  utils: { json_to_sheet: jest.fn(() => ({})), book_new: jest.fn(() => ({})), book_append_sheet: jest.fn() },
  writeFile: jest.fn(),
}));
jest.mock('jspdf-autotable', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('jspdf', () => ({ __esModule: true, default: jest.fn() }));

const bwalya = { _id: 'm1', name: 'Bwalya' };
const chanda = { _id: 'm2', name: 'Chanda' };
const fines = [
  { _id: '1', userId: chanda, amount: 100, issuedAt: '2026-11-07T12:00:00Z', paid: false },
  { _id: '2', userId: bwalya, amount: 50.5, issuedAt: '2026-11-07T12:00:00Z', paid: true },
  { _id: '3', userId: bwalya, amount: 200, issuedAt: '2026-12-05T12:00:00Z', paid: true, cancelled: true, cancelReason: 'Wrong member' },
  { _id: '4', userId: bwalya, amount: 25, issuedAt: '2026-12-05T12:00:00Z', paid: false },
];
const ids = (list) => list.map(f => f._id);

test('filters by member, status and issue date together', () => {
  expect(ids(filterFines(fines))).toEqual(['1', '2', '3', '4']);
  expect(ids(filterFines(fines, { member: 'm1' }))).toEqual(['2', '3', '4']);
  expect(ids(filterFines(fines, { status: 'unpaid' }))).toEqual(['1', '4']);
  expect(ids(filterFines(fines, { date: '05/12/2026' }))).toEqual(['3', '4']);
  expect(ids(filterFines(fines, { member: 'm1', status: 'unpaid', date: '05/12/2026' }))).toEqual(['4']);
});

test('a voided fine that had been paid counts as voided only', () => {
  expect(ids(filterFines(fines, { status: 'paid' }))).toEqual(['2']);
  expect(ids(filterFines(fines, { status: 'voided' }))).toEqual(['3']);
});

test('totals split issued into paid, unpaid and voided', () => {
  expect(fineTotals(fines)).toEqual({ issued: 375.5, paid: 50.5, unpaid: 125, voided: 200 });
  expect(fineTotals([])).toEqual({ issued: 0, paid: 0, unpaid: 0, voided: 0 });
  expect(fineStats(fineTotals(fines)).map(s => s.value)).toEqual(['K375.5', 'K50.5', 'K125', 'K200']);
});

test('filter options are distinct and sorted', () => {
  expect(memberOptions(fines).map(m => m.name)).toEqual(['Bwalya', 'Chanda']);
  expect(dateOptions(fines)).toEqual(['05/12/2026', '07/11/2026']);
});

test('Excel download holds the given fines and their totals; members get no Member column', () => {
  XLSX.utils.json_to_sheet.mockClear();
  downloadFines({ fines: filterFines(fines, { member: 'm1' }), isOfficer: false, groupName: 'G', format: 'excel' });
  const [list, summary] = XLSX.utils.json_to_sheet.mock.calls.map(c => c[0]);
  expect(list).toHaveLength(3);
  expect(Object.keys(list[0])).toEqual(['Issued', 'Amount', 'Reason', 'Status', 'Void reason']);
  expect(list[1]).toMatchObject({ Amount: 200, Status: 'Voided', 'Void reason': 'Wrong member' });
  expect(summary.map(r => r.Amount)).toEqual([275.5, 50.5, 25, 200]);
});
