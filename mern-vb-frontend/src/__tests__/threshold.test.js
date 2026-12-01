import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import Thresholds from '../pages/Thresholds';
import { buildThresholdExport, issueConfirmText, retainedPayload, invalidRetained, cycleMonths } from '../lib/threshold';
import { defaultKeptUse, keptPaymentText, keptSplitText, reversibleRowIds, reversalNotice } from '../lib/memberCredit';
import ManagePaymentModal from '../components/ui/ManagePaymentModal';
import { exportThreshold } from '../lib/export';

jest.mock('axios');
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }));
jest.mock('react-router-dom', () => ({
  Link: ({ to, children }) => <a href={to}>{children}</a>,
  Navigate: () => <p>redirected</p>,
}));
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../lib/export', () => ({ exportThreshold: jest.fn() }));
jest.mock('../store/auth', () => ({ useAuth: () => ({ user: { role: 'treasurer' } }) }));
jest.mock('../components/ui/MemberSelect', () => function MemberSelect({ value, onChange }) {
  return <input aria-label="Member" value={value} onChange={e => onChange(e.target.value)} />;
});

const members = [
  { userId: 'u1', name: 'Uche', borrowed: 6000, monthly: [{ month: '2026-07', amount: 2000 }, { month: '2026-09', amount: 4000 }], excluded: false, forcedAmount: 14100, interest: 1410 },
  { userId: 'u2', name: 'Idah', borrowed: 50000, monthly: [{ month: '2026-09', amount: 50000 }], excluded: false, forcedAmount: 0, interest: 0 },
];
const calc = {
  pot: 14090, exactThreshold: 20099.34, threshold: 20100, members,
  totals: { forced: 14100, interest: 1410, overLend: 10 },
};

describe('threshold helpers', () => {
  it('export rows: a column per cycle month, totals, then the footer lines', () => {
    const { columns, rows, footer } = buildThresholdExport({ calc, noteLines: [{ label: 'Bank balance', amount: 150456.8 }], cycleStartDate: '2026-07-01T00:00:00Z' });
    expect(columns.map(c => c.label)).toEqual(['No.', 'Member', 'July 2026', 'August 2026', 'September 2026', 'Total Loan', 'Forced loan', 'Interest Forced Loan']);
    expect(rows[0]).toEqual({ no: 1, member: 'Uche', '2026-07': 2000, '2026-08': '', '2026-09': 4000, total: 6000, forced: 14100, interest: 1410 });
    expect(rows[1].forced).toBe('');
    expect(rows[2]).toEqual({ no: '', member: 'Total', '2026-07': 2000, '2026-08': 0, '2026-09': 54000, total: 56000, forced: 14100, interest: 1410 });
    expect(footer).toEqual([
      { label: 'Bank balance', amount: 150456.8 }, { label: 'Balance for forced loans', amount: 14090 }, { label: 'Minimum loan amount', amount: 20100 },
    ]);
  });
  it('months cross a year end', () => {
    expect(cycleMonths([{ monthly: [{ month: '2027-01', amount: 1 }] }], '2026-11-10T00:00:00Z')).toEqual(['2026-11', '2026-12', '2027-01']);
  });
  it('confirmation text', () => {
    const saved = { members: Array.from({ length: 15 }, () => ({ forcedAmount: 1 })), totals: { forced: 125800, retained: 8000 } };
    expect(issueConfirmText(saved)).toBe('Create 15 one-month loans totalling K125,800 (K8,000 kept in bank, K117,800 paid out)?');
  });
  it('kept amounts are sent only for forced members and checked against the forced loan', () => {
    expect(retainedPayload({ u1: '100', u2: '5' }, calc)).toEqual({ u1: 100 });
    expect(invalidRetained({ u1: '14101' }, calc).map(m => m.name)).toEqual(['Uche']);
    expect(invalidRetained({ u1: '14100' }, calc)).toEqual([]);
  });
});

describe('kept money helpers', () => {
  const loan = { retainedBalance: 4000, installments: [{ principal: 2000, interest: 400, total: 2400, paidAmount: 0, paid: false }] };
  it('defaults to the principal still due, capped at what is kept', () => {
    expect(defaultKeptUse(loan)).toBe(2000);
    expect(defaultKeptUse({ ...loan, retainedBalance: 500 })).toBe(500);
    expect(defaultKeptUse({ ...loan, installments: [{ ...loan.installments[0], paidAmount: 900 }] })).toBe(1500);
  });
  it('texts', () => {
    expect(keptSplitText('10000', '4000')).toBe('K6,000 paid out, K4,000 kept');
    expect(keptPaymentText(2400, 2000)).toBe('K2,000 from kept money + K400 received');
    expect(reversalNotice({ retainedRestored: 2000 })).toMatch(/K2,000 went back to the money kept/);
    expect([...reversibleRowIds([{ _id: 'a', kind: 'deposit', purpose: 'retained_loan' }])]).toEqual([]);
  });
});

describe('Threshold page', () => {
  const inputs = {
    cycleNumber: 2, cycleStartDate: '2026-07-01', groupName: 'Kamesha', members,
    noteLines: [{ label: 'Bank balance', amount: 150456.8 }], threshold: null,
  };
  beforeEach(() => {
    axios.get.mockReset().mockResolvedValue({ data: inputs });
    axios.post.mockReset().mockResolvedValue({ data: calc });
    axios.put.mockReset();
  });

  it('never prefills the pot, shows the calculation, and issues only a saved draft after confirming', async () => {
    const saved = { ...calc, status: 'draft', updatedAt: 'stamp', noteLines: [], totals: { ...calc.totals, retained: 14100 } };
    axios.put.mockResolvedValue({ data: { threshold: saved } });
    render(<Thresholds />);
    const pot = await screen.findByLabelText('Total available to lend (pot)');
    expect(pot.value).toBe('');
    expect(screen.getByText('Issue forced loans')).toBeDisabled();
    fireEvent.change(pot, { target: { value: '14090' } });
    await screen.findByText('K20,099.34');
    expect(screen.getByText('K20,100')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Export Excel'));
    expect(exportThreshold.mock.calls[0][0].format).toBe('excel');

    fireEvent.click(screen.getByText('Keep all'));
    fireEvent.click(screen.getByText('Save draft'));
    await waitFor(() => expect(screen.getByText('Issue forced loans')).not.toBeDisabled());
    expect(axios.put.mock.calls[0][1].retained).toEqual({ u1: 14100 });

    fireEvent.click(screen.getByText('Issue forced loans'));
    expect(screen.getByText('Create 1 one-month loan totalling K14,100 (K14,100 kept in bank, K0 paid out)?')).toBeInTheDocument();
    axios.post.mockResolvedValueOnce({ data: { threshold: { ...saved, status: 'issued', members: [{ ...members[0], retainedAmount: 14100, loanId: 'L1' }] } } });
    fireEvent.click(screen.getByText('Issue loans'));
    await screen.findByText('Issued');
    expect(axios.post).toHaveBeenLastCalledWith(expect.stringMatching(/threshold\/issue$/), { expectedUpdatedAt: 'stamp' });
    expect(screen.getByText('View loan')).toHaveAttribute('href', '/loans?loan=L1');
    expect(screen.queryByText('Save draft')).toBeNull();
  });

  const short = { bankBalance: 14500, keptInBank: 4500, cashAvailable: 10000, shortfall: 4100 };
  const draft = { ...calc, status: 'draft', updatedAt: 'stamp', noteLines: [], totals: { ...calc.totals, retained: 0 } };
  const tick = () => screen.getByLabelText("I confirm an over-lend of K4,100 that comes out of money kept for members' loans");
  const issueButton = () => screen.getByText('Issue forced loans');
  const openShort = async (cash = short) => {
    axios.get.mockResolvedValue({ data: { ...inputs, ...cash, threshold: draft } });
    axios.post.mockResolvedValue({ data: { ...calc, ...cash } });
    axios.put.mockResolvedValue({ data: { threshold: draft } });
    render(<Thresholds />);
    await screen.findByText(/These forced loans total K14,100 but only K10,000 is free \(bank K14,500 less K4,500 kept in the bank for members' loans\)\. Over-lend K4,100\./);
  };

  it('Issue waits for the over-lend tick and sends the exact amount', async () => {
    await openShort();
    expect(issueButton()).toBeDisabled();
    expect(screen.queryByText(/keep more/i)).toBeNull();
    fireEvent.click(tick());
    expect(issueButton()).not.toBeDisabled();
    fireEvent.click(issueButton());
    axios.post.mockResolvedValueOnce({ data: { threshold: { ...draft, status: 'issued', members: [{ ...members[0], retainedAmount: 0 }], overLendConfirmed: { amount: 4100, by: 'u1', at: '2026-12-01T08:00:00Z' } } } });
    fireEvent.click(screen.getByText('Issue loans'));
    await screen.findByText(/Over-lend of K4,100 confirmed by Uche on 01\/12\/2026\./);
    expect(axios.post).toHaveBeenLastCalledWith(expect.stringMatching(/threshold\/issue$/), { expectedUpdatedAt: 'stamp', confirmOverLend: 4100 });
    fireEvent.click(screen.getByText('Export Excel'));
    expect(exportThreshold.mock.calls.at(-1)[0].footer.at(-1)).toEqual({
      label: "Over-lend of K4,100 confirmed by Uche on 01/12/2026, from money kept for members' loans", amount: 4100,
    });
  });

  it('any change unticks: kept amounts, note lines and the pot, even when the figures come back the same', async () => {
    await openShort();
    for (const [label, value] of [['Kept in bank for Uche', '100'], ['Total available to lend (pot)', '14000']]) {
      fireEvent.click(tick());
      expect(tick()).toBeChecked();
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      await waitFor(() => expect(tick()).not.toBeChecked());
      expect(issueButton()).toBeDisabled();
    }
    fireEvent.click(tick());
    fireEvent.click(screen.getByText('Add a line'));
    expect(tick()).not.toBeChecked();
  });

  it('a server refusal with a new figure shows it and needs a new tick', async () => {
    await openShort();
    fireEvent.click(tick());
    fireEvent.click(issueButton());
    axios.post.mockRejectedValueOnce({ response: { status: 409, data: { error: 'The over-lend is not what was confirmed.', bankBalance: 14400, keptInBank: 4500, cashAvailable: 9900, shortfall: 4200 } } });
    fireEvent.click(screen.getByText('Issue loans'));
    await screen.findByText('The over-lend is not what was confirmed.');
    expect(screen.getByLabelText(/I confirm an over-lend of K4,200/)).not.toBeChecked();
    expect(issueButton()).toBeDisabled();
  });

  it('with no shortfall there is no tick and nothing extra is sent; a bank too small cannot be ticked past', async () => {
    axios.get.mockResolvedValue({ data: { ...inputs, threshold: draft } });
    axios.post.mockResolvedValue({ data: { ...calc, bankBalance: 20000, keptInBank: 0, cashAvailable: 20000, shortfall: 0 } });
    const view = render(<Thresholds />);
    await waitFor(() => expect(issueButton()).not.toBeDisabled());
    expect(screen.queryByLabelText(/I confirm an over-lend/)).toBeNull();
    fireEvent.click(issueButton());
    axios.post.mockResolvedValueOnce({ data: { threshold: draft } });
    fireEvent.click(screen.getByText('Issue loans'));
    await waitFor(() => expect(axios.post).toHaveBeenLastCalledWith(expect.stringMatching(/issue$/), { expectedUpdatedAt: 'stamp' }));
    view.unmount();

    await openShort();
    axios.post.mockResolvedValue({ data: { ...calc, bankBalance: 9000, keptInBank: 0, cashAvailable: 9000, shortfall: 5100 } });
    fireEvent.change(screen.getByLabelText('Total available to lend (pot)'), { target: { value: '14000' } });
    await screen.findByText(/would pay out K14,100 but the bank balance is K9,000/);
    expect(screen.getByLabelText(/I confirm an over-lend of K5,100/)).toBeDisabled();
    expect(issueButton()).toBeDisabled();
  });

  it('redirects when forced borrowing is off', async () => {
    axios.get.mockRejectedValue({ response: { status: 404 } });
    render(<Thresholds />);
    await screen.findByText('redirected');
  });
});

describe('repayment with kept money', () => {
  const kept = { _id: 'old', amount: 4000, createdAt: '2026-10-01', retainedBalance: 4000, installments: [{ principal: 2000, interest: 400, total: 2400, paid: false }] };
  const forced = { _id: 'new', amount: 16100, forced: true, createdAt: '2026-11-14', retainedBalance: 0, installments: [{ principal: 16100, interest: 1610, total: 17710, paid: false }] };
  const start = async (loans) => {
    axios.get.mockReset().mockImplementation((url) => Promise.resolve({ data: url.endsWith('/loans/user/by-username') ? loans : { balance: 0 } }));
    axios.post.mockReset().mockResolvedValue({ data: {} });
    const view = render(<ManagePaymentModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Patricia' } });
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0], { target: { value: '2400' } });
    return view;
  };

  it('defaults to the principal due and names the loan', async () => {
    const { container } = await start([kept]);
    await screen.findByText('Kept in bank K4,000');
    await screen.findByText('K2,000 from kept money + K400 received');
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1]).toEqual(expect.objectContaining({ retainedAmount: 2000, loanId: 'old' }));
  });

  it('an older loan can be chosen when there are several', async () => {
    await start([kept, forced]);
    const select = await screen.findByLabelText('Loan');
    expect(select.value).toBe('new');
    expect(screen.queryByText(/Kept in bank K/)).toBeNull();
    fireEvent.change(select, { target: { value: 'old' } });
    await screen.findByText('Kept in bank K4,000');
  });

  it('nothing appears or is sent for a loan without kept money', async () => {
    const { container } = await start([forced]);
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(screen.queryByText(/kept money/i)).toBeNull();
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].retainedAmount).toBeUndefined();
    expect(axios.post.mock.calls[0][1].loanId).toBeUndefined();
  });
});
