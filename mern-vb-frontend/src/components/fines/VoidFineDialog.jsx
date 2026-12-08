import { useState } from 'react';
import axios from 'axios';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { API_BASE_URL } from '../../lib/utils';
import { inputClass, labelClass, btnGhost, btnDestructive } from './fineDialogClasses';

export default function VoidFineDialog({ fine: voidingFine, onClose, onDone }) {
  const [cancelReason, setCancelReason] = useState('');
  const [voidLoading, setVoidLoading] = useState(false);
  const [voidError, setVoidError] = useState('');

  const handleVoid = async () => {
    if (!cancelReason.trim()) {
      setVoidError('Please provide a reason for voiding this fine');
      return;
    }
    setVoidLoading(true);
    setVoidError('');
    try {
      await axios.put(`${API_BASE_URL}/payments/fines/${voidingFine._id}/void`, { cancelReason });
      onClose();
      onDone();
    } catch (err) {
      setVoidError(err.response?.data?.error || 'Failed to void fine');
    } finally {
      setVoidLoading(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Void Fine — {voidingFine.userId?.name}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-text-primary mb-3">
          Amount: <strong>K{Number(voidingFine.amount).toLocaleString()}</strong>
          {voidingFine.paid && (
            <span className="ml-2 font-medium" style={{ color: '#B85A00' }}>(Paid — bank balance will be reversed)</span>
          )}
        </p>
        <div>
          <label className={labelClass}>Cancel Reason <span className="text-status-overdue-text">*</span></label>
          <textarea
            value={cancelReason}
            onChange={e => setCancelReason(e.target.value)}
            className={`${inputClass} min-h-[80px] resize-none`}
            placeholder="Explain why this fine is being voided…"
          />
        </div>
        {voidError && <p className="text-status-overdue-text text-xs mt-1">{voidError}</p>}
        <div className="flex gap-3 mt-4">
          <button className={btnDestructive} disabled={voidLoading} onClick={handleVoid}>
            {voidLoading ? 'Voiding…' : 'Void Fine'}
          </button>
          <button className={btnGhost} onClick={onClose} disabled={voidLoading}>
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
