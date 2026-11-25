import { useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import MemberSelect from '../../components/ui/MemberSelect';
import ReceivedAtField from '../../components/ui/ReceivedAtField';
import CreditUseField from '../../components/credit/CreditUseField';
import { creditPayload } from '../../lib/memberCredit';
import { useAuth } from '../../store/auth';
import {
  nowLusakaInput, receivedAtPayload, defaultReceivedAtForDate, receivedAtIncomplete, RECEIVED_AT_INCOMPLETE_MESSAGE,
} from '../../lib/receivedAt';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

const AddSavingsForm = ({ onSuccess, formId = 'add-savings-form' }) => {
  const { user } = useAuth() || {};
  // The server only lets admin/treasurer back-date an entry, so every other role records
  // savings dated now: no Date field, and no date is sent.
  const canBackdate = ['admin', 'treasurer'].includes(user?.role);
  const [form, setForm] = useState({
    username: '',
    month: '',
    amount: '',
    date: '',
    notes: '',
  });
  const [receivedAt, setReceivedAt] = useState(() => nowLusakaInput());
  const [creditUse, setCreditUse] = useState('');
  const [creditRefresh, setCreditRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleChange = e => {
    const { name, value } = e.target;
    setForm({ ...form, [name]: value });
    // A backdated entry must not claim it arrived "now": move the arrival day to the
    // entry date and leave the time for the officer.
    if (name === 'date') setReceivedAt(r => defaultReceivedAtForDate(value, r));
  };

  const handleSubmit = async e => {
    e.preventDefault();
    setError('');
    if (receivedAtIncomplete(receivedAt)) {
      setError(RECEIVED_AT_INCOMPLETE_MESSAGE);
      return;
    }
    setLoading(true);
    try {
      const { date, ...rest } = form;
      await axios.post(`${API_BASE_URL}/savings`, { ...rest, ...(canBackdate && date ? { date } : {}), ...receivedAtPayload(receivedAt), ...creditPayload(creditUse) });
      setCreditUse('');
      setCreditRefresh(n => n + 1);
      setForm({ username: '', month: '', amount: '', date: '', notes: '' });
      setReceivedAt(nowLusakaInput());
      if (onSuccess) onSuccess();
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || 'Failed to add savings');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <p role="alert" className="sticky top-0 z-10 bg-status-overdue-bg border border-status-overdue-text/30 text-status-overdue-text text-sm rounded-md px-3 py-2">{error}</p>
      )}
      <div>
        <label className={labelCls}>Member</label>
        <MemberSelect
          value={form.username}
          onChange={val => setForm({ ...form, username: val })}
          placeholder="Search member name..."
        />
      </div>
      <div>
        <label className={labelCls}>Month Number</label>
        <input name="month" value={form.month} onChange={handleChange} type="number" min="1" placeholder="e.g. 1" className={inputCls} required />
      </div>
      <div>
        <label className={labelCls}>Amount (ZMW)</label>
        <input name="amount" value={form.amount} onChange={handleChange} type="number" min="0" placeholder="0.00" className={inputCls} required />
      </div>
      {canBackdate && (
        <div>
          <label className={labelCls}>Date</label>
          <input name="date" value={form.date} onChange={handleChange} type="date" className={inputCls} required />
        </div>
      )}
      <CreditUseField member={form.username ? { username: form.username } : null} kind="saving"
        total={form.amount} value={creditUse} onChange={setCreditUse} refreshKey={creditRefresh} />
      <ReceivedAtField id={`${formId}-received-at`} value={receivedAt} onChange={setReceivedAt} />
      <div>
        <label className={labelCls}>Notes (optional)</label>
        <textarea name="notes" value={form.notes} onChange={handleChange} placeholder="Any notes..." rows={3} maxLength={1000}
          className="w-full border border-border-default rounded-md px-3.5 py-3 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted resize-none" />
      </div>
      {loading && <p className="text-xs text-text-secondary">Saving...</p>}
    </form>
  );
};

export default AddSavingsForm;
