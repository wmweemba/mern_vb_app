import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';

jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('axios', () => ({
  get: jest.fn(),
  interceptors: { request: { use: jest.fn(), eject: jest.fn() }, response: { use: jest.fn(), eject: jest.fn() } },
}));
const mockGetToken = jest.fn();
jest.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({ getToken: mockGetToken, isSignedIn: true, isLoaded: true }),
  useUser: () => ({ user: null }),
}));

import { AuthProvider } from '../store/auth';
import RoleRoute from '../components/RoleRoute';

const renderRoute = () => render(
  <MemoryRouter>
    <AuthProvider>
      <RoleRoute roles={['admin']}><p>Members page</p></RoleRoute>
    </AuthProvider>
  </MemoryRouter>
);

beforeEach(() => {
  axios.get.mockReset();
  mockGetToken.mockReset().mockResolvedValue('token');
});

test('a failed account request shows an error, and Try again loads the page', async () => {
  axios.get.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ data: { role: 'admin' } });
  renderRoute();
  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(screen.queryByText('Members page')).not.toBeInTheDocument();
  await userEvent.click(retry);
  expect(await screen.findByText('Members page')).toBeInTheDocument();
  expect(axios.get.mock.calls[0][1].timeout).toBeGreaterThan(0);
});

test('a token that cannot be fetched shows the error too', async () => {
  mockGetToken.mockRejectedValue(new Error('offline'));
  renderRoute();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
});

test('a user with no group is not shown the error', async () => {
  axios.get.mockRejectedValue({ response: { data: { code: 'NO_GROUP' } } });
  renderRoute();
  await waitFor(() => expect(axios.get).toHaveBeenCalled());
  await act(async () => {});
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
