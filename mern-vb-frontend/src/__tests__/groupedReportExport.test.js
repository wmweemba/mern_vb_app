import { buildGroupedReportRows, groupLinesByMember, reportFilename } from '../lib/export';

jest.mock('xlsx', () => ({}));
jest.mock('jspdf', () => ({ __esModule: true, default: function () {} }));
jest.mock('jspdf-autotable', () => ({}));

const columns = [
  { key: 'date', label: 'Date' },
  { key: 'amount', label: 'Amount', money: true },
];

describe('buildGroupedReportRows', () => {
  test('lines, then subtotal per group, then grand total', () => {
    const rows = buildGroupedReportRows({
      columns,
      groups: [
        { label: 'Ann', rows: [{ date: 'a', amount: 100 }, { date: 'b', amount: 50.5 }] },
        { label: 'Bob', rows: [{ date: 'c', amount: 200 }] },
      ],
    });
    expect(rows.map(r => r.kind)).toEqual(['line', 'line', 'subtotal', 'line', 'subtotal', 'grand']);
    expect(rows[2].values.amount).toBe(150.5);
    expect(rows[2].values.date).toBe('Subtotal: Ann');
    expect(rows[5].values.amount).toBe(350.5);
  });

  test('a group with no rows still gets a K0 subtotal (members who paid nothing)', () => {
    const rows = buildGroupedReportRows({
      columns,
      groups: [{ label: 'Cy', rows: [], extra: 'Paid K0 / Target K250' }],
    });
    expect(rows[0].kind).toBe('subtotal');
    expect(rows[0].values.amount).toBe(0);
    expect(rows[0].values.date).toBe('Subtotal: Cy (Paid K0 / Target K250)');
  });

  test('explicit subtotal overrides the sum; grand total adds subtotals', () => {
    const rows = buildGroupedReportRows({
      columns,
      groups: [{ label: 'Ann', rows: [{ amount: 1 }], subtotal: 10 }, { label: 'Bob', rows: [], subtotal: 5 }],
      grandExtra: 'x',
    });
    expect(rows[rows.length - 1].values.amount).toBe(15);
    expect(rows[rows.length - 1].values.date).toBe('Grand total (x)');
  });
});

describe('groupLinesByMember', () => {
  test('groups by member, sorts names and dates', () => {
    const groups = groupLinesByMember([
      { memberId: 2, name: 'Zed', date: '2026-01-01', amount: 1 },
      { memberId: 1, name: 'Amy', date: '2026-03-01', amount: 2 },
      { memberId: 1, name: 'Amy', date: '2026-02-01', amount: 3 },
    ]);
    expect(groups.map(g => g.label)).toEqual(['Amy', 'Zed']);
    expect(groups[0].rows.map(r => r.amount)).toEqual([3, 2]);
  });
});

test('reportFilename slugs group and stamps date', () => {
  expect(reportFilename('interest-topup', 'Grocery Savings Group', 'pdf'))
    .toMatch(/^interest-topup_grocery-savings-group_\d{4}-\d{2}-\d{2}\.pdf$/);
});
