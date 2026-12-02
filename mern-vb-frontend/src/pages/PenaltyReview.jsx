import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';
import { formatK } from '../lib/memberCredit';
import { exportPenaltyReview } from '../lib/export';
import Select from '../components/ui/Select';
import {
  KIND_LABEL, DECISION_LABEL, arrivalText, basisText, finalOf, totalsOf, applyConfirmText, meetingLabel, buildPenaltyExport, isInterestLine,
} from '../lib/penaltyReview';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted disabled:opacity-60';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1.5';
const ghostBtn = 'border border-border-default text-text-primary rounded-full px-5 py-2 text-sm font-medium hover:bg-surface-page transition-colors disabled:opacity-50';
const primaryBtn = 'bg-brand-primary hover:bg-brand-hover text-white rounded-full px-5 py-2 text-sm font-semibold transition-colors disabled:opacity-50';
const smallBtn = 'border border-border-default text-text-primary rounded-full px-3 py-1 text-xs font-medium hover:bg-surface-page transition-colors disabled:opacity-50';
const cardCls = 'bg-surface-card rounded-lg border border-border-default p-4';
const badgeCls = {
  pending: 'bg-status-pending-bg text-status-pending-text',
  approved: 'bg-status-paid-bg text-status-paid-text',
  edited: 'bg-status-paid-bg text-status-paid-text',
  waived: 'bg-surface-page text-text-secondary',
};

const errorText = (err, fallback) => err.response?.data?.error || fallback;
// 'HH:mm' of an instant in Lusaka, for the "paid by 14:00" wording.
const lusakaTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lusaka' });

export default function PenaltyReview() {
  const { user } = useAuth() || {};
  const [off, setOff] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [meetings, setMeetings] = useState(null);
  const [cycleNumber, setCycleNumber] = useState(null);
  const [meeting, setMeeting] = useState('');
  const [review, setReview] = useState(null);
  const [cutoff, setCutoff] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // { id, decision, amount, reason }
  const [confirming, setConfirming] = useState(null); // 'apply' | 'all'

  const loadReview = useCallback(async (id) => {
    const { data } = await axios.get(`${API_BASE_URL}/penalty-reviews/${id}`);
    setReview(data.review);
    setCutoff(data.times?.cutoff ? lusakaTime(data.times.cutoff) : '');
  }, []);

  const loadMeetings = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API_BASE_URL}/penalty-reviews/meetings`);
      setMeetings(data.meetings);
      setCycleNumber(data.cycleNumber);
      const past = data.meetings.filter(m => m.past);
      const latest = past[past.length - 1];
      if (latest) {
        setMeeting(latest.meetingDate);
        if (latest.review) await loadReview(latest.review._id);
      }
    } catch (err) {
      // 404: the group has not turned penalty rules on.
      if (err.response?.status === 404) setOff(true);
      else setLoadError(errorText(err, 'Failed to load the penalty review'));
    }
  }, [loadReview]);

  useEffect(() => { loadMeetings(); }, [loadMeetings]);

  if (off) return <Navigate to="/dashboard" replace />;
  if (loadError) return <p className="py-4 text-sm text-status-overdue-text">{loadError}</p>;
  if (!meetings) return <p className="py-4 text-sm text-text-secondary">Loading…</p>;

  const applied = review?.status === 'applied';
  const lines = review?.lines || [];
  const totals = totalsOf(lines);
  const past = meetings.filter(m => m.past);

  const pick = async (value) => {
    setMeeting(value);
    setError('');
    setEditing(null);
    const found = meetings.find(m => m.meetingDate === value);
    setReview(null);
    if (found?.review) {
      try { await loadReview(found.review._id); } catch (err) { setError(errorText(err, 'Failed to load the review')); }
    }
  };

  const guard = async (work, fallback) => {
    setBusy(true);
    setError('');
    try { await work(); } catch (err) { setError(errorText(err, fallback)); } finally { setBusy(false); setConfirming(null); }
  };

  const run = () => guard(async () => {
    const { data } = await axios.post(`${API_BASE_URL}/penalty-reviews/run`, { meetingDate: meeting });
    setReview(data.review);
    setMeetings(ms => ms.map(m => (m.meetingDate === meeting ? { ...m, review: { _id: data.review._id, status: 'draft' } } : m)));
    await loadReview(data.review._id);
    toast.success(`${data.review.lines.length} line${data.review.lines.length === 1 ? '' : 's'} proposed`);
  }, 'Failed to run the review');

  const decide = (line, body) => guard(async () => {
    const { data } = await axios.patch(`${API_BASE_URL}/penalty-reviews/${review._id}/lines/${line._id}`, body);
    setReview(data.review);
    setEditing(null);
  }, 'Failed to save the decision');

  const approveAll = () => guard(async () => {
    let latest = review;
    for (const l of lines.filter(x => x.decision === 'pending')) {
      const { data } = await axios.patch(`${API_BASE_URL}/penalty-reviews/${review._id}/lines/${l._id}`, { decision: 'approved' });
      latest = data.review;
    }
    setReview(latest);
  }, 'Failed to approve the remaining lines');

  const apply = () => guard(async () => {
    const { data } = await axios.post(`${API_BASE_URL}/penalty-reviews/${review._id}/apply`);
    setReview(data.review);
    setMeetings(ms => ms.map(m => (m.meetingDate === meeting ? { ...m, review: { _id: data.review._id, status: 'applied' } } : m)));
    await loadReview(data.review._id);
    toast.success(data.message);
  }, 'Failed to apply the penalties');

  const download = (format) => {
    const table = buildPenaltyExport(review, cutoff);
    exportPenaltyReview({
      ...table, format, groupName: user?.groupName,
      subtitle: `Meeting ${meetingLabel(review.meetingDay)}${applied ? '' : ' (draft)'}`,
    });
  };

  const startEdit = (line, decision) => setEditing({ id: line._id, decision, amount: String(line.proposedAmount), reason: '' });
  const saveEdit = (line) => decide(line, {
    decision: editing.decision, reason: editing.reason, ...(editing.decision === 'edited' ? { amount: Number(editing.amount) } : {}),
  });
  const editInvalid = !editing || !editing.reason.trim() || (editing.decision === 'edited' && (editing.amount === '' || !(Number(editing.amount) >= 0)));

  return (
    <div className="py-4 w-full max-w-5xl mx-auto pb-20 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Penalty review</h1>
          <p className="text-sm text-text-secondary">Late and missed payments · Cycle {cycleNumber}</p>
        </div>
        {review && (
          <span className={`px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide ${applied ? 'bg-status-paid-bg text-status-paid-text' : 'bg-status-pending-bg text-status-pending-text'}`}>
            {applied ? 'Applied' : 'Draft'}
          </span>
        )}
      </div>

      <div className={`${cardCls} flex flex-wrap items-end gap-3`}>
        <div className="flex-1 min-w-[220px]">
          <label htmlFor="penalty-meeting" className={labelCls}>Meeting</label>
          <Select id="penalty-meeting" value={meeting} onChange={(e) => pick(e.target.value)} disabled={busy}>
            {past.length === 0 && <option value="">No meetings yet this cycle</option>}
            {past.map(m => (
              <option key={m.meetingDate} value={m.meetingDate}>
                {meetingLabel(m.meetingDate)}{m.review ? (m.review.status === 'applied' ? ' (applied)' : ' (draft)') : ''}
              </option>
            ))}
          </Select>
        </div>
        {!applied && (
          <button type="button" className={primaryBtn} disabled={!meeting || busy} onClick={run}>
            {review ? 'Refresh review' : 'Run review'}
          </button>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-status-overdue-text">{error}</p>}

      {review && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Lines', value: String(lines.length) },
              { label: 'Pending', value: String(totals.pending) },
              { label: 'Penalties proposed', value: formatK(totals.proposed) },
              { label: 'Penalties to charge', value: formatK(totals.final) },
              ...(totals.interestProposed > 0 ? [
                { label: 'Interest proposed', value: formatK(totals.interestProposed) },
                { label: 'Interest to add', value: formatK(totals.interestFinal) },
              ] : []),
            ].map(s => (
              <div key={s.label} className={cardCls}>
                <p className="text-xs font-medium uppercase tracking-widest text-text-secondary">{s.label}</p>
                <p className="text-2xl font-bold text-text-primary mt-1">{s.value}</p>
              </div>
            ))}
          </div>

          {applied && (
            <p className="bg-status-paid-bg text-status-paid-text rounded-md px-3 py-2 text-sm">
              Applied{review.appliedByName ? ` by ${review.appliedByName}` : ''} on {new Date(review.appliedAt).toLocaleDateString('en-GB', { timeZone: 'Africa/Lusaka' })}. The fines are unpaid until recorded as paid.{totals.interestLoans > 0 ? ' Interest was added to the loan instalments.' : ''}
            </p>
          )}

          <div className={cardCls}>
            {lines.length === 0 ? (
              <p className="text-sm text-text-secondary">Nobody paid late or missed a payment for this meeting.</p>
            ) : (
              <table className="block md:table w-full text-sm">
                <thead className="hidden md:table-header-group">
                  <tr className="text-left text-xs uppercase tracking-widest text-text-secondary">
                    <th className="py-2 pr-3 font-medium">Member</th>
                    <th className="py-2 pr-3 font-medium">Penalty or interest</th>
                    <th className="py-2 pr-3 font-medium">Basis</th>
                    <th className="py-2 pr-3 font-medium text-right">Proposed</th>
                    <th className="py-2 pr-3 font-medium">Decision</th>
                    <th className="py-2 pr-3 font-medium text-right">Charged / added</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {lines.map(line => (
                    <tr key={line._id} className="block md:table-row border-t border-border-default align-top py-3 md:py-0">
                      <td className="block md:table-cell py-1 md:py-3 pr-3 font-medium text-text-primary">{line.username}</td>
                      <td className="block md:table-cell py-1 md:py-3 pr-3">{KIND_LABEL[line.kind]}{line.installmentMonth && line.kind !== 'schedule_overrun' ? ` (month ${line.installmentMonth})` : ''}</td>
                      <td data-label="Basis" className="block md:table-cell py-1 md:py-3 pr-3 text-text-secondary before:content-[attr(data-label)] before:block before:font-normal before:text-xs before:uppercase before:tracking-widest before:text-text-secondary md:before:hidden">
                        <p>{basisText(line, cutoff)}</p>
                        {isInterestLine(line) ? (
                          <p>
                            Principal {formatK(line.basis.principalTotal)} + interest {formatK(line.basis.interestToDate)} − paid {formatK(line.basis.paidTotal)}
                            {line.basis.olderUnpaidPenalties > 0 ? ` + older penalties ${formatK(line.basis.olderUnpaidPenalties)}` : ''}
                          </p>
                        ) : (
                          <p>
                            {arrivalText(line.basis)}
                            {line.basis.timeUnknown && (
                              <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-semibold bg-status-pending-bg text-status-pending-text">Time unknown</span>
                            )}
                          </p>
                        )}
                        {line.note && <p className="text-status-pending-text">{line.note}</p>}
                        {line.reason && <p>Reason: {line.reason}</p>}
                      </td>
                      <td data-label="Proposed" className="block md:table-cell py-1 md:py-3 pr-3 md:text-right before:content-[attr(data-label)] before:block before:font-normal before:text-xs before:uppercase before:tracking-widest before:text-text-secondary md:before:hidden">{formatK(line.proposedAmount)}</td>
                      <td data-label="Decision" className="block md:table-cell py-1 md:py-3 pr-3 before:content-[attr(data-label)] before:block before:font-normal before:text-xs before:uppercase before:tracking-widest before:text-text-secondary md:before:hidden">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${badgeCls[line.decision]}`}>{DECISION_LABEL[line.decision]}</span>
                        {!applied && editing?.id !== line._id && (
                          <div className="flex flex-wrap gap-2 mt-2">
                            <button type="button" className={smallBtn} disabled={busy} onClick={() => decide(line, { decision: 'approved' })}>Approve</button>
                            <button type="button" className={smallBtn} disabled={busy} onClick={() => startEdit(line, 'edited')}>Edit</button>
                            <button type="button" className={smallBtn} disabled={busy} onClick={() => startEdit(line, 'waived')}>Waive</button>
                          </div>
                        )}
                        {!applied && editing?.id === line._id && (
                          <div className="mt-2 space-y-2 w-full max-w-xs md:w-56">
                            {editing.decision === 'edited' && (
                              <input aria-label={`New amount for ${line.username}`} type="number" min="0" step="0.01" value={editing.amount}
                                onChange={(e) => setEditing({ ...editing, amount: e.target.value })} className={inputCls} />
                            )}
                            <input aria-label={`Reason for ${line.username}`} placeholder="Reason" maxLength={500} value={editing.reason}
                              onChange={(e) => setEditing({ ...editing, reason: e.target.value })} className={inputCls} />
                            <div className="flex gap-2">
                              <button type="button" className={smallBtn} disabled={busy || editInvalid} onClick={() => saveEdit(line)}>
                                {editing.decision === 'waived' ? 'Save waiver' : 'Save edit'}
                              </button>
                              <button type="button" className={smallBtn} onClick={() => setEditing(null)}>Cancel</button>
                            </div>
                          </div>
                        )}
                      </td>
                      <td data-label="Charged / added" className={`${line.decision === 'pending' ? 'hidden md:table-cell' : 'block md:table-cell'} py-1 md:py-3 pr-3 md:text-right font-semibold before:content-[attr(data-label)] before:block before:font-normal before:text-xs before:uppercase before:tracking-widest before:text-text-secondary md:before:hidden`}>{line.decision === 'pending' ? '' : formatK(finalOf(line))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="flex flex-wrap gap-3 justify-end">
            <button type="button" className={ghostBtn} onClick={() => download('excel')}>Export Excel</button>
            <button type="button" className={ghostBtn} onClick={() => download('pdf')}>Export PDF</button>
            {!applied && (
              <>
                <button type="button" className={ghostBtn} disabled={busy || totals.pending === 0} onClick={() => setConfirming('all')}>Approve all remaining</button>
                <button type="button" className={primaryBtn} disabled={busy || totals.pending > 0} onClick={() => setConfirming('apply')}>Apply penalties</button>
              </>
            )}
          </div>
          {!applied && totals.pending > 0 && <p className="text-xs text-text-secondary text-right">Approve, edit or waive every line before applying.</p>}
        </>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div role="alertdialog" aria-label={confirming === 'apply' ? 'Apply penalties' : 'Approve all remaining'} className="bg-surface-card rounded-xl p-6 w-full max-w-[400px] mx-4">
            <h2 className="text-lg font-bold text-text-primary">{confirming === 'apply' ? 'Apply penalties?' : 'Approve all remaining lines?'}</h2>
            <p className="text-sm text-text-secondary mt-2">
              {confirming === 'apply'
                ? applyConfirmText(lines)
                : `Approve ${totals.pending} pending line${totals.pending === 1 ? '' : 's'} at the proposed amounts? You can still change them before applying.`}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" className={ghostBtn} disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
              <button type="button" className={primaryBtn} disabled={busy} onClick={confirming === 'apply' ? apply : approveAll}>
                {confirming === 'apply' ? 'Apply' : 'Approve all'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
