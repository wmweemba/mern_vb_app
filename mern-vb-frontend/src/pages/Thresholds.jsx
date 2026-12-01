import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';
import { formatK } from '../lib/memberCredit';
import { exportThreshold } from '../lib/export';
import {
  noteLinesTotal, retainedPayload, invalidRetained, summaryCards, issueConfirmText, forcedMembers, buildThresholdExport,
  overLendOf, overLendText, overLendConfirmLabel, confirmedOverLendText,
} from '../lib/threshold';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted disabled:opacity-60';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1.5';
const ghostBtn = 'border border-border-default text-text-primary rounded-full px-5 py-2 text-sm font-medium hover:bg-surface-page transition-colors disabled:opacity-50';
const primaryBtn = 'bg-brand-primary hover:bg-brand-hover text-white rounded-full px-5 py-2 text-sm font-semibold transition-colors disabled:opacity-50';
const cardCls = 'bg-surface-card rounded-lg border border-border-default p-4';

const errorText = (err, fallback) => err.response?.data?.error || fallback;

export default function Thresholds() {
  const { user } = useAuth() || {};
  const [inputs, setInputs] = useState(null);
  const [off, setOff] = useState(false);
  const [loadError, setLoadError] = useState('');
  // The officer's own entries. The pot is typed, never filled in from the bank.
  const [pot, setPot] = useState('');
  const [noteLines, setNoteLines] = useState([]);
  const [excluded, setExcluded] = useState([]);
  const [retained, setRetained] = useState({});
  const [calc, setCalc] = useState(null);
  const [calcError, setCalcError] = useState('');
  const [saved, setSaved] = useState(null); // this cycle's draft or issued threshold
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The over-lend tick. Cleared whenever anything changes.
  const [overLendTicked, setOverLendTicked] = useState(false);
  const [error, setError] = useState('');

  const issued = saved?.status === 'issued';

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API_BASE_URL}/threshold/inputs`);
      const doc = data.threshold;
      setInputs(data);
      setSaved(doc);
      setPot(doc ? String(doc.pot) : '');
      setNoteLines((doc ? doc.noteLines : data.noteLines).map(l => ({ label: l.label, amount: String(l.amount) })));
      setExcluded(doc ? doc.members.filter(m => m.excluded).map(m => String(m.userId)) : []);
      setRetained(Object.fromEntries((doc?.members || []).filter(m => m.retainedAmount > 0).map(m => [String(m.userId), String(m.retainedAmount)])));
      setDirty(false);
      setOverLendTicked(false);
    } catch (err) {
      // 404: the group has not turned forced borrowing on.
      if (err.response?.status === 404 || err.response?.status === 400) setOff(true);
      else setLoadError(errorText(err, 'Failed to load the threshold page'));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // The server calculates; this only asks again when the pot or the ticks change.
  useEffect(() => {
    if (!inputs || issued) return undefined;
    setCalc(null);
    setCalcError('');
    setOverLendTicked(false);
    if (!(Number(pot) > 0)) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      axios.post(`${API_BASE_URL}/threshold/preview`, { pot: Number(pot), excludedUserIds: excluded })
        .then(res => { if (!cancelled) setCalc(res.data); })
        .catch(err => { if (!cancelled) setCalcError(errorText(err, 'Failed to calculate')); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [inputs, issued, pot, excluded]);

  if (off) return <Navigate to="/dashboard" replace />;
  if (loadError) return <p className="py-4 text-sm text-status-overdue-text">{loadError}</p>;
  if (!inputs) return <p className="py-4 text-sm text-text-secondary">Loading…</p>;

  const edit = (setter) => (value) => { setter(value); setDirty(true); setError(''); setOverLendTicked(false); };
  const changePot = edit(setPot);
  const changeLines = edit(setNoteLines);
  const changeExcluded = edit(setExcluded);
  const changeRetained = edit(setRetained);

  const shown = issued ? saved : calc;
  const byId = new Map((shown?.members || []).map(m => [String(m.userId), m]));
  const rows = issued ? saved.members : inputs.members;
  const badKept = issued || !calc ? [] : invalidRetained(retained, calc);
  const keptTotal = issued ? saved.totals.retained : noteLinesTotal(Object.values(retainedPayload(retained, calc)).map(amount => ({ amount })));
  const canSave = !!calc && !badKept.length && !busy;
  const overLend = issued ? null : overLendOf(calc);
  const cashNeeded = calc ? noteLinesTotal([{ amount: calc.totals.forced }, { amount: -keptTotal }]) : 0;
  // No tick can pay out cash the bank does not hold.
  const bankShort = !issued && calc?.bankBalance !== undefined && cashNeeded > calc.bankBalance + 0.005;
  const savedAndCurrent = saved?.status === 'draft' && !dirty;
  const canIssue = savedAndCurrent && !!calc && !bankShort && (!overLend || overLendTicked) && forcedMembers(saved).length > 0 && !busy;
  const confirmedText = issued ? confirmedOverLendText(saved) : null;

  const lineRecords = () => noteLines.map(l => ({ label: l.label, amount: l.amount === '' ? 0 : Number(l.amount) }));

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.put(`${API_BASE_URL}/threshold`, {
        pot: Number(pot), excludedUserIds: excluded, noteLines: lineRecords(), retained: retainedPayload(retained, calc),
      });
      setSaved(data.threshold);
      setDirty(false);
      toast.success('Draft saved');
    } catch (err) {
      setError(errorText(err, 'Failed to save the draft'));
    } finally {
      setBusy(false);
    }
  };

  const issue = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.post(`${API_BASE_URL}/threshold/issue`, {
        expectedUpdatedAt: saved.updatedAt, ...(overLend ? { confirmOverLend: overLend.shortfall } : {}),
      });
      setSaved(data.threshold);
      toast.success('Forced loans issued');
      window.dispatchEvent(new Event('loanDataChanged'));
    } catch (err) {
      setError(errorText(err, 'Failed to issue forced loans'));
      // The bank has moved since the page calculated: show the server's figures and
      // ask for the tick again.
      const body = err.response?.data;
      if (body?.shortfall !== undefined) {
        const { bankBalance, keptInBank, cashAvailable, shortfall } = body;
        setCalc(current => current && { ...current, bankBalance, keptInBank, cashAvailable, shortfall });
        setOverLendTicked(false);
      }
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const download = (format) => {
    const table = buildThresholdExport({
      calc: shown, noteLines: issued ? saved.noteLines : lineRecords(), cycleStartDate: inputs.cycleStartDate,
    });
    exportThreshold({
      ...table, format, groupName: inputs.groupName || user?.groupName,
      subtitle: `Cycle ${inputs.cycleNumber}${issued ? '' : ' (draft)'}`,
    });
  };

  return (
    <div className="py-4 w-full max-w-4xl mx-auto pb-20 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Threshold</h1>
          <p className="text-sm text-text-secondary">Forced loans · Cycle {inputs.cycleNumber}</p>
        </div>
        {issued && (
          <span className="px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wide bg-status-paid-bg text-status-paid-text">Issued</span>
        )}
      </div>

      <div className={`${cardCls} grid gap-4 md:grid-cols-2`}>
        <div>
          <label htmlFor="threshold-pot" className={labelCls}>Total available to lend (pot)</label>
          <input id="threshold-pot" type="number" min="0.01" step="0.01" value={pot} disabled={issued}
            onChange={(e) => changePot(e.target.value)} placeholder="0.00" className={inputCls} />
          <p className="text-xs text-text-secondary mt-2">
            Note lines total {formatK(noteLinesTotal(noteLines))}. They are kept for the record and do not change the calculation.
          </p>
        </div>
        <div className="space-y-2">
          <p className={labelCls}>For the record</p>
          {noteLines.map((line, i) => (
            <div key={i} className="flex gap-2 items-center">
              <input aria-label={`Note line ${i + 1} label`} value={line.label} maxLength={100} disabled={issued}
                onChange={(e) => changeLines(noteLines.map((l, j) => (j === i ? { ...l, label: e.target.value } : l)))} className={inputCls} />
              <input aria-label={`${line.label || `Note line ${i + 1}`} amount`} type="number" step="0.01" value={line.amount} disabled={issued}
                onChange={(e) => changeLines(noteLines.map((l, j) => (j === i ? { ...l, amount: e.target.value } : l)))} className={inputCls} />
              {!issued && (
                <button type="button" aria-label={`Remove ${line.label || `note line ${i + 1}`}`} className="text-text-muted hover:text-status-overdue-text p-1"
                  onClick={() => changeLines(noteLines.filter((_, j) => j !== i))}>
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
          {!issued && (
            <button type="button" className={ghostBtn} onClick={() => changeLines([...noteLines, { label: '', amount: '' }])}>Add a line</button>
          )}
        </div>
      </div>

      {calcError && <p role="alert" className="text-sm text-status-overdue-text">{calcError}</p>}

      {shown && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {summaryCards(shown).map(s => (
            <div key={s.label} className={cardCls}>
              <p className="text-xs font-medium uppercase tracking-widest text-text-secondary">{s.label}</p>
              <p className="text-2xl font-bold text-text-primary mt-1">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-widest text-text-secondary">
              <th className="py-2 pr-3 font-medium">Member</th>
              <th className="py-2 pr-3 font-medium text-right">Borrowed this cycle</th>
              <th className="py-2 pr-3 font-medium text-center">Include</th>
              <th className="py-2 pr-3 font-medium text-right">Forced loan</th>
              <th className="py-2 pr-3 font-medium text-right">Interest</th>
              <th className="py-2 font-medium">Kept in bank</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {rows.map((m) => {
              const id = String(m.userId);
              const result = byId.get(id);
              const isExcluded = issued ? m.excluded : excluded.includes(id);
              const forced = result?.forcedAmount || 0;
              const invalid = badKept.some(b => String(b.userId) === id);
              return (
                <tr key={id}>
                  <td className="py-2 pr-3 text-text-primary font-medium">
                    {m.name}
                    {issued && m.loanId && <Link to={`/loans?loan=${m.loanId}`} className="block text-xs font-medium text-brand-primary underline">View loan</Link>}
                  </td>
                  <td className="py-2 pr-3 text-right text-text-primary">{formatK(m.borrowed)}</td>
                  <td className="py-2 pr-3 text-center">
                    <input type="checkbox" aria-label={`Include ${m.name}`} checked={!isExcluded} disabled={issued}
                      onChange={(e) => changeExcluded(e.target.checked ? excluded.filter(x => x !== id) : [...excluded, id])}
                      className="h-4 w-4 rounded border-border-default accent-brand-primary focus:ring-brand-primary" />
                  </td>
                  <td className="py-2 pr-3 text-right font-semibold text-text-primary">{forced > 0 ? formatK(forced) : '—'}</td>
                  <td className="py-2 pr-3 text-right text-text-secondary">{forced > 0 ? formatK(result.interest) : '—'}</td>
                  <td className="py-2">
                    {forced > 0 && (issued ? <span className="text-text-primary">{formatK(m.retainedAmount)}</span> : (
                      <div className="flex items-center gap-2">
                        <input type="number" min="0" step="0.01" max={forced} aria-label={`Kept in bank for ${m.name}`} aria-invalid={invalid}
                          value={retained[id] || ''} placeholder="0.00"
                          onChange={(e) => changeRetained({ ...retained, [id]: e.target.value })}
                          className={`h-12 w-28 border rounded-md px-3 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none ${invalid ? 'border-status-overdue-text' : 'border-border-default'}`} />
                        <button type="button" className="text-xs font-medium text-brand-primary underline whitespace-nowrap"
                          onClick={() => changeRetained({ ...retained, [id]: String(forced) })}>Keep all</button>
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {shown && keptTotal > 0 && (
        <p className="text-sm text-text-secondary">{formatK(keptTotal)} kept in bank, {formatK(noteLinesTotal([{ amount: shown.totals.forced }, { amount: -keptTotal }]))} to pay out.</p>
      )}
      {badKept.length > 0 && (
        <p role="alert" className="text-sm text-status-overdue-text">
          A kept amount cannot be more than the forced loan: {badKept.map(m => m.name).join(', ')}.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-status-overdue-text">{error}</p>}
      {overLend && (
        <div role="alert" className="bg-status-pending-bg text-status-pending-text rounded-md px-3 py-2 text-sm">
          <p className="font-semibold">Over-lend of {formatK(overLend.shortfall)}</p>
          <p className="mt-1">{overLendText(overLend)}</p>
          <label className="flex items-start gap-2 mt-2 text-text-primary cursor-pointer">
            <input type="checkbox" checked={overLendTicked} disabled={busy || bankShort}
              onChange={(e) => setOverLendTicked(e.target.checked)}
              className="h-4 w-4 mt-0.5 rounded border-border-default accent-brand-primary focus:ring-brand-primary" />
            <span>{overLendConfirmLabel(overLend)}</span>
          </label>
        </div>
      )}
      {bankShort && (
        <p role="alert" className="text-sm text-status-overdue-text">
          These loans would pay out {formatK(cashNeeded)} but the bank balance is {formatK(calc.bankBalance)}, so they cannot be issued.
        </p>
      )}
      {confirmedText && (
        <p className="bg-status-pending-bg text-status-pending-text rounded-md px-3 py-2 text-sm">
          {confirmedText}. It came out of money kept for members&apos; loans.
        </p>
      )}

      <div className="flex flex-wrap gap-3 justify-end">
        <button type="button" className={ghostBtn} disabled={!shown} onClick={() => download('excel')}>Export Excel</button>
        <button type="button" className={ghostBtn} disabled={!shown} onClick={() => download('pdf')}>Export PDF</button>
        {!issued && (
          <>
            <button type="button" className={ghostBtn} disabled={!canSave} onClick={save}>Save draft</button>
            <button type="button" className={primaryBtn} disabled={!canIssue} onClick={() => setConfirming(true)}>Issue forced loans</button>
          </>
        )}
      </div>
      {!issued && !savedAndCurrent && calc && <p className="text-xs text-text-secondary text-right">Save the draft before issuing forced loans.</p>}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div role="alertdialog" aria-label="Issue forced loans" className="bg-surface-card rounded-xl p-6 w-full max-w-[400px] mx-4">
            <h2 className="text-lg font-bold text-text-primary">Issue forced loans?</h2>
            <p className="text-sm text-text-secondary mt-2">{issueConfirmText(saved)}</p>
            {overLend && <p className="text-sm text-status-pending-text mt-2">Includes a confirmed over-lend of {formatK(overLend.shortfall)} from money kept for members&apos; loans.</p>}
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" className={ghostBtn} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className={primaryBtn} disabled={busy} onClick={issue}>{busy ? 'Issuing…' : 'Issue loans'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
