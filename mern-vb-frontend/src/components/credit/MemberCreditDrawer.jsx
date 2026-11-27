import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import SlideoverDrawer from '../ui/SlideoverDrawer';
import { useAuth } from '../../store/auth';
import { canUseCredit, reversibleRowIds, creditRowLabel, formatK } from '../../lib/memberCredit';

// A member's credit balance and history. `own` shows the signed-in member's credit.
export default function MemberCreditDrawer({ open, onClose, userId, own = false, name, onChanged }) {
  const { user } = useAuth() || {};
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reversing, setReversing] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!own && !userId) return;
    axios.get(`${API_BASE_URL}/member-credit/${own ? 'me' : userId}`)
      .then(res => setData(res.data))
      .catch(err => setError(err.response?.data?.error || 'Failed to load credit'));
  }, [own, userId]);

  useEffect(() => {
    setData(null); setError(''); setReversing(null); setReason('');
    if (open) load();
  }, [open, load]);

  const confirmReverse = async () => {
    setBusy(true);
    setError('');
    try {
      await axios.post(`${API_BASE_URL}/member-credit/${reversing._id}/reverse`, { cancelReason: reason });
      setReversing(null); setReason('');
      load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to reverse the entry');
    } finally {
      setBusy(false);
    }
  };

  const reversible = reversibleRowIds(data?.history);

  return (
    <SlideoverDrawer open={open} onClose={onClose} title={name ? `Credit — ${name}` : 'Your Credit'}>
      {error && <p role="alert" className="text-sm text-status-overdue-text mb-3">{error}</p>}
      {!data && !error && <p className="text-sm text-text-secondary">Loading…</p>}
      {data && (
        <>
          <p className="text-xs font-medium uppercase tracking-widest text-text-secondary">Balance</p>
          <p className="text-2xl font-bold text-text-primary mb-4">{formatK(data.balance)}</p>
          {data.retained?.length > 0 && (
            <div className="mb-4">
              <p className="text-xs font-medium uppercase tracking-widest text-text-secondary">Loan money kept in bank</p>
              {data.retained.map(r => (
                <p key={r.loanId} className="text-sm text-text-primary mt-1">
                  <span className="font-bold">{formatK(r.balance)}</span> kept for loan of {formatK(r.loanAmount)}
                </p>
              ))}
            </div>
          )}
          {data.history.length === 0 && <p className="text-sm text-text-secondary">No credit history.</p>}
          <ul className="divide-y divide-border-default">
            {data.history.map(row => (
              <li key={row._id} className="py-3">
                <div className="flex justify-between gap-3">
                  <span className="text-sm font-medium text-text-primary">{creditRowLabel(row)}</span>
                  <span className={`text-sm font-semibold ${row.amount < 0 ? 'text-status-overdue-text' : 'text-amount-positive'}`}>
                    {row.amount < 0 ? '−' : '+'}{formatK(Math.abs(row.amount))}
                  </span>
                </div>
                <p className="text-xs text-text-secondary">
                  {new Date(row.createdAt).toLocaleDateString()}
                  {row.forMonth ? ` · Month ${row.forMonth}` : ''}
                  {row.note ? ` · ${row.note}` : ''}
                </p>
                {canUseCredit(user?.role) && reversible.has(String(row._id)) && reversing?._id !== row._id && (
                  <button type="button" onClick={() => { setReversing(row); setReason(''); setError(''); }}
                    className="mt-1 text-xs font-medium text-status-overdue-text underline">Reverse</button>
                )}
                {reversing?._id === row._id && (
                  <div className="mt-2">
                    <p className="text-sm text-text-primary mb-1">Reverse {formatK(row.amount)}? The bank balance goes down by the same amount.</p>
                    <label htmlFor="credit-reverse-reason" className="block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1">Reason</label>
                    <input id="credit-reverse-reason" value={reason} onChange={(e) => setReason(e.target.value)}
                      className="h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none" />
                    <div className="flex justify-end gap-3 mt-2">
                      <button type="button" onClick={() => setReversing(null)} className="border border-border-default text-text-primary rounded-full px-4 py-2 text-sm font-medium">Cancel</button>
                      <button type="button" disabled={busy || !reason.trim()} onClick={confirmReverse}
                        className="bg-status-overdue-bg border border-status-overdue-text text-status-overdue-text rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-50">
                        {busy ? 'Reversing…' : 'Confirm Reversal'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </SlideoverDrawer>
  );
}
