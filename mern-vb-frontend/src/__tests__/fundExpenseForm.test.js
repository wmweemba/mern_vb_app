import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import RecordSocialFundExpenseForm from '../features/contributions/RecordSocialFundExpenseForm';

jest.mock('axios');
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../components/ui/MemberSelect', () => () => null);

beforeEach(() => {
  axios.get.mockReset().mockResolvedValue({ data: [{ _id: 'f1', name: 'Social Fund' }] });
  axios.post.mockReset().mockResolvedValue({});
});

const submitWith = async (date) => {
  const { container } = render(<RecordSocialFundExpenseForm />);
  await waitFor(() => expect(axios.get).toHaveBeenCalled());
  fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '300' } });
  fireEvent.change(screen.getByPlaceholderText(/What was bought/), { target: { value: 'Funeral grant' } });
  if (date) fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: date } });
  fireEvent.submit(container.querySelector('form'));
  await waitFor(() => expect(axios.post).toHaveBeenCalled());
  return axios.post.mock.calls[0][1];
};

describe('RecordSocialFundExpenseForm', () => {
  it('sends the chosen date', async () => {
    expect((await submitWith('2026-12-10')).date).toBe('2026-12-10');
  });

  it('sends no date when left blank', async () => {
    expect('date' in (await submitWith())).toBe(false);
  });
});
