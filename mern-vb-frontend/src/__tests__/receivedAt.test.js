import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { nowLusakaInput, receivedAtPayload, defaultReceivedAtForDate, isoToLusakaInput } from '../lib/receivedAt';
import ReceivedAtField from '../components/ui/ReceivedAtField';
import { buildRulesPayload, formFromSettings, validateRulesForm } from '../lib/groupRules';

describe('nowLusakaInput', () => {
  it('formats Lusaka wall time (UTC+2) regardless of device timezone', () => {
    expect(nowLusakaInput(new Date('2026-11-14T03:24:00Z'))).toBe('2026-11-14T05:24');
    expect(nowLusakaInput(new Date('2026-11-13T21:59:00Z'))).toBe('2026-11-13T23:59');
    expect(nowLusakaInput(new Date('2026-11-13T22:00:00Z'))).toBe('2026-11-14T00:00');
  });
});

describe('receivedAtPayload', () => {
  it('sends only a complete value; skipped or half-filled sends nothing', () => {
    expect(receivedAtPayload('2026-11-14T05:24')).toEqual({ receivedAt: '2026-11-14T05:24' });
    expect(receivedAtPayload('')).toEqual({});
    expect(receivedAtPayload('2026-11-14T')).toEqual({});
  });
});

describe('defaultReceivedAtForDate', () => {
  const now = new Date('2026-11-20T10:00:00Z'); // 12:00 Lusaka, 20 Nov
  it('dated today defaults to now', () => {
    expect(defaultReceivedAtForDate('2026-11-20', '', now)).toBe('2026-11-20T12:00');
    expect(defaultReceivedAtForDate('2026-11-20', '2026-11-19T12:00', now)).toBe('2026-11-20T12:00');
  });
  it('a backdated entry keeps the date but leaves the time blank (never "now")', () => {
    expect(defaultReceivedAtForDate('2026-11-14', '2026-11-20T12:00', now)).toBe('2026-11-14T');
    expect(receivedAtPayload(defaultReceivedAtForDate('2026-11-14', '2026-11-20T12:00', now))).toEqual({});
  });
  it('keeps a time the officer already entered on that day, and does nothing without a date', () => {
    expect(defaultReceivedAtForDate('2026-11-14', '2026-11-14T05:24', now)).toBe('2026-11-14T05:24');
    expect(defaultReceivedAtForDate('', '2026-11-20T12:00', now)).toBe('2026-11-20T12:00');
  });
});

describe('isoToLusakaInput', () => {
  it('converts a stored instant to Lusaka wall time; blank when absent', () => {
    expect(isoToLusakaInput('2026-11-14T03:24:00.000Z')).toBe('2026-11-14T05:24');
    expect(isoToLusakaInput(undefined)).toBe('');
  });
});

describe('ReceivedAtField', () => {
  it('asks "When did the money arrive?", is skippable and reports changes', () => {
    const onChange = jest.fn();
    render(<ReceivedAtField value="2026-11-14T05:24" onChange={onChange} />);
    expect(screen.getByText('When did the money arrive?')).toBeInTheDocument();
    expect(screen.getByText(/Leave blank if you don't know/)).toBeInTheDocument();
    expect(screen.queryByText(/late payments/i)).toBeNull();
    const day = screen.getByLabelText('Day the money arrived');
    const time = screen.getByLabelText('Time the money arrived');
    expect(day.value).toBe('2026-11-14');
    expect(time.value).toBe('05:24');
    expect(day.required).toBe(false);
    fireEvent.change(time, { target: { value: '06:00' } });
    expect(onChange).toHaveBeenLastCalledWith('2026-11-14T06:00');
    fireEvent.click(screen.getByText('Clear'));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('a day without a time prompts for the time', () => {
    render(<ReceivedAtField value="2026-11-14T" onChange={() => {}} />);
    expect(screen.getByText(/Add the time/)).toBeInTheDocument();
  });
});

describe('group rules form mapping', () => {
  it('defaults for a legacy settings object match today\'s behaviour', () => {
    const f = formFromSettings({});
    expect(f.forcedBorrowing).toBe('none');
    expect(f.savingsInterest).toBe('flat_once');
    expect(f.arrearsInterest).toBe('schedule');
    expect(f.thresholdRoundingStep).toBe('1');
    expect(f.bands).toEqual([]);
    expect(f.penalty.enabled).toBe(false);
    expect(buildRulesPayload(f).penaltyRules).toEqual({
      enabled: false, meetingRule: null, paymentDeadline: null, nonPaymentCutoff: null,
      latePaymentFee: null, missedSavingsFine: null, missedInstalmentRate: null, endOfScheduleFine: null,
    });
  });

  it('open-ended top band is sent as null; penalty rules round-trip', () => {
    const f = formFromSettings({
      loanTermByAmount: [{ maxAmount: 2000, months: 1 }, { maxAmount: null, months: 4 }],
      penaltyRules: {
        enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
        nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
      },
    });
    const p = buildRulesPayload(f);
    expect(p.loanTermByAmount).toEqual([{ maxAmount: 2000, months: 1 }, { maxAmount: null, months: 4 }]);
    expect(p.penaltyRules).toEqual({
      enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
      nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
    });
  });
});

describe('penalty payload', () => {
  const filled = {
    enabled: true, meetingRule: { weekday: 6, nth: 2 }, paymentDeadline: { daysBeforeMeeting: 1, time: '23:59' },
    nonPaymentCutoff: { time: '14:00' }, latePaymentFee: 200, missedSavingsFine: 500, missedInstalmentRate: 15, endOfScheduleFine: 1000,
  };
  it('sends what is entered even when disabled, and null for cleared values', () => {
    const f = formFromSettings({ penaltyRules: filled });
    f.penalty.enabled = false;
    f.penalty.latePaymentFee = '';
    f.penalty.weekday = ''; f.penalty.nth = '';
    f.penalty.cutoffTime = '';
    const pr = buildRulesPayload(f).penaltyRules;
    expect(pr.enabled).toBe(false);
    expect(pr.latePaymentFee).toBeNull();
    expect(pr.meetingRule).toBeNull();
    expect(pr.nonPaymentCutoff).toBeNull();
    expect(pr.missedSavingsFine).toBe(500);
    expect(pr.paymentDeadline).toEqual({ daysBeforeMeeting: 1, time: '23:59' });
  });
  it('a half-filled pair is an error, not silently dropped', () => {
    const f = formFromSettings({ penaltyRules: filled });
    f.penalty.nth = '';
    expect(validateRulesForm(f)).toMatch(/Meeting day/);
    const g = formFromSettings({ penaltyRules: filled });
    g.penalty.deadlineTime = '';
    expect(validateRulesForm(g)).toMatch(/Payment deadline/);
    expect(validateRulesForm(formFromSettings({ penaltyRules: filled }))).toBeNull();
  });
});

