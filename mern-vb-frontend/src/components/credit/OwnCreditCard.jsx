import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import { formatK, RETAINED } from '../../lib/memberCredit';
import MemberCreditDrawer from './MemberCreditDrawer';

// The signed-in person's own credit. Renders nothing until they have credit history.
export default function OwnCreditCard() {
  const [credit, setCredit] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => axios.get(`${API_BASE_URL}/member-credit/me`)
      .then(res => { if (!cancelled) setCredit(res.data?.history?.length ? res.data : null); })
      .catch(() => { if (!cancelled) setCredit(null); });
    load();
    window.addEventListener('loanDataChanged', load);
    return () => { cancelled = true; window.removeEventListener('loanDataChanged', load); };
  }, []);

  if (!credit) return null;
  const retained = credit.retained || [];
  const hasCreditHistory = credit.history.some(r => r.purpose !== RETAINED);
  return (
    <>
      <div className="bg-surface-card rounded-xl border border-border-default px-4 py-3 mb-4 flex items-center justify-between">
        <div className="space-y-1">
          {hasCreditHistory && (
            <p className="text-sm text-text-primary">Your credit: <span className="font-bold">{formatK(credit.balance)}</span></p>
          )}
          {retained.map(r => (
            <p key={r.loanId} className="text-sm text-text-primary">
              Loan money kept in bank: <span className="font-bold">{formatK(r.balance)}</span>
              <span className="text-text-secondary"> (loan of {formatK(r.loanAmount)})</span>
            </p>
          ))}
          {!hasCreditHistory && retained.length === 0 && <p className="text-sm text-text-secondary">Loan money kept in bank: K0</p>}
        </div>
        <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium text-brand-primary underline">View history</button>
      </div>
      <MemberCreditDrawer open={open} onClose={() => setOpen(false)} own />
    </>
  );
}
