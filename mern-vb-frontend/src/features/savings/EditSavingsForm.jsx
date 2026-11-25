import React, { useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import { useAuth } from '../../store/auth';
import ReceivedAtField from '../../components/ui/ReceivedAtField';
import {
  isoToLusakaInput, isCompleteReceivedAt, receivedAtIncomplete, RECEIVED_AT_INCOMPLETE_MESSAGE,
} from '../../lib/receivedAt';

// UI_SPEC §6.7 buttons (pill primary / ghost) and §6.8 inputs (48px, label above).
const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted disabled:bg-surface-page disabled:text-text-secondary';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

// The member cannot be changed (the original transaction stays with them): to move an
// entry, reverse it and record it again for the right member.
const EditSavingsForm = ({ saving, onSuccess, onCancel }) => {
  const { user } = useAuth() || {};
  // Only admin/treasurer may change an entry's date; others see it read-only.
  const canChangeDate = ['admin', 'treasurer'].includes(user?.role);
  const [form, setForm] = useState({
    username: saving.userId?.name || '',
    month: saving.month,
    amount: saving.amount,
    date: saving.date ? new Date(saving.date).toISOString().split('T')[0] : '',
    notes: saving.notes || '',
  });
  const initialReceivedAt = isoToLusakaInput(saving.receivedAt);
  const [receivedAt, setReceivedAt] = useState(initialReceivedAt);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleChange = e => {
    setForm({ ...form, [e.target.name]: e.target.value });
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
      const payload = { ...form };
      // Only send the arrival time when it was changed; cleared means remove it (null).
      if (receivedAt !== initialReceivedAt) {
        payload.receivedAt = isCompleteReceivedAt(receivedAt) ? receivedAt : null;
      }
      await axios.put(`${API_BASE_URL}/savings/${saving._id}`, payload);
      if (onSuccess) onSuccess();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update savings');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="edit-saving-member" className={labelCls}>Member</label>
        <input id="edit-saving-member" value={form.username} className={inputCls} disabled readOnly />
        <p className="text-xs text-text-muted mt-1">To change the member, reverse this entry and record it again.</p>
      </div>
      <div>
        <label htmlFor="edit-saving-month" className={labelCls}>Month Number</label>
        <input id="edit-saving-month" name="month" value={form.month} onChange={handleChange} type="number" min="1" step="1" className={inputCls} required />
      </div>
      <div>
        <label htmlFor="edit-saving-amount" className={labelCls}>Amount (ZMW)</label>
        <input id="edit-saving-amount" name="amount" value={form.amount} onChange={handleChange} type="number" min="0" step="any" className={inputCls} required />
      </div>
      <div>
        <label htmlFor="edit-saving-date" className={labelCls}>Date</label>
        <input id="edit-saving-date" name="date" value={form.date} onChange={handleChange} type="date" className={inputCls} disabled={!canChangeDate} required />
      </div>
      <ReceivedAtField id="edit-savings-received-at" value={receivedAt} onChange={setReceivedAt} />
      <div>
        <label htmlFor="edit-saving-notes" className={labelCls}>Notes (optional)</label>
        <textarea id="edit-saving-notes" name="notes" value={form.notes} onChange={handleChange} placeholder="Any notes..." rows={3} maxLength={1000}
          className="w-full border border-border-default rounded-md px-3.5 py-3 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted resize-none" />
      </div>
      <div className="pt-1">
        {error && <p role="alert" className="text-sm text-status-overdue-text mb-3">{error}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onCancel}
            className="flex-1 border border-border-default text-text-primary rounded-full px-5 py-2.5 text-sm font-medium hover:bg-surface-page transition-colors">
            Cancel
          </button>
          <button type="submit" disabled={loading}
            className="flex-1 bg-brand-primary hover:bg-brand-hover text-white rounded-full px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60">
            {loading ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </form>
  );
};

export default EditSavingsForm;
