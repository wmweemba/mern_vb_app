import { useState } from 'react';
import axios from 'axios';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { API_BASE_URL } from '../../lib/utils';
import { inputClass, labelClass, btnPrimary, btnGhost } from './fineDialogClasses';

export default function EditFineDialog({ fine: editingFine, onClose, onDone }) {
  const [editForm, setEditForm] = useState({ amount: editingFine.amount, note: editingFine.note || '' });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState('');

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setEditLoading(true);
    setEditError('');
    try {
      await axios.patch(`${API_BASE_URL}/payments/fines/${editingFine._id}`, editForm);
      onClose();
      onDone();
    } catch (err) {
      setEditError(err.response?.data?.error || 'Failed to update fine');
    } finally {
      setEditLoading(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={() => onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Fine — {editingFine.userId?.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleEditSubmit} className="flex flex-col gap-4 mt-2">
          <div>
            <label className={labelClass}>Amount (K)</label>
            <input
              type="number"
              min="0"
              value={editForm.amount}
              onChange={e => setEditForm({ ...editForm, amount: e.target.value })}
              className={inputClass}
              required
            />
          </div>
          <div>
            <label className={labelClass}>Reason / Notes</label>
            <textarea
              value={editForm.note}
              onChange={e => setEditForm({ ...editForm, note: e.target.value })}
              className={`${inputClass} min-h-[80px] resize-none`}
              placeholder="Reason for fine…"
            />
          </div>
          {editError && <p className="text-status-overdue-text text-xs">{editError}</p>}
          <div className="flex gap-3 mt-1">
            <button type="submit" className={btnPrimary} disabled={editLoading}>
              {editLoading ? 'Saving…' : 'Save Changes'}
            </button>
            <button type="button" className={btnGhost} onClick={() => onClose()}>
              Cancel
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
