import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from './dialog';
import { Button } from './button';
import { API_BASE_URL } from '../../lib/utils';

// Confirmation (UI_SPEC 6.18). The server says what blocks removal and what to warn about.
export default function RemoveMemberModal({ member, onClose, onRemoved }) {
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    axios.get(`${API_BASE_URL}/users/${member._id}/removal-check`)
      .then(res => { if (!cancelled) setCheck(res.data); })
      .catch(err => { if (!cancelled) setError(err?.response?.data?.error || 'Could not check this member.'); });
    return () => { cancelled = true; };
  }, [member._id]);

  const blocked = check?.blockers.length > 0;

  async function handleRemove() {
    setRemoving(true);
    setError('');
    try {
      await axios.delete(`${API_BASE_URL}/users/${member._id}`);
      toast.success(`${member.name} removed.`);
      onRemoved();
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to remove member.');
      setRemoving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !removing) onClose(); }}>
      <DialogContent className="max-w-[400px] max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Remove {member.name}?</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm text-text-secondary">
          {!check && !error && <p>Checking their records…</p>}
          {blocked && (
            <>
              <p>This member cannot be removed yet:</p>
              <ul className="list-disc pl-5 space-y-1 text-status-overdue-text">
                {check.blockers.map(b => <li key={b}>{b}</li>)}
              </ul>
            </>
          )}
          {check && !blocked && (
            <>
              <p>They will lose access to the group. Their past records are kept, and you can invite them again later.</p>
              {check.warnings.map(w => (
                <p key={w} className="rounded-lg px-3 py-2 bg-status-pending-bg text-status-pending-text">{w}</p>
              ))}
            </>
          )}
          {error && <p className="rounded-lg px-3 py-2 bg-status-overdue-bg text-status-overdue-text">{error}</p>}
        </div>
        <DialogFooter className="gap-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={removing}>
            {blocked ? 'Close' : 'Cancel'}
          </Button>
          {check && !blocked && (
            <Button
              type="button"
              onClick={handleRemove}
              disabled={removing}
              className="bg-status-overdue-bg border border-status-overdue-text text-status-overdue-text font-semibold hover:bg-status-overdue-bg"
            >
              {removing ? 'Removing…' : 'Remove member'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
