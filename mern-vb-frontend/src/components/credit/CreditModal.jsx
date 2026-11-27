import { useEffect, useState } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import { API_BASE_URL } from '../../lib/utils';
import MemberSelect from '../ui/MemberSelect';
import Select from '../ui/Select';
import ReceivedAtField from '../ui/ReceivedAtField';
import {
  nowLusakaInput, receivedAtPayload, receivedAtIncomplete, RECEIVED_AT_INCOMPLETE_MESSAGE,
} from '../../lib/receivedAt';
import { formatK, RETAINED } from '../../lib/memberCredit';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

const TITLES = { deposit: 'Future Savings', refund: 'Pay Out Credit', refund_kept: 'Pay Out Kept Money' };

// One row per thing that can be paid out: a member's credit, or (mode 'refund_kept') the
// money kept in the bank for one of their loans.
function payoutOptions(holders, kept) {
  if (!kept) {
    return holders.filter(h => h.balance > 0)
      .map(h => ({ value: h.userId, userId: h.userId, label: `${h.name} — ${formatK(h.balance)}` }));
  }
  return holders.flatMap(h => (h.retained || []).map(r => ({
    value: `${h.userId}|${r.loanId}`, userId: h.userId, loanId: r.loanId,
    label: `${h.name} — Kept for loan of ${formatK(r.loanAmount)} — ${formatK(r.balance)}`,
  })));
}

// "Future Savings" (mode 'deposit'), "Pay Out Credit" (mode 'refund') and
// "Pay Out Kept Money" (mode 'refund_kept').
export default function CreditModal({ open, mode, onClose }) {
  const isDeposit = mode === 'deposit';
  const isKept = mode === 'refund_kept';
  const [username, setUsername] = useState('');
  const [amount, setAmount] = useState('');
  const [forMonth, setForMonth] = useState('');
  const [note, setNote] = useState('');
  const [receivedAt, setReceivedAt] = useState(() => nowLusakaInput());
  // Payout: everyone holding credit, including members who have left (their credit
  // would otherwise block the cycle from closing).
  const [holders, setHolders] = useState([]);
  const [holderId, setHolderId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!open) return;
    setUsername(''); setAmount(''); setForMonth(''); setNote(''); setError(''); setSuccess(''); setHolderId('');
    setReceivedAt(nowLusakaInput());
  }, [open, mode]);

  useEffect(() => {
    if (!open || isDeposit) return undefined;
    let cancelled = false;
    axios.get(`${API_BASE_URL}/member-credit`)
      .then(res => { if (!cancelled) setHolders(res.data || []); })
      .catch(() => { if (!cancelled) setHolders([]); });
    return () => { cancelled = true; };
  }, [open, isDeposit, refresh]);

  if (!open) return null;
  const options = payoutOptions(holders, isKept);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (isDeposit ? !username : !holderId) { setError('Choose a member.'); return; }
    if (isDeposit && receivedAtIncomplete(receivedAt)) { setError(RECEIVED_AT_INCOMPLETE_MESSAGE); return; }
    setSaving(true);
    try {
      const payload = isDeposit
        ? { username, amount: Number(amount), purpose: 'future_savings', note, ...(forMonth ? { forMonth: Number(forMonth) } : {}), ...receivedAtPayload(receivedAt) }
        : (() => {
          const chosen = options.find(o => o.value === holderId);
          return {
            userId: chosen?.userId, amount: Number(amount), note,
            ...(isKept ? { purpose: RETAINED, loanId: chosen?.loanId } : {}),
          };
        })();
      const res = await axios.post(`${API_BASE_URL}/member-credit/${isDeposit ? 'deposit' : 'refund'}`, payload);
      setSuccess(isKept
        ? `Kept money paid out. ${formatK(res.data.balance)} still kept for this loan.`
        : `${isDeposit ? 'Future savings recorded' : 'Credit paid out'}. Credit balance ${formatK(res.data.balance)}.`);
      setHolderId(''); setAmount(''); setForMonth(''); setNote(''); setReceivedAt(nowLusakaInput());
      setRefresh(n => n + 1);
      window.dispatchEvent(new CustomEvent('loanDataChanged', { detail: { type: 'memberCredit' } }));
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-surface-card rounded-2xl p-6 w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-text-primary">{TITLES[mode]}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="text-text-secondary hover:text-text-primary transition-colors">
            <X size={20} />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-4">
          {isDeposit ? (
            <div>
              <p className={labelCls}>Member</p>
              <MemberSelect value={username} onChange={setUsername} placeholder="Search member name..." />
            </div>
          ) : (
            <div>
              <label htmlFor="credit-holder" className={labelCls}>Member</label>
              <Select id="credit-holder" value={holderId} onChange={(e) => setHolderId(e.target.value)}>
                <option value="">{options.length ? 'Select a member' : isKept ? 'No loan money is kept in the bank' : 'No member is holding credit'}</option>
                {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </div>
          )}
          <div>
            <label htmlFor="credit-amount" className={labelCls}>Amount (ZMW)</label>
            <input id="credit-amount" type="number" min="0.01" step="0.01" value={amount}
              onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={inputCls} required />
          </div>
          {isDeposit && (
            <>
              <div>
                <label htmlFor="credit-month" className={labelCls}>For month number (optional)</label>
                <input id="credit-month" type="number" min="1" step="1" value={forMonth}
                  onChange={(e) => setForMonth(e.target.value)} className={inputCls} />
              </div>
              <ReceivedAtField id="credit-received-at" value={receivedAt} onChange={setReceivedAt} />
            </>
          )}
          <div>
            <label htmlFor="credit-note" className={labelCls}>Note (optional)</label>
            <input id="credit-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputCls} />
          </div>
          {success && <p role="status" className="text-sm font-medium text-status-paid-text bg-status-paid-bg rounded-md px-3 py-2">{success}</p>}
          {error && <p role="alert" className="text-sm text-status-overdue-text">{error}</p>}
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="flex-1 border border-border-default text-text-primary rounded-full px-5 py-2.5 text-sm font-medium hover:bg-surface-page transition-colors">{success ? 'Close' : 'Cancel'}</button>
            <button type="submit" disabled={saving} className="flex-1 bg-brand-primary hover:bg-brand-hover text-white rounded-full px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60">
              {saving ? 'Saving…' : isDeposit ? 'Record' : 'Pay Out'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
