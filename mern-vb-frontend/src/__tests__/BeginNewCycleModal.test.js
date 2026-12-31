import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import axios from 'axios';
import { toast } from 'sonner';
import BeginNewCycleModal from '../components/ui/BeginNewCycleModal';

jest.mock('axios');
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('../lib/utils', () => ({
  API_BASE_URL: 'http://localhost:5000/api',
  cn: (...classes) => classes.filter(Boolean).join(' '),
}));

const CHECKBOX = /These stay in the old cycle/;
const SAVINGS = { type: 'saving', count: 2, total: 500 };

const previewData = (date, laterEntries = []) => ({
  data: { startDate: `${date}T00:00:00.000Z`, endDate: '2027-06-01T00:00:00.000Z', laterEntries },
});

const mockPreview = (laterEntries = []) => {
  axios.get.mockImplementation((url, { params }) => Promise.resolve(previewData(params.startDate, laterEntries)));
};

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderModal() {
  const onClose = jest.fn();
  const onSuccess = jest.fn();
  const element = (isOpen) => <BeginNewCycleModal isOpen={isOpen} onClose={onClose} onSuccess={onSuccess} />;
  const view = render(element(true));
  await flush();
  return { onClose, onSuccess, setOpen: (isOpen) => view.rerender(element(isOpen)), ...view };
}

const dateInput = () => screen.getByLabelText('New cycle start date');
const submit = () => screen.getByRole('button', { name: 'Begin New Cycle' });

async function chooseDate(value) {
  fireEvent.change(dateInput(), { target: { value } });
  await flush();
}

async function clickSubmit() {
  fireEvent.click(submit());
  await flush();
}

beforeEach(() => {
  jest.resetAllMocks();
  // 23:00 UTC on the 30th is already the 31st in Lusaka.
  jest.useFakeTimers().setSystemTime(new Date('2026-12-30T23:00:00Z'));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('BeginNewCycleModal', () => {
  it('defaults the date and max to today in Lusaka, recomputed on each open', async () => {
    mockPreview();
    const { setOpen } = await renderModal();

    expect(dateInput()).toHaveValue('2026-12-31');
    expect(dateInput()).toHaveAttribute('max', '2026-12-31');

    setOpen(false);
    jest.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    setOpen(true);
    await flush();

    expect(dateInput()).toHaveValue('2027-01-01');
  });

  it('shows the cycle dates and sends the chosen date with no confirmation when nothing is later', async () => {
    mockPreview();
    axios.post.mockResolvedValue({ data: { cycleNumber: 3 } });
    await renderModal();
    await chooseDate('2026-12-01');

    expect(screen.getByText('1 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('1 Jun 2027')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    await clickSubmit();

    expect(axios.post.mock.calls[0][1]).toEqual({ startDate: '2026-12-01', confirmLaterEntries: false });
  });

  it('is disabled until the preview arrives', async () => {
    axios.get.mockReturnValue(new Promise(() => {}));
    await renderModal();

    expect(submit()).toBeDisabled();
  });

  it('shows the 400 message and stays disabled', async () => {
    axios.get.mockRejectedValue({ response: { status: 400, data: { error: 'Start date is too early' } } });
    await renderModal();

    expect(screen.getByRole('alert')).toHaveTextContent('Start date is too early');
    expect(submit()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers a retry when the preview fails without a message', async () => {
    axios.get.mockRejectedValueOnce(new Error('Network Error'));
    await renderModal();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not check this date.');

    mockPreview();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it('requires the checkbox when later entries exist and sends the confirmation', async () => {
    mockPreview([SAVINGS, { type: 'fund_debit', count: 1, total: -50 }]);
    axios.post.mockResolvedValue({ data: { cycleNumber: 3 } });
    await renderModal();

    expect(screen.getByText(/Savings: 2 entries, K500/)).toBeInTheDocument();
    expect(screen.getByText(/Fund money out: 1 entry, -K50/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: CHECKBOX }));
    await clickSubmit();

    expect(axios.post.mock.calls[0][1]).toEqual({ startDate: '2026-12-31', confirmLaterEntries: true });
  });

  it('clears the tick when the date changes', async () => {
    mockPreview([SAVINGS]);
    await renderModal();
    fireEvent.click(screen.getByRole('checkbox'));

    await chooseDate('2026-12-01');

    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(submit()).toBeDisabled();
  });

  it('ignores a stale preview response', async () => {
    const resolvers = {};
    axios.get.mockImplementation((url, { params }) => new Promise((resolve) => {
      resolvers[params.startDate] = resolve;
    }));
    await renderModal();
    await chooseDate('2026-12-01');

    await act(async () => resolvers['2026-12-01'](previewData('2026-12-01')));
    await act(async () => resolvers['2026-12-31'](previewData('2026-12-31', [SAVINGS])));

    expect(screen.getByText('1 Dec 2026')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it('shows the list from a 409 on submit with the tick cleared', async () => {
    mockPreview([SAVINGS]);
    axios.post.mockRejectedValue({
      response: {
        status: 409,
        data: { error: 'Confirm to continue.', laterEntries: [SAVINGS, { type: 'loan', count: 1, total: 1000 }] },
      },
    });
    await renderModal();
    fireEvent.click(screen.getByRole('checkbox'));
    await clickSubmit();

    expect(screen.getByText(/Loans: 1 entry, K1,000/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(submit()).toBeDisabled();
    expect(toast.error).toHaveBeenCalledWith('Confirm to continue.');
  });

  it('resets after closing and reopening', async () => {
    mockPreview([SAVINGS]);
    const { onClose, setOpen } = await renderModal();
    await chooseDate('2026-12-01');
    fireEvent.click(screen.getByRole('checkbox'));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    setOpen(false);
    setOpen(true);
    await flush();

    expect(dateInput()).toHaveValue('2026-12-31');
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('cannot be closed while processing', async () => {
    mockPreview();
    axios.post.mockReturnValue(new Promise(() => {}));
    const { onClose } = await renderModal();
    await clickSubmit();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('calls onClose and onSuccess once when Close is used after success', async () => {
    mockPreview();
    axios.post.mockResolvedValue({ data: { cycleNumber: 3 } });
    const { onClose, onSuccess } = await renderModal();
    await clickSubmit();

    // The footer button and the corner X share the name; the footer one comes first.
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    act(() => jest.advanceTimersByTime(5000));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('closes itself after 3 seconds, and not after unmounting', async () => {
    mockPreview();
    axios.post.mockResolvedValue({ data: { cycleNumber: 3 } });
    const first = await renderModal();
    await clickSubmit();
    act(() => jest.advanceTimersByTime(3000));
    expect(first.onClose).toHaveBeenCalledTimes(1);
    expect(first.onSuccess).toHaveBeenCalledTimes(1);
    first.unmount();

    const second = await renderModal();
    await clickSubmit();
    second.unmount();
    act(() => jest.advanceTimersByTime(3000));
    expect(second.onSuccess).not.toHaveBeenCalled();
  });
});
