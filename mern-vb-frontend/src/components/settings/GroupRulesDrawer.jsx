import { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import SlideoverDrawer from '../ui/SlideoverDrawer';
import Select from '../ui/Select';
import { API_BASE_URL } from '../../lib/utils';
import { buildRulesPayload, formFromSettings, validateRulesForm } from '../../lib/groupRules';

// Settings only (docs/plan_kamesha_demo.md Phase A): nothing in the app reads these
// yet. Every default matches today's behaviour. Penalty amounts are blank until the
// group sets them; there are no built-in figures.

const inputClass = 'w-full border border-border-default rounded-md px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary';
const labelClass = 'text-xs font-medium uppercase tracking-widest text-text-secondary mb-1.5';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function GroupRulesDrawer({ open, onClose, onSaved, settings }) {
  const [form, setForm] = useState(formFromSettings(null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (settings && open) {
      setForm(formFromSettings(settings));
      setError(null);
    }
  }, [settings, open]);

  const set = (patch) => setForm(f => ({ ...f, ...patch }));
  const setPenalty = (patch) => setForm(f => ({ ...f, penalty: { ...f.penalty, ...patch } }));
  const setBand = (i, patch) => setForm(f => ({ ...f, bands: f.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) }));

  async function handleSubmit(e) {
    e.preventDefault();
    const problem = validateRulesForm(form);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await axios.put(`${API_BASE_URL}/group-settings`, buildRulesPayload(form));
      toast.success('Group rules updated');
      onSaved(res.data.settings);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to update. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <button
      type="submit"
      form="group-rules-form"
      disabled={saving}
      className="w-full bg-brand-primary hover:bg-brand-hover text-white font-semibold rounded-md px-5 py-3 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
    >
      {saving ? 'Saving…' : 'Save Changes'}
    </button>
  );

  const p = form.penalty;
  return (
    <SlideoverDrawer open={open} onClose={onClose} title="Edit Group Rules" footer={footer}>
      <form id="group-rules-form" onSubmit={handleSubmit}>
        {error && (
          <div className="bg-status-overdue-bg border border-status-overdue-text/30 text-status-overdue-text text-sm rounded-md px-3 py-2 mb-4">
            {error}
          </div>
        )}
        <div className="space-y-4">
          <div>
            <p className={labelClass}>Forced Borrowing</p>
            <Select value={form.forcedBorrowing} onChange={(e) => set({ forcedBorrowing: e.target.value })}>
              <option value="none">None</option>
              <option value="threshold">Threshold (members below it must borrow)</option>
            </Select>
          </div>
          <div>
            <p className={labelClass}>Threshold Rounding Step (K)</p>
            <input type="number" min="1" step="any" value={form.thresholdRoundingStep}
              onChange={(e) => set({ thresholdRoundingStep: e.target.value })} className={inputClass} required />
            <p className="text-xs text-text-muted mt-1">The threshold is always rounded up to a multiple of this. Must be above 0.</p>
          </div>
          <div>
            <p className={labelClass}>Savings Interest</p>
            <Select value={form.savingsInterest} onChange={(e) => set({ savingsInterest: e.target.value })}>
              <option value="flat_once">Flat, once per deposit</option>
              <option value="time_weighted">Time-weighted (months left in cycle)</option>
            </Select>
            <p className="text-xs text-text-muted mt-1">Cannot be changed once this cycle has transactions.</p>
          </div>
          <div>
            <p className={labelClass}>Interest on Loans in Arrears</p>
            <Select value={form.arrearsInterest} onChange={(e) => set({ arrearsInterest: e.target.value })}>
              <option value="schedule">Follow the loan schedule</option>
              <option value="previous_balance">Previous balance (excluding last penalty)</option>
            </Select>
            <p className="text-xs text-text-muted mt-1">Cannot be changed once this cycle has transactions.</p>
          </div>

          <div className="border-t border-border-default pt-4">
            <p className={labelClass}>Loan Term by Amount</p>
            <p className="text-xs text-text-muted mb-2">Leave empty to use the default loan duration. Leave "Up to" blank on the last row for an open-ended top band.</p>
            <div className="space-y-2">
              {form.bands.map((b, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="number" min="1" step="any" placeholder="Up to (K), blank = and above" value={b.maxAmount}
                    onChange={(e) => setBand(i, { maxAmount: e.target.value })} className={inputClass} />
                  <input type="number" min="1" max="12" step="1" placeholder="Months" value={b.months}
                    onChange={(e) => setBand(i, { months: e.target.value })} className={`${inputClass} max-w-[7rem]`} required />
                  <button type="button" onClick={() => set({ bands: form.bands.filter((_, j) => j !== i) })}
                    className="text-xs text-status-overdue-text px-2 py-1 hover:underline">Remove</button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => set({ bands: [...form.bands, { maxAmount: '', months: '' }] })}
              className="mt-2 border border-border-default text-text-primary rounded-full px-3 py-1 text-xs font-medium hover:bg-surface-page transition-colors">
              Add band
            </button>
          </div>

          <div className="border-t border-border-default pt-4">
            <label className="flex items-center gap-2 text-sm text-text-primary cursor-pointer">
              <input type="checkbox" checked={p.enabled} onChange={(e) => setPenalty({ enabled: e.target.checked })}
                className="h-4 w-4 rounded border-border-default text-brand-primary focus:ring-brand-primary" />
              Automatic penalties
            </label>
            <p className="text-xs text-text-muted mt-1">Off by default. To turn on, fill in every field below; there are no built-in amounts. The late fee is charged per late item.</p>
            <div className="space-y-3 mt-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className={labelClass}>Meeting day</p>
                  <Select value={p.weekday} onChange={(e) => setPenalty({ weekday: e.target.value })}>
                    <option value="">Select</option>
                    {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                  </Select>
                </div>
                <div>
                  <p className={labelClass}>Which one</p>
                  <Select value={p.nth} onChange={(e) => setPenalty({ nth: e.target.value })}>
                    <option value="">Select</option>
                    {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{['1st', '2nd', '3rd', '4th', '5th'][n - 1]} of the month</option>)}
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className={labelClass}>Deadline: days before</p>
                  <input type="number" min="0" max="6" step="1" value={p.deadlineDays} onChange={(e) => setPenalty({ deadlineDays: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <p className={labelClass}>Deadline time</p>
                  <input type="time" value={p.deadlineTime} onChange={(e) => setPenalty({ deadlineTime: e.target.value })} className={inputClass} />
                </div>
              </div>
              <div>
                <p className={labelClass}>Non-payment cutoff (meeting day)</p>
                <input type="time" value={p.cutoffTime} onChange={(e) => setPenalty({ cutoffTime: e.target.value })} className={inputClass} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className={labelClass}>Late fee per item (K)</p>
                  <input type="number" min="0" step="any" value={p.latePaymentFee} onChange={(e) => setPenalty({ latePaymentFee: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <p className={labelClass}>Missed savings (K)</p>
                  <input type="number" min="0" step="any" value={p.missedSavingsFine} onChange={(e) => setPenalty({ missedSavingsFine: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <p className={labelClass}>Missed instalment (%)</p>
                  <input type="number" min="0" max="100" step="any" value={p.missedInstalmentRate} onChange={(e) => setPenalty({ missedInstalmentRate: e.target.value })} className={inputClass} />
                </div>
                <div>
                  <p className={labelClass}>End of schedule (K)</p>
                  <input type="number" min="0" step="any" value={p.endOfScheduleFine} onChange={(e) => setPenalty({ endOfScheduleFine: e.target.value })} className={inputClass} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>
    </SlideoverDrawer>
  );
}
