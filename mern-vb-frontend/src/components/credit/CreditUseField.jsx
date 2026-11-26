import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import { useAuth } from '../../store/auth';
import { canUseCredit, creditBlockReason, creditSplitText, formatK } from '../../lib/memberCredit';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

// "Credit available K400" with an amount to use. Renders nothing unless this officer
// may apply credit and the member has some. `member` is { username } or { userId };
// `total` is the value of the record being paid for.
export default function CreditUseField({ member, kind, total, value, onChange, refreshKey }) {
  const { user } = useAuth() || {};
  const [info, setInfo] = useState(null);
  const allowed = canUseCredit(user?.role);
  const key = member?.username || member?.userId || '';

  useEffect(() => {
    setInfo(null);
    onChange('');
    if (!allowed || !key) return undefined;
    let cancelled = false;
    axios.get(`${API_BASE_URL}/member-credit/available`, { params: member })
      .then(res => { if (!cancelled) setInfo(res.data); })
      .catch(() => { if (!cancelled) setInfo(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, key, refreshKey]);

  if (!info || !(info.balance > 0)) return null;
  const blocked = creditBlockReason(kind, info);

  return (
    <div className="border border-border-default rounded-md p-3">
      <p className="text-sm font-semibold text-text-primary">Credit available {formatK(info.balance)}</p>
      {blocked ? (
        <p className="text-xs text-text-secondary mt-1">{blocked}</p>
      ) : (
        <>
          <label htmlFor={`credit-use-${kind}`} className={`${labelCls} mt-2`}>Use from credit (ZMW)</label>
          <input id={`credit-use-${kind}`} type="number" min="0" step="0.01" max={info.balance}
            value={value} onChange={(e) => onChange(e.target.value)} placeholder="0.00" className={inputCls} />
          {Number(value) > 0 && <p className="text-xs text-text-secondary mt-1">{creditSplitText(total, value)}</p>}
        </>
      )}
    </div>
  );
}
