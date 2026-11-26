import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import ManagePaymentModal from '../components/ui/ManagePaymentModal';

jest.mock('axios');
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../components/ui/MemberSelect', () => function MemberSelect({ value, onChange }) {
  return <input aria-label="Member" value={value} onChange={e => onChange(e.target.value)} />;
});

beforeEach(() => {
  axios.get.mockReset().mockResolvedValue({ data: [] });
  axios.post.mockReset().mockResolvedValue({ data: {} });
});

describe('ManagePaymentModal', () => {
  it('scrolls inside a screen-limited card', () => {
    const { container } = render(<ManagePaymentModal open onClose={() => {}} />);
    expect(container.querySelector('.max-h-\\[90vh\\].overflow-y-auto')).not.toBeNull();
  });

  it('loan payment: a day without a time blocks; clearing the field posts without receivedAt', async () => {
    const { container } = render(<ManagePaymentModal open onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Time the money arrived'), { target: { value: '' } });
    fireEvent.submit(container.querySelector('form'));
    expect(axios.post).not.toHaveBeenCalled();
    expect(screen.getByText(/Add the time the money arrived/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Clear'));
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const body = axios.post.mock.calls[0][1];
    expect(body.username).toBe('Bob Phiri');
    expect('receivedAt' in body).toBe(false);
  });

  it('typing a time is not undone by re-renders while the modal stays open', () => {
    const { rerender } = render(<ManagePaymentModal open onClose={() => {}} initialType="repayment" />);
    fireEvent.change(screen.getByLabelText('Time the money arrived'), { target: { value: '03:33' } });
    rerender(<ManagePaymentModal open onClose={() => {}} initialType="repayment" />);
    expect(screen.getByLabelText('Time the money arrived').value).toBe('03:33');
  });

  it('payout sends the member name and no arrival time', async () => {
    const { container } = render(<ManagePaymentModal open onClose={() => {}} initialType="payout" />);
    expect(screen.queryByText('When did the money arrive?')).toBeNull();
    fireEvent.change(screen.getByLabelText('Member'), { target: { value: 'Bob Phiri' } });
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '500' } });
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    expect(axios.post.mock.calls[0][0]).toMatch(/payments\/payout$/);
    expect(axios.post.mock.calls[0][1]).toEqual({ username: 'Bob Phiri', amount: 500, note: '' });
  });
});
