import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { nowLusakaInput, receivedAtPayload } from '../lib/receivedAt';
import ReceivedAtField from '../components/ui/ReceivedAtField';
import { buildRulesPayload, formFromSettings } from '../lib/groupRules';

describe('nowLusakaInput', () => {
  it('formats Lusaka wall time (UTC+2) regardless of device timezone', () => {
    expect(nowLusakaInput(new Date('2026-11-14T03:24:00Z'))).toBe('2026-11-14T05:24');
    expect(nowLusakaInput(new Date('2026-11-13T21:59:00Z'))).toBe('2026-11-13T23:59');
    expect(nowLusakaInput(new Date('2026-11-13T22:00:00Z'))).toBe('2026-11-14T00:00');
  });
});

describe('receivedAtPayload', () => {
  it('sends the picker value as-is and omits empty', () => {
    expect(receivedAtPayload('2026-11-14T05:24')).toEqual({ receivedAt: '2026-11-14T05:24' });
    expect(receivedAtPayload('')).toEqual({});
  });
});

describe('ReceivedAtField', () => {
  it('asks "When did the money arrive?", shows the value and reports changes', () => {
    const onChange = jest.fn();
    render(<ReceivedAtField value="2026-11-14T05:24" onChange={onChange} />);
    const input = screen.getByLabelText('When did the money arrive?');
    expect(input.type).toBe('datetime-local');
    expect(input.value).toBe('2026-11-14T05:24');
    expect(input.max).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    fireEvent.change(input, { target: { value: '2026-11-14T06:00' } });
    expect(onChange).toHaveBeenCalledWith('2026-11-14T06:00');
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
    expect(buildRulesPayload(f).penaltyRules).toEqual({ enabled: false });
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
