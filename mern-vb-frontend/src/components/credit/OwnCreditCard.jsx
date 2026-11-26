import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import { formatK } from '../../lib/memberCredit';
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
  return (
    <>
      <div className="bg-surface-card rounded-xl border border-border-default px-4 py-3 mb-4 flex items-center justify-between">
        <p className="text-sm text-text-primary">Your credit: <span className="font-bold">{formatK(credit.balance)}</span></p>
        <button type="button" onClick={() => setOpen(true)} className="text-sm font-medium text-brand-primary underline">View history</button>
      </div>
      <MemberCreditDrawer open={open} onClose={() => setOpen(false)} own />
    </>
  );
}
