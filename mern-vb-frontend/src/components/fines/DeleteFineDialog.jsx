import { useState } from 'react';
import axios from 'axios';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { API_BASE_URL } from '../../lib/utils';
import { btnGhost, btnDestructive } from './fineDialogClasses';

export default function DeleteFineDialog({ fine: deletingFine, onClose, onDone }) {
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const handleDelete = async () => {
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await axios.delete(`${API_BASE_URL}/payments/fines/${deletingFine._id}`);
      onClose();
      onDone();
    } catch (err) {
      setDeleteError(err.response?.data?.error || 'Failed to delete fine');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={() => onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Fine</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-text-primary mb-2">
          Permanently delete fine of <strong>K{Number(deletingFine.amount).toLocaleString()}</strong> for{' '}
          <strong>{deletingFine.userId?.name}</strong>?
        </p>
        {deletingFine.paid && !deletingFine.cancelled && (
          <p className="text-sm font-medium mb-3" style={{ color: '#B85A00' }}>
            This fine was paid. The collected amount will be reversed from the bank balance.
          </p>
        )}
        {deleteError && <p className="text-status-overdue-text text-xs mb-2">{deleteError}</p>}
        <div className="flex gap-3 mt-2">
          <button className={btnDestructive} disabled={deleteLoading} onClick={handleDelete}>
            {deleteLoading ? 'Deleting…' : 'Delete'}
          </button>
          <button className={btnGhost} onClick={() => onClose()} disabled={deleteLoading}>
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
