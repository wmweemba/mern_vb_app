import { buildLoanPayload, todayInput } from '../lib/loanPayload';

const form = { username: 'Bob Phiri', amount: '4000', interestRate: '15', startDate: '2026-11-10', duration: '2', notes: '' };
const build = (over = {}, extra = {}) => buildLoanPayload({
  form: { ...form, ...over }, kept: '', isRevolving: false, role: 'admin', today: '2026-11-27', ...extra,
});

describe('buildLoanPayload', () => {
  it('sends the names createLoan reads', () => {
    expect(build()).toEqual({ username: 'Bob Phiri', amount: '4000', interestRate: 15, duration: '2', createdAt: '2026-11-10' });
  });
  it('leaves a blank rate out, but keeps a typed 0', () => {
    expect(build({ interestRate: '' })).not.toHaveProperty('interestRate');
    expect(build({ interestRate: '0' }).interestRate).toBe(0);
  });
  it('sends no createdAt for a blank date, today, or a role that may not backdate', () => {
    expect(build({ startDate: '' })).not.toHaveProperty('createdAt');
    expect(build({ startDate: '2026-11-27' })).not.toHaveProperty('createdAt');
    expect(build({}, { role: 'loan_officer' })).not.toHaveProperty('createdAt');
    expect(build({}, { role: 'treasurer' }).createdAt).toBe('2026-11-10');
  });
  it('revolving: only member, amount and start date', () => {
    expect(build({}, { isRevolving: true, kept: '100' })).toEqual({ username: 'Bob Phiri', amount: '4000', createdAt: '2026-11-10' });
  });
  it('kept money is sent only above 0', () => {
    expect(build({}, { kept: '1500' }).retainedAmount).toBe(1500);
    expect(build({}, { kept: '0' })).not.toHaveProperty('retainedAmount');
  });
  it('today is written like a date input', () => {
    expect(todayInput(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
