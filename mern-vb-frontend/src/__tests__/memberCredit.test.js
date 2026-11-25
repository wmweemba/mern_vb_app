import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import ManagePaymentModal from '../components/ui/ManagePaymentModal';
import AddSavingsForm from '../features/savings/AddSavingsForm';
import CreditModal from '../components/credit/CreditModal';
import {
  creditPayload, creditSplitText, creditBlockReason, reversibleRowIds, reversalNotice,
} from '../lib/memberCredit';
import { REPORTS } from '../lib/reportDefinitions';

jest.mock('axios');
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../lib/export', () => ({ exportTableReport: jest.fn() }));
jest.mock('../components/ui/MemberSelect', () => function MemberSelect({ value, onChange }) {
  return <input aria-label="Member" value={value} onChange={e => onChange(e.target.value)} />;
});
let mockRole = 'treasurer';
jest.mock('../store/auth', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));

let available;
beforeEach(() => {
  mockRole = 'treasurer';
  available = { balance: 400, unpaidFines: 0, overdueInstalments: 0 };
  axios.get.mockReset().mockImplementation((url) => Promise.resolve({
    data: url.endsWith('/member-credit/available') ? available : [],
  }));
  axios.post.mockReset().mockResolvedValue({ data: {} });
});

describe('helpers', () => {
  it('payload only when credit is used; split text', () => {
    expect(creditPayload('')).toEqual({});
    expect(creditPayload('0')).toEqual({});
    expect(creditPayload('400')).toEqual({ creditAmount: 400 });
    expect(creditSplitText('1000', '400')).toBe('K400 from credit + K600 received');
  });
  it('block reasons follow the server rules', () => {
    expect(creditBlockReason('saving', { unpaidFines: 1 })).toMatch(/fines/);
    expect(creditBlockReason('saving', { unpaidFines: 0, overdueInstalments: 2 })).toMatch(/overdue/);
    expect(creditBlockReason('loan', { unpaidFines: 0, overdueInstalments: 2 })).toBeNull();
    expect(creditBlockReason('fine', { unpaidFines: 3 })).toBeNull();
  });
  it('only unreversed deposits and overpayments are reversible', () => {
    const ids = reversibleRowIds([
      { _id: 'a', kind: 'deposit' }, { _id: 'b', kind: 'overpayment' }, { _id: 'c', kind: 'refund' },
      { _id: 'd', kind: 'reversal', reversalOf: 'a' },
    ]);
    expect([...ids]).toEqual(['b']);
  });
  it('reversal notice', () => {
    expect(reversalNotice({ linkedFines: 0 })).toBe('');
    expect(reversalNotice({ creditRestored: 100, overpaymentKept: 400 })).toMatch(/K100.*returned.*K400.*still held/);
  });
  it('the credit report is defined like the other reports', () => {
    expect(REPORTS.credit.endpointType).toBe('credit');
    expect(REPORTS.credit.sheetNames).toHaveLength(2);
  });
});

describe('credit on the savings form', () => {
  it('officer with a member who has credit sees it, the split, and sends creditAmount', async () => {
    const { container } = render(<AddSavingsForm />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    await screen.findByText('Credit available K400');
    fireEvent.change(container.querySelector('input[name="amount"]'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Use from credit (ZMW)'), { target: { value: '400' } });
    expect(screen.getByText('K400 from credit + K600 received')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. 1'), { target: { value: '2' } });
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].creditAmount).toBe(400);
  });

  it('an admin sees and can use the credit too', async () => {
    mockRole = 'admin';
    render(<AddSavingsForm />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    await screen.findByText('Credit available K400');
    expect(screen.getByLabelText('Use from credit (ZMW)')).toBeInTheDocument();
  });

  it('nothing appears without credit, or for a member (who is not even asked)', async () => {
    available = { balance: 0, unpaidFines: 0, overdueInstalments: 0 };
    const r = render(<AddSavingsForm />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    expect(screen.queryByText(/Credit available/)).toBeNull();
    r.unmount();

    mockRole = 'member';
    axios.get.mockClear();
    render(<AddSavingsForm />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    expect(axios.get).not.toHaveBeenCalled();
    expect(screen.queryByText(/Credit available/)).toBeNull();
  });
});

describe('overpayment confirmation', () => {
  const start = () => {
    const r = render(<ManagePaymentModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0], { target: { value: '2800' } });
    return r;
  };
  const refuse = () => axios.post.mockRejectedValueOnce({ response: { status: 409, data: { excess: 400, error: 'x' } } });

  it('409 asks to keep the excess; Keep resends with keepExcessAsCredit', async () => {
    refuse();
    const { container } = start();
    fireEvent.submit(container.querySelector('form'));
    await screen.findByText('K400 more than is owed. Keep it as credit?');
    expect(axios.post.mock.calls[0][1].keepExcessAsCredit).toBeUndefined();
    axios.post.mockResolvedValueOnce({ data: { installmentsPaid: [], excessKeptAsCredit: 400 } });
    fireEvent.click(screen.getByText('Keep'));
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(2));
    expect(axios.post.mock.calls[1][1].keepExcessAsCredit).toBe(true);
    await screen.findByText(/K400 kept as credit/);
  });

  it('Go back records nothing further, and editing the amount drops the question', async () => {
    refuse();
    const { container } = start();
    fireEvent.submit(container.querySelector('form'));
    await screen.findByText(/Keep it as credit/);
    fireEvent.click(screen.getByText('Go back'));
    expect(screen.queryByText(/Keep it as credit/)).toBeNull();
    expect(axios.post).toHaveBeenCalledTimes(1);

    refuse();
    fireEvent.submit(container.querySelector('form'));
    await screen.findByText(/Keep it as credit/);
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0], { target: { value: '2400' } });
    expect(screen.queryByText(/Keep it as credit/)).toBeNull();
  });
});

describe('Future Savings and Pay Out Credit', () => {
  it('deposit sends the member, amount, purpose, month and arrival time, and confirms on screen', async () => {
    axios.post.mockResolvedValueOnce({ data: { balance: 1000 } });
    const { container } = render(<CreditModal open mode="deposit" onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    fireEvent.change(screen.getByLabelText('Amount (ZMW)'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('For month number (optional)'), { target: { value: '3' } });
    fireEvent.submit(container.querySelector('form'));
    await screen.findByText(/Credit balance K1,000/);
    expect(axios.post.mock.calls[0][0]).toMatch(/member-credit\/deposit$/);
    expect(axios.post.mock.calls[0][1]).toEqual(expect.objectContaining({ username: 'Bob Phiri', amount: 1000, purpose: 'future_savings', forMonth: 3 }));
  });

  it('payout chooses from members holding credit (including ones who left) and sends userId', async () => {
    axios.get.mockResolvedValue({ data: [{ userId: 'u1', name: 'Left Member', balance: 400 }, { userId: 'u2', name: 'Zero', balance: 0 }] });
    axios.post.mockResolvedValueOnce({ data: { balance: 0 } });
    const { container } = render(<CreditModal open mode="refund" onClose={() => {}} />);
    await screen.findByText('Left Member — K400');
    expect(screen.queryByText(/Zero/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'u1' } });
    fireEvent.change(screen.getByLabelText('Amount (ZMW)'), { target: { value: '400' } });
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1]).toEqual({ userId: 'u1', amount: 400, note: '' });
  });
});
