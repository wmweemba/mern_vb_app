import { useState, useEffect } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import MemberSelect from '../../components/ui/MemberSelect';
import { useAuth } from '../../store/auth';
import { canUseCredit, keptSplitText } from '../../lib/memberCredit';
import { BACKDATE_ROLES, buildLoanPayload } from '../../lib/loanPayload';
import { durationAfterAmount } from '../../lib/loanTerm';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

const AddLoanForm = ({ onSuccess, formId = 'add-loan-form' }) => {
  const [form, setForm] = useState({
    username: '',
    amount: '',
    interestRate: '',
    startDate: '',
    duration: '',
    notes: '',
  });
  const [kept, setKept] = useState('');
  const { user } = useAuth() || {};
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(null);
  // True once the officer has typed a duration: the term table never overwrites it.
  const [durationTouched, setDurationTouched] = useState(false);

  // A revolving group has no term and no fixed schedule, so interest rate and
  // duration are meaningless on this form — the rate lives in group settings and
  // accrues monthly on the outstanding balance. Detected from the group's policy
  // rather than from existing loans, because the first loan in a new group has to
  // get this right too.
  useEffect(() => {
    axios.get(`${API_BASE_URL}/group-settings`)
      .then(res => setSettings(res.data))
      .catch(() => setSettings(null));
  }, []);

  const isRevolving = settings?.policies?.loanAccrual === 'revolving_monthly';
  const revolvingRate = settings?.interestRate;

  const bands = settings?.loanTermByAmount || [];
  const handleChange = e => {
    const { name, value } = e.target;
    if (name === 'amount') {
      setForm({ ...form, amount: value, duration: durationAfterAmount({ amount: value, bands, current: form.duration, touched: durationTouched }) });
    } else if (name === 'duration') {
      setDurationTouched(value !== '');
      setForm({ ...form, duration: value });
    } else {
      setForm({ ...form, [name]: value });
    }
  };

  const handleSubmit = async e => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const payload = buildLoanPayload({ form, kept, isRevolving, role: user?.role });
      await axios.post(`${API_BASE_URL}/loans`, payload);
      setForm({ username: '', amount: '', interestRate: '', startDate: '', duration: '', notes: '' });
      setKept('');
      setDurationTouched(false);
      if (onSuccess) onSuccess();
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to add loan');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className={labelCls}>Member</label>
        <MemberSelect
          value={form.username}
          onChange={val => setForm({ ...form, username: val })}
          placeholder="Search member name..."
        />
      </div>
      <div>
        <label className={labelCls}>Amount (ZMW)</label>
        <input name="amount" value={form.amount} onChange={handleChange} type="number" min="0" placeholder="0.00" className={inputCls} required />
      </div>
      {!isRevolving && canUseCredit(user?.role) && (
        <div>
          <label htmlFor="loan-kept" className={labelCls}>Keep in bank (ZMW)</label>
          <input id="loan-kept" type="number" min="0" step="0.01" max={form.amount || undefined} value={kept}
            onChange={(e) => setKept(e.target.value)} placeholder="0.00" className={inputCls} />
          {Number(kept) > 0 && <p className="text-xs text-text-secondary mt-1">{keptSplitText(form.amount, kept)}</p>}
        </div>
      )}
      {!isRevolving && (
        <div>
          <label htmlFor="loan-rate" className={labelCls}>Interest Rate (%)</label>
          <input id="loan-rate" name="interestRate" value={form.interestRate} onChange={handleChange} type="number" min="0" step="0.01"
            placeholder={settings?.interestRate !== undefined ? `Group rate: ${settings.interestRate}` : 'Group rate'} className={inputCls} />
          <p className="text-xs text-text-secondary mt-1">Leave blank to use the group rate.</p>
        </div>
      )}
      {BACKDATE_ROLES.includes(user?.role) && (
        <div>
          <label htmlFor="loan-start" className={labelCls}>Start Date</label>
          <input id="loan-start" name="startDate" value={form.startDate} onChange={handleChange} type="date" className={inputCls} />
          <p className="text-xs text-text-secondary mt-1">Leave blank for today.</p>
        </div>
      )}
      {!isRevolving && (
        <div>
          <label className={labelCls}>Duration (months)</label>
          <input name="duration" value={form.duration} onChange={handleChange} type="number" min="1" placeholder="e.g. 6" className={inputCls} required />
          {bands.length > 0 && !durationTouched && form.duration !== '' && (
            <p className="text-xs text-text-secondary mt-1">From the group's loan term table</p>
          )}
        </div>
      )}
      {isRevolving && (
        <p className="text-xs text-text-secondary leading-relaxed">
          Revolving credit line{revolvingRate ? ` — interest accrues at ${revolvingRate}% per month` : ' — interest accrues monthly'} on the outstanding balance, with no fixed term.
          If this member already has an open loan, this amount tops it up instead of creating a second one.
        </p>
      )}
      <div>
        <label className={labelCls}>Notes (optional)</label>
        <textarea name="notes" value={form.notes} onChange={handleChange} placeholder="Any notes..." rows={3}
          className="w-full border border-border-default rounded-md px-3.5 py-3 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted resize-none" />
      </div>
      {error && <p className="text-xs text-status-overdue-text">{error}</p>}
      {loading && <p className="text-xs text-text-secondary">Saving...</p>}
    </form>
  );
};

export default AddLoanForm;
