import React from 'react';
import { render, screen } from '@testing-library/react';
import axios from 'axios';
import Loans from '../pages/Loans';

jest.mock('axios');
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api', cn: (...c) => c.filter(Boolean).join(' ') }));
jest.mock('react-router-dom', () => ({
  Link: ({ to, children }) => <a href={to}>{children}</a>,
  useSearchParams: () => [new URLSearchParams('loan=L1')],
}));
// The accordion and dialogs are Radix; render their contents plainly.
jest.mock('../components/ui/accordion', () => {
  const Plain = ({ children }) => <div>{children}</div>;
  return { Accordion: Plain, AccordionItem: Plain, AccordionTrigger: Plain, AccordionContent: Plain };
});
jest.mock('../components/ui/dialog', () => {
  const Plain = ({ children }) => <>{children}</>;
  return { Dialog: Plain, DialogTrigger: Plain, DialogContent: () => null, DialogHeader: Plain, DialogTitle: Plain, DialogFooter: Plain };
});
jest.mock('../features/loans/AddLoanForm', () => () => null);
jest.mock('../features/loans/EditLoanForm', () => () => null);
let mockRole;
jest.mock('../store/auth', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));

const loan = {
  _id: 'L1', userId: { name: 'Bob Phiri' }, amount: 4000, durationMonths: 2, fullyPaid: false,
  installments: [{ month: 1, principal: 2000, interest: 400, total: 2400, paid: true, paidAmount: 2400 }],
};

const show = async (role) => {
  mockRole = role;
  axios.get.mockReset().mockImplementation((url) => Promise.resolve({ data: url.endsWith('/loans') ? [loan] : {} }));
  render(<Loans />);
  await screen.findByText('Bob Phiri');
};

describe('loan controls match the server roles', () => {
  it.each(['admin', 'loan_officer'])('%s sees Add Loan and Delete', async (role) => {
    await show(role);
    expect(screen.getByText('+ Add Loan')).toBeInTheDocument();
    expect(screen.getByText('Delete Loan')).toBeInTheDocument();
  });
  it('a treasurer sees neither, but keeps Edit and Reverse', async () => {
    await show('treasurer');
    expect(screen.queryByText('+ Add Loan')).toBeNull();
    expect(screen.queryByText('Delete Loan')).toBeNull();
    expect(screen.getByText('Edit Loan')).toBeInTheDocument();
    expect(screen.getByText('Reverse')).toBeInTheDocument();
  });
});
