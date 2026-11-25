import { nowLusakaInput } from '../../lib/receivedAt';

// Date and time the money actually arrived (UI_SPEC §6 input: h-12, border, radius).
// Defaults to now (Zambia time); the parent owns the value. Future times are blocked
// here via `max` and again on the server.
const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

export default function ReceivedAtField({ value, onChange, id = 'received-at' }) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>When did the money arrive?</label>
      <input
        id={id}
        type="datetime-local"
        value={value}
        max={nowLusakaInput()}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
        required
      />
      <p className="text-xs text-text-muted mt-1">Zambia time. Used to tell on-time from late payments.</p>
    </div>
  );
}
