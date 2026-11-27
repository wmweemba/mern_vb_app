import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { X } from 'lucide-react';
import { API_BASE_URL } from '../../lib/utils';
import MemberSelect from './MemberSelect';
import Select from './Select';
import ReceivedAtField from './ReceivedAtField';
import CreditUseField from '../credit/CreditUseField';
import { creditPayload, formatK, defaultKeptUse, keptPaymentText } from '../../lib/memberCredit';
import {
  nowLusakaInput, receivedAtPayload, receivedAtIncomplete, RECEIVED_AT_INCOMPLETE_MESSAGE,
} from '../../lib/receivedAt';

const ManagePaymentModal = ({ open, onClose, initialType = 'repayment' }) => {
  const [type, setType] = useState(initialType);
  const [username, setUsername] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [fineId, setFineId] = useState('');
  const [unpaidFines, setUnpaidFines] = useState([]);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  // The member's open loans, newest first. The newest is the default, as on the server.
  const [openLoans, setOpenLoans] = useState([]);
  const [chosenLoanId, setChosenLoanId] = useState('');
  const activeLoan = openLoans.find(l => l._id === chosenLoanId) || openLoans[0] || null;
  const [keptUse, setKeptUse] = useState('');
  const [toInterest, setToInterest] = useState('');
  const [chargeInterestShortfall, setChargeInterestShortfall] = useState(false);
  const [receivedAt, setReceivedAt] = useState(() => nowLusakaInput());
  const [creditUse, setCreditUse] = useState('');
  const [creditRefresh, setCreditRefresh] = useState(0);
  const [excess, setExcess] = useState(null);

  // A confirmation belongs to the exact payment it was raised for.
  useEffect(() => { setExcess(null); }, [open, type, username, amount, toInterest, creditUse, keptUse, chosenLoanId]);

  const keptBalance = type === 'repayment' ? activeLoan?.retainedBalance || 0 : 0;
  useEffect(() => {
    setKeptUse(keptBalance > 0 ? String(defaultKeptUse(activeLoan) || '') : '');
    setToInterest('');
    setChargeInterestShortfall(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLoan?._id, keptBalance]);

  // The arrival time resets only when the modal opens (and after a successful save),
  // never while the officer is typing or switching tabs.
  useEffect(() => {
    if (open) setReceivedAt(nowLusakaInput());
  }, [open]);

  useEffect(() => {
    if (open) {
      setType(initialType);
      setSuccess('');
      setError('');
    }
  }, [open, initialType]);

  useEffect(() => {
    if (open && type === 'fine') {
      axios.get(`${API_BASE_URL}/payments/unpaid-fines`)
        .then(res => setUnpaidFines(res.data))
        .catch(() => setUnpaidFines([]));
    }
  }, [open, type]);

  // Revolving loans need a member-directed interest/principal split at payment time
  // (docs/plan_configurable_group_rules.md Phase 2) — scheduled loans don't, so this
  // only matters once we know which kind of loan the member's active loan is.
  useEffect(() => {
    setOpenLoans([]);
    setChosenLoanId('');
    setToInterest('');
    setChargeInterestShortfall(false);
    let cancelled = false;
    if (open && type === 'repayment' && username) {
      axios.get(`${API_BASE_URL}/loans/user/by-username`, { params: { username } })
        .then(res => {
          const loans = Array.isArray(res.data) ? res.data : [];
          if (!cancelled) {
            setOpenLoans(loans.filter(l => !l.fullyPaid)
              .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
          }
        })
        .catch(() => { if (!cancelled) setOpenLoans([]); });
    }
    return () => { cancelled = true; };
  }, [open, type, username]);

  const isRevolving = activeLoan?.accrualMode === 'revolving';
  const outstanding = isRevolving ? (activeLoan.principalBalance || 0) + (activeLoan.interestOutstanding || 0) : null;
  const interestOutstanding = isRevolving ? (activeLoan.interestOutstanding || 0) : 0;

  const round2 = n => Math.round(n * 100) / 100;

  const currentPeriodLabel = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  };

  const hasAccruedThisMonth = isRevolving
    && (activeLoan.entries || []).some(en => en.type === 'accrual' && en.periodLabel === currentPeriodLabel());

  const suggestedInterest = isRevolving && activeLoan.interestRate
    ? round2((Number(amount) || 0) * activeLoan.interestRate / (100 + activeLoan.interestRate))
    : 0;

  const showInterestSuggestion = isRevolving && !hasAccruedThisMonth && amount !== '' && Number(amount) > 0;

  const requiresChargeConfirm = isRevolving && toInterest !== '' && Number(toInterest) > interestOutstanding;
  const interestShortfall = requiresChargeConfirm ? round2(Number(toInterest) - interestOutstanding) : 0;

  const handleSubmit = e => {
    e.preventDefault();
    submitPayment(false);
  };

  const submitPayment = async (keepExcessAsCredit) => {
    setExcess(null);
    setSuccess('');
    setError('');
    if ((type === 'fine' || type === 'repayment') && receivedAtIncomplete(receivedAt)) {
      setError(RECEIVED_AT_INCOMPLETE_MESSAGE);
      return;
    }
    setLoading(true);

    try {
      let response;

      if (type === 'fine') {
        response = await axios.post(`${API_BASE_URL}/payments/pay-fine`, { fineId, ...receivedAtPayload(receivedAt), ...creditPayload(creditUse) });
        setCreditUse('');
        setCreditRefresh(n => n + 1);
        setSuccess('Fine payment recorded!');
        setFineId('');
        setReceivedAt(nowLusakaInput());
        const updatedFines = await axios.get(`${API_BASE_URL}/payments/unpaid-fines`);
        setUnpaidFines(updatedFines.data);
      } else {
        const endpoint = type === 'repayment'
          ? `${API_BASE_URL}/payments/repayment`
          : `${API_BASE_URL}/payments/payout`;
        const payload = { username, amount: Number(amount), note };
        if (type === 'repayment') Object.assign(payload, receivedAtPayload(receivedAt), creditPayload(creditUse));
        if (type === 'repayment' && keepExcessAsCredit) payload.keepExcessAsCredit = true;
        // With more than one open loan (or kept money in play) name the loan being paid.
        if (type === 'repayment' && activeLoan && (openLoans.length > 1 || Number(keptUse) > 0)) payload.loanId = activeLoan._id;
        if (type === 'repayment' && keptBalance > 0 && Number(keptUse) > 0) payload.retainedAmount = Number(keptUse);
        if (type === 'repayment' && isRevolving && toInterest !== '') {
          const interestPart = Number(toInterest);
          payload.allocation = { toInterest: interestPart, toPrincipal: Number(amount) - interestPart };
          if (requiresChargeConfirm && chargeInterestShortfall) {
            payload.chargeInterestShortfall = true;
          }
        }
        response = await axios.post(endpoint, payload);

        if (type === 'repayment' && response.data.allocation) {
          const { toInterest: paidInterest, toPrincipal: paidPrincipal, interestCharged } = response.data.allocation;
          let msg = `Loan payment recorded! Interest: K${paidInterest}, Principal: K${paidPrincipal}`;
          if (interestCharged > 0) msg += ` — K${interestCharged} charged as in-month interest`;
          if (response.data.loanFullyPaid) msg += ' — Loan fully paid!';
          setSuccess(msg);
        } else if (type === 'repayment' && response.data.installmentsPaid) {
          const installmentDetails = response.data.installmentsPaid
            .map(inst => `Month ${inst.month}: K${inst.amount}`)
            .join(', ');
          let msg = `Loan payment recorded! Paid: ${installmentDetails}`;
          if (response.data.loanFullyPaid) msg += ' — Loan fully paid!';
          setSuccess(msg);
        } else {
          setSuccess(type === 'repayment' ? 'Loan payment recorded!' : 'Payout recorded!');
        }

        if (type === 'repayment' && (response.data.excessKeptAsCredit || response.data.creditUsed || response.data.retainedUsed)) {
          const extra = [
            response.data.retainedUsed ? `${formatK(response.data.retainedUsed)} from kept money` : '',
            response.data.creditUsed ? `${formatK(response.data.creditUsed)} from credit` : '',
            response.data.excessKeptAsCredit ? `${formatK(response.data.excessKeptAsCredit)} kept as credit` : '',
          ].filter(Boolean).join(', ');
          setSuccess(prev => `${prev} (${extra})`);
        }
        setCreditUse('');
        setCreditRefresh(n => n + 1);

        window.dispatchEvent(new CustomEvent('loanDataChanged', { detail: { type, response: response.data } }));
        setUsername('');
        setAmount('');
        setNote('');
        setToInterest('');
        setChargeInterestShortfall(false);
        setOpenLoans([]);
        setChosenLoanId('');
        setKeptUse('');
        setReceivedAt(nowLusakaInput());
      }
    } catch (err) {
      // More than is owed: nothing has been recorded until the officer confirms.
      if (type === 'repayment' && err.response?.status === 409 && err.response.data?.excess) {
        setExcess(err.response.data.excess);
        return;
      }
      let errorMessage = 'Failed to record payment';
      if (err.response?.data?.error) {
        errorMessage = err.response.data.error;
        if (err.response.data.details) errorMessage += `: ${err.response.data.details}`;
      } else if (err.message) {
        errorMessage = err.message;
      }
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  const tabs = [
    { key: 'repayment', label: 'Loan Payment' },
    { key: 'payout', label: 'Payout' },
    { key: 'fine', label: 'Fine Payment' },
  ];

  const submitLabel = {
    repayment: loading ? 'Recording…' : 'Record Loan Payment',
    payout: loading ? 'Recording…' : 'Record Payout',
    fine: loading ? 'Paying…' : 'Pay Fine',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-surface-card rounded-2xl p-6 w-full max-w-md mx-4 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-text-primary">Manage Payment</h2>
          <button onClick={onClose} className="text-text-secondary hover:text-text-primary transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1.5 mb-5 p-1 bg-surface-page rounded-full">
          {tabs.map(tab => (
            <button
              key={tab.key}
              onClick={() => { setType(tab.key); setSuccess(''); setError(''); }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-full transition-colors ${
                type === tab.key
                  ? 'bg-brand-primary text-white'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {type === 'fine' ? (
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
                Select Fine
              </label>
              <Select
                value={fineId}
                onChange={e => setFineId(e.target.value)}
                required
              >
                <option value="">Select a fine to pay</option>
                {unpaidFines.map(fine => (
                  <option key={fine._id} value={fine._id}>
                    {fine.userId?.name} — K{Number(fine.amount).toLocaleString()}{fine.note ? ` — ${fine.note}` : ''}
                  </option>
                ))}
              </Select>
              <div className="mt-4">
                <CreditUseField
                  member={(() => {
                    const f = unpaidFines.find(x => x._id === fineId);
                    const id = f?.userId?._id || f?.userId;
                    return id ? { userId: id } : null;
                  })()}
                  kind="fine" total={unpaidFines.find(x => x._id === fineId)?.amount}
                  value={creditUse} onChange={setCreditUse} refreshKey={creditRefresh} />
              </div>
              <div className="mt-4">
                <ReceivedAtField id="fine-received-at" value={receivedAt} onChange={setReceivedAt} />
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
                  Member
                </label>
                <MemberSelect
                  value={username}
                  onChange={setUsername}
                  placeholder="Search member name..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
                  Amount (ZMW)
                </label>
                <input
                  type="number"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full border border-border-default rounded-md px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary"
                  required
                />
              </div>
              {type === 'repayment' && isRevolving && (
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
                    Allocate to interest (ZMW)
                  </label>
                  <input
                    type="number"
                    value={toInterest}
                    onChange={e => setToInterest(e.target.value)}
                    placeholder={`Interest owed now: K${interestOutstanding}`}
                    className="w-full border border-border-default rounded-md px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary"
                  />
                  <p className="text-xs text-text-secondary mt-1">
                    Revolving loan — outstanding K{outstanding.toLocaleString()} (interest K{(activeLoan.interestOutstanding || 0).toLocaleString()}, principal K{(activeLoan.principalBalance || 0).toLocaleString()}).
                    {' '}Leave blank to apply the payment to interest first, then principal. The rest of the amount goes to principal.
                  </p>
                  {showInterestSuggestion && (
                    <div className="mt-2 flex items-center gap-2">
                      <p className="text-xs text-text-secondary flex-1">
                        Month-End Interest hasn't run this month. If this payment includes interest on what's
                        being repaid, that's K{suggestedInterest} interest + K{round2((Number(amount) || 0) - suggestedInterest)} principal.
                      </p>
                      <button
                        type="button"
                        onClick={() => setToInterest(String(suggestedInterest))}
                        className="shrink-0 border border-border-default text-text-primary rounded-full px-3 py-1 text-xs font-medium hover:bg-surface-page transition-colors"
                      >
                        Use K{suggestedInterest}
                      </button>
                    </div>
                  )}
                  {requiresChargeConfirm && (
                    <label className="flex items-start gap-2 text-xs text-text-primary mt-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={chargeInterestShortfall}
                        onChange={e => setChargeInterestShortfall(e.target.checked)}
                        className="h-4 w-4 mt-0.5 rounded border-border-default text-brand-primary focus:ring-brand-primary"
                      />
                      <span>
                        Record K{interestShortfall} as interest charged this month (Month-End will charge the
                        remaining balance as usual)
                      </span>
                    </label>
                  )}
                </div>
              )}
              {type === 'repayment' && openLoans.length > 1 && (
                <div>
                  <label htmlFor="repayment-loan" className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">Loan</label>
                  <Select id="repayment-loan" value={activeLoan?._id || ''} onChange={e => setChosenLoanId(e.target.value)}>
                    {openLoans.map(l => (
                      <option key={l._id} value={l._id}>
                        {formatK(l.amount)} · {new Date(l.createdAt).toLocaleDateString('en-GB')}{l.forced ? ' · Forced' : ''}{l.retainedBalance > 0 ? ` · ${formatK(l.retainedBalance)} kept` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              {keptBalance > 0 && (
                <div className="border border-border-default rounded-md p-3">
                  <p className="text-sm font-semibold text-text-primary">Kept in bank {formatK(keptBalance)}</p>
                  <label htmlFor="repayment-kept" className="block text-xs font-medium uppercase tracking-wider text-text-secondary mt-2 mb-1.5">From kept money (ZMW)</label>
                  <input id="repayment-kept" type="number" min="0" step="0.01" max={keptBalance} value={keptUse}
                    onChange={e => setKeptUse(e.target.value)} placeholder="0.00"
                    className="w-full border border-border-default rounded-md px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary" />
                  {Number(keptUse) > 0 && (
                    <p className="text-xs text-text-secondary mt-1">{keptPaymentText(amount, keptUse, creditUse)}</p>
                  )}
                  <p className="text-xs text-text-secondary mt-1">The amount above is the whole payment, including the kept money.</p>
                </div>
              )}
              {type === 'repayment' && (
                <CreditUseField member={username ? { username } : null} kind="loan" total={amount}
                  value={creditUse} onChange={setCreditUse} refreshKey={creditRefresh} />
              )}
              {type === 'repayment' && (
                <ReceivedAtField id="repayment-received-at" value={receivedAt} onChange={setReceivedAt} />
              )}
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
                  Note (optional)
                </label>
                <input
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  placeholder="Add a note"
                  className="w-full border border-border-default rounded-md px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary"
                />
              </div>
            </>
          )}

          {/* Messages sit with the buttons so they are always on screen. */}
          <div className="sticky -bottom-6 -mx-6 -mb-6 px-6 pt-3 pb-6 bg-surface-card space-y-3">
          {success && (
            <p className="text-sm font-medium text-[#2D7A2D] bg-[#E8F5E8] rounded-lg px-3.5 py-2.5">
              {success}
            </p>
          )}
          {error && (
            <p className="text-sm font-medium text-status-overdue-text bg-[#FDECEA] rounded-lg px-3.5 py-2.5">
              {error}
            </p>
          )}

          {excess !== null && (
            <div className="border border-status-pending-text/40 rounded-md p-3" role="alertdialog" aria-label="Keep overpayment as credit">
              <p className="text-sm font-medium text-text-primary">{formatK(excess)} more than is owed. Keep it as credit?</p>
              <p className="text-xs text-text-secondary mt-1">Nothing has been recorded yet.</p>
              <div className="flex justify-end gap-3 mt-3">
                <button type="button" onClick={() => setExcess(null)} className="border border-border-default text-text-primary rounded-full px-4 py-2 text-sm font-medium">Go back</button>
                <button type="button" disabled={loading} onClick={() => submitPayment(true)} className="bg-brand-primary hover:bg-brand-hover text-white rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-60">Keep</button>
              </div>
            </div>
          )}

            <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 border border-border-default text-text-primary rounded-full px-5 py-2 text-sm hover:bg-surface-page transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || (requiresChargeConfirm && !chargeInterestShortfall)}
              className="flex-1 bg-brand-primary hover:bg-brand-hover text-white rounded-full px-5 py-2 text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {submitLabel[type]}
            </button>
          </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ManagePaymentModal;
