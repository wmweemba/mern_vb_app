import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import AddSavingsForm from '../features/savings/AddSavingsForm';
import EditSavingsForm from '../features/savings/EditSavingsForm';

jest.mock('axios');
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../components/ui/MemberSelect', () => function MemberSelect({ value, onChange }) {
  return <input aria-label="Member" value={value} onChange={e => onChange(e.target.value)} />;
});
let mockRole = 'admin';
jest.mock('../store/auth', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));

const submit = (container) => fireEvent.submit(container.querySelector('form'));
const fillAdd = () => {
  fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
  fireEvent.change(screen.getByPlaceholderText('e.g. 1'), { target: { value: '5' } });
  fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '1000' } });
};

beforeEach(() => { axios.get.mockReset().mockResolvedValue({ data: { balance: 0 } }); axios.post.mockReset().mockResolvedValue({}); axios.put.mockReset().mockResolvedValue({}); mockRole = 'admin'; });

describe('AddSavingsForm', () => {
  it('loan officer: no Date field, and no date is sent', async () => {
    mockRole = 'loan_officer';
    const { container } = render(<AddSavingsForm />);
    expect(container.querySelector('input[name="date"]')).toBeNull();
    fillAdd();
    submit(container);
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const body = axios.post.mock.calls[0][1];
    expect('date' in body).toBe(false);
    expect(body.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/); // defaults to now (dated today)
  });

  it('admin, backdated: day-without-time is blocked with a visible message; clearing it posts without receivedAt', async () => {
    const { container } = render(<AddSavingsForm />);
    fillAdd();
    fireEvent.change(container.querySelector('input[name="date"]'), { target: { name: 'date', value: '2020-01-15' } });
    expect(screen.getByLabelText('Day the money arrived').value).toBe('2020-01-15');
    expect(screen.getByLabelText('Time the money arrived').value).toBe('');
    submit(container);
    expect(axios.post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Add the time the money arrived/);

    fireEvent.click(screen.getByText('Clear'));
    submit(container);
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const body = axios.post.mock.calls[0][1];
    expect(body.date).toBe('2020-01-15');
    expect('receivedAt' in body).toBe(false);
  });

  it('admin, backdated with a time entered: sends that day and time', async () => {
    const { container } = render(<AddSavingsForm />);
    fillAdd();
    fireEvent.change(container.querySelector('input[name="date"]'), { target: { name: 'date', value: '2020-01-15' } });
    fireEvent.change(screen.getByLabelText('Time the money arrived'), { target: { value: '05:24' } });
    submit(container);
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][1].receivedAt).toBe('2020-01-15T05:24');
  });
});

describe('EditSavingsForm', () => {
  const saving = (extra = {}) => ({
    _id: 's1', userId: { name: 'Bob Phiri' }, month: 5, amount: 1000, date: '2026-11-10T00:00:00.000Z', ...extra,
  });

  it('member is read-only; shows labels and no second heading', () => {
    const { container } = render(<EditSavingsForm saving={saving()} onSuccess={() => {}} onCancel={() => {}} />);
    const member = screen.getByLabelText('Member');
    expect(member.disabled).toBe(true);
    expect(member.value).toBe('Bob Phiri');
    expect(screen.getByLabelText('Amount (ZMW)')).toBeInTheDocument();
    expect(container.querySelector('h2')).toBeNull();
  });

  it('untouched arrival time is not sent; cleared sends null; changed sends the new value', async () => {
    const withTime = saving({ receivedAt: '2026-11-10T03:24:00.000Z' });
    const { container, unmount } = render(<EditSavingsForm saving={withTime} onSuccess={() => {}} onCancel={() => {}} />);
    submit(container);
    await waitFor(() => expect(axios.put).toHaveBeenCalledTimes(1));
    expect('receivedAt' in axios.put.mock.calls[0][1]).toBe(false);
    unmount();

    const r2 = render(<EditSavingsForm saving={withTime} onSuccess={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByText('Clear'));
    submit(r2.container);
    await waitFor(() => expect(axios.put).toHaveBeenCalledTimes(2));
    expect(axios.put.mock.calls[1][1].receivedAt).toBeNull();
    r2.unmount();

    const r3 = render(<EditSavingsForm saving={withTime} onSuccess={() => {}} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText('Time the money arrived'), { target: { value: '06:10' } });
    submit(r3.container);
    await waitFor(() => expect(axios.put).toHaveBeenCalledTimes(3));
    expect(axios.put.mock.calls[2][1].receivedAt).toBe('2026-11-10T06:10');
  });

  it('a day without a time blocks, with the error beside the buttons', () => {
    const { container } = render(<EditSavingsForm saving={saving()} onSuccess={() => {}} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText('Day the money arrived'), { target: { value: '2026-11-10' } });
    submit(container);
    expect(axios.put).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Add the time/);
  });

  it('the server error is shown', async () => {
    axios.put.mockRejectedValueOnce({ response: { data: { error: 'Amount must be a number above 0' } } });
    const { container } = render(<EditSavingsForm saving={saving()} onSuccess={() => {}} onCancel={() => {}} />);
    submit(container);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Amount must be a number above 0'));
  });
});
