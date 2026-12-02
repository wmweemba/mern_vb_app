import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import axios from 'axios';
import PenaltyReview from '../pages/PenaltyReview';
import { exportPenaltyReview } from '../lib/export';
import { buildPenaltyExport, totalsOf, applyConfirmText, basisText } from '../lib/penaltyReview';

jest.mock('axios');
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }));
jest.mock('react-router-dom', () => ({ Navigate: () => <p>redirected</p> }));
jest.mock('../lib/utils', () => ({ API_BASE_URL: 'http://localhost:5000/api' }));
jest.mock('../lib/export', () => ({ exportPenaltyReview: jest.fn() }));
jest.mock('../store/auth', () => ({ useAuth: () => ({ user: { role: 'treasurer', groupName: 'Kamesha' } }) }));

const basis = { due: 1000, paidByDeadline: 0, paidByCutoff: 1000, lastArrival: '2026-11-14T07:00:00.000Z', timeUnknown: false };
const line = (id, extra = {}) => ({
  _id: id, username: 'Edna', kind: 'late_savings', basis, proposedAmount: 200, decision: 'pending', ...extra,
});
const review = (lines, extra = {}) => ({ _id: 'R1', status: 'draft', meetingDay: '2026-11-14', lines, ...extra });
const meetings = [
  { meetingDate: '2026-10-10', past: true, review: null },
  { meetingDate: '2026-11-14', past: true, review: { _id: 'R1', status: 'draft' } },
  { meetingDate: '2026-12-12', past: false, review: null },
];
const times = { cutoff: '2026-11-14T12:00:00.000Z' };

function serve(current) {
  axios.get.mockImplementation((url) => {
    if (url.endsWith('/meetings')) return Promise.resolve({ data: { cycleNumber: 2, meetings } });
    return Promise.resolve({ data: { review: current, times } });
  });
}

describe('Penalty review page', () => {
  beforeEach(() => { axios.get.mockReset(); axios.post.mockReset(); axios.patch.mockReset(); exportPenaltyReview.mockReset(); });

  it('shows the latest past meeting with its lines, and keeps Apply off while lines are pending', async () => {
    serve(review([
      line('a'),
      line('b', { username: 'Idah', kind: 'missed_instalment', installmentMonth: 1, proposedAmount: 1600, basis: { ...basis, due: 14666.67, paidByDeadline: 4000, paidByCutoff: 4000 } }),
      line('c', { username: 'Sampa', basis: { ...basis, timeUnknown: true } }),
    ]));
    render(<PenaltyReview />);
    expect(await screen.findByText('Edna')).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting').value).toBe('2026-11-14');
    expect(screen.getByText('Instalment not paid (month 1)')).toBeInTheDocument();
    expect(screen.getAllByText('Time unknown').length).toBeGreaterThan(0);
    expect(screen.getByText('Refresh review')).toBeInTheDocument();
    expect(screen.getByText('Apply penalties')).toBeDisabled();
    expect(screen.getByText('Approve all remaining')).not.toBeDisabled();
  });

  it('walks approve, edit and waive; reasons are required; Apply enables and confirms with count and total', async () => {
    const lines = [line('a'), line('b', { username: 'Idah', proposedAmount: 1600 }), line('c', { username: 'Sampa' })];
    serve(review(lines));
    render(<PenaltyReview />);
    await screen.findByText('Idah');

    axios.patch.mockResolvedValueOnce({ data: { review: review([{ ...lines[0], decision: 'approved', finalAmount: 200 }, lines[1], lines[2]]) } });
    fireEvent.click(screen.getAllByText('Approve')[0]);
    await screen.findAllByText('Approved');
    expect(axios.patch).toHaveBeenLastCalledWith(expect.stringMatching(/penalty-reviews\/R1\/lines\/a$/), { decision: 'approved' });

    // Waive needs a reason.
    fireEvent.click(screen.getAllByText('Waive')[1]);
    expect(screen.getByText('Save waiver')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for Idah'), { target: { value: 'Bank delay' } });
    axios.patch.mockResolvedValueOnce({ data: { review: review([{ ...lines[0], decision: 'approved', finalAmount: 200 }, { ...lines[1], decision: 'waived', finalAmount: 0, reason: 'Bank delay' }, lines[2]]) } });
    fireEvent.click(screen.getByText('Save waiver'));
    await screen.findByText('Waived');
    expect(axios.patch).toHaveBeenLastCalledWith(expect.stringMatching(/lines\/b$/), { decision: 'waived', reason: 'Bank delay' });

    // Edit needs an amount and a reason.
    fireEvent.click(screen.getAllByText('Edit')[2]);
    expect(screen.getByText('Save edit')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New amount for Sampa'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Reason for Sampa'), { target: { value: 'Agreed' } });
    const done = review([{ ...lines[0], decision: 'approved', finalAmount: 200 }, { ...lines[1], decision: 'waived', finalAmount: 0, reason: 'Bank delay' }, { ...lines[2], decision: 'edited', finalAmount: 100, reason: 'Agreed' }]);
    axios.patch.mockResolvedValueOnce({ data: { review: done } });
    fireEvent.click(screen.getByText('Save edit'));
    await waitFor(() => expect(screen.getByText('Apply penalties')).not.toBeDisabled());
    expect(axios.patch).toHaveBeenLastCalledWith(expect.stringMatching(/lines\/c$/), { decision: 'edited', reason: 'Agreed', amount: 100 });

    fireEvent.click(screen.getByText('Apply penalties'));
    expect(screen.getByText('Create 2 unpaid fines totalling K300? This cannot be undone.')).toBeInTheDocument();
    axios.post.mockResolvedValueOnce({ data: { review: { ...done, status: 'applied', appliedAt: '2026-11-21T10:00:00Z' }, message: '2 fines created, K300 in total' } });
    serve({ ...done, status: 'applied', appliedAt: '2026-11-21T10:00:00Z', appliedByName: 'Tina' });
    fireEvent.click(within(screen.getByRole('alertdialog')).getByText('Apply'));
    await screen.findByText(/Applied by Tina/);
    expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/penalty-reviews\/R1\/apply$/));
    expect(screen.queryByText('Apply penalties')).toBeNull();
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('approves all remaining only after a confirm', async () => {
    const lines = [line('a'), line('b', { username: 'Idah' })];
    serve(review(lines));
    render(<PenaltyReview />);
    await screen.findByText('Idah');
    fireEvent.click(screen.getByText('Approve all remaining'));
    expect(axios.patch).not.toHaveBeenCalled();
    axios.patch.mockResolvedValue({ data: { review: review(lines.map(l => ({ ...l, decision: 'approved', finalAmount: 200 }))) } });
    fireEvent.click(screen.getByText('Approve all'));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledTimes(2));
  });

  it('runs a review for a meeting that has none', async () => {
    axios.get.mockImplementation((url) => (url.endsWith('/meetings')
      ? Promise.resolve({ data: { cycleNumber: 2, meetings: meetings.map(m => ({ ...m, review: null })) } })
      : Promise.resolve({ data: { review: review([line('a')]), times } })));
    axios.post.mockResolvedValue({ data: { review: review([line('a')]) } });
    render(<PenaltyReview />);
    fireEvent.click(await screen.findByText('Run review'));
    await screen.findByText('Edna');
    expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/penalty-reviews\/run$/), { meetingDate: '2026-11-14' });
  });

  it('exports the list to Excel and PDF through lib/export', async () => {
    serve(review([line('a', { decision: 'approved', finalAmount: 200 })]));
    render(<PenaltyReview />);
    await screen.findByText('Edna');
    fireEvent.click(screen.getByText('Export Excel'));
    fireEvent.click(screen.getByText('Export PDF'));
    expect(exportPenaltyReview.mock.calls.map(c => c[0].format)).toEqual(['excel', 'pdf']);
    const arg = exportPenaltyReview.mock.calls[0][0];
    expect(arg.rows[0]).toMatchObject({ member: 'Edna', penalty: 'Late savings', proposed: 200, amount: 200 });
    expect(arg.rows[1]).toMatchObject({ member: 'Total', proposed: 200, amount: 200 });
  });

  it('redirects when the group has not turned penalty rules on', async () => {
    axios.get.mockRejectedValue({ response: { status: 404 } });
    render(<PenaltyReview />);
    expect(await screen.findByText('redirected')).toBeInTheDocument();
  });
});

describe('penalty review helpers', () => {
  it('totals, confirm text and export rows', () => {
    const lines = [line('a', { decision: 'approved', finalAmount: 200 }), line('b', { decision: 'waived', finalAmount: 0 }), line('c', { decision: 'edited', finalAmount: 0 })];
    expect(totalsOf(lines)).toMatchObject({ final: 200, fines: 1, pending: 0, proposed: 600 });
    expect(applyConfirmText(lines)).toBe('Create 1 unpaid fine totalling K200? This cannot be undone.');
    expect(basisText(lines[0], '14:00')).toBe('Due K1,000 · on time K0 · by 14:00 K1,000');
    expect(buildPenaltyExport({ lines }, '14:00').rows.at(-1)).toMatchObject({ member: 'Total', amount: 200 });
  });
});
