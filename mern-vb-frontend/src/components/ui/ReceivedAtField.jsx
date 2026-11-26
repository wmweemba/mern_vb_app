import { nowLusakaInput } from '../../lib/receivedAt';

// Day and time the money actually arrived (UI_SPEC §6 input: h-12, border, radius).
// Always skippable: clearing it (or leaving the time blank) sends nothing. The parent
// owns the value ("YYYY-MM-DDTHH:mm", "YYYY-MM-DDT" or ""). Future times are blocked
// here via `max` and again on the server.
const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

export default function ReceivedAtField({ value = '', onChange, id = 'received-at' }) {
  const [day = '', time = ''] = value.split('T');
  const now = nowLusakaInput();
  const maxTime = day && day === now.slice(0, 10) ? now.slice(11) : undefined;

  const setDay = (d) => onChange(d ? `${d}T${time}` : '');
  const setTime = (t) => onChange(`${day}T${t}`);

  return (
    <div>
      <label htmlFor={`${id}-day`} className={labelCls}>When did the money arrive?</label>
      <div className="flex gap-2">
        <input id={`${id}-day`} type="date" value={day} max={now.slice(0, 10)}
          onChange={(e) => setDay(e.target.value)} className={inputCls} aria-label="Day the money arrived" />
        <input id={`${id}-time`} type="time" value={time} max={maxTime}
          onChange={(e) => setTime(e.target.value)} className={inputCls} aria-label="Time the money arrived" />
      </div>
      <div className="flex items-center justify-between mt-1">
        <p className="text-xs text-text-muted">Zambia time. Leave blank if you don't know.</p>
        {value && (
          <button type="button" onClick={() => onChange('')}
            className="text-xs font-medium text-text-secondary hover:text-text-primary underline">
            Clear
          </button>
        )}
      </div>
      {day && !time && <p className="text-xs text-text-secondary mt-1">Add the time, or clear this to skip it.</p>}
    </div>
  );
}
