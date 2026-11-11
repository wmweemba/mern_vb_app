import React from 'react';
import { render, screen } from '@testing-library/react';
import ResponsiveReportTable from '../components/reports/ResponsiveReportTable';

const columns = [
  { key: 'member', label: 'Member', mobilePrimary: true },
  { key: 'amount', label: 'Amount', money: true },
];
const rows = [{ member: 'Ann', amount: 1234 }, { member: 'Bob', amount: 66 }];

test('renders table and mobile list with formatted money and totals', () => {
  const { container } = render(<ResponsiveReportTable columns={columns} rows={rows} totals={{ amount: 1300 }} rowKey="member" />);
  const table = container.querySelector('div.hidden.md\\:block table');
  const list = container.querySelector('ul.md\\:hidden');
  expect(table).toBeTruthy();
  expect(list).toBeTruthy();
  expect(screen.getAllByText('K1,234')).toHaveLength(2);
  expect(screen.getAllByText('K1,300')).toHaveLength(2);
  expect(screen.getAllByText('Total')).toHaveLength(2);
});

test('empty state', () => {
  render(<ResponsiveReportTable columns={columns} rows={[]} emptyText="No loans" />);
  expect(screen.getByText('No loans')).toBeTruthy();
});
