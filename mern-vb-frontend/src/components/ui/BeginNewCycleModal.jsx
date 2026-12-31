import React, { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from './dialog';
import { Button } from './button';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import { lusakaToday } from '../../lib/receivedAt';
import { formatK } from '../../lib/memberCredit';

const inputCls = 'h-12 w-full border border-border-default rounded-md px-3.5 text-sm text-text-primary bg-surface-card focus:border-brand-primary focus:outline-none transition-colors placeholder:text-text-muted';
const labelCls = 'block text-xs font-medium uppercase tracking-widest text-text-secondary mb-1';

const ENTRY_LABELS = {
  saving: 'Savings',
  loan: 'Loans',
  loan_payment: 'Loan repayments',
  payment: 'Payments',
  fine: 'Fine payments',
  unpaid_fine: 'Unpaid fines',
  payout: 'Payouts',
  contribution: 'Contributions',
  social_fund_credit: 'Social fund money in',
  social_fund_debit: 'Social fund money out',
  fund_credit: 'Fund money in',
  fund_debit: 'Fund money out',
  member_credit: 'Member credit',
  credit_applied: 'Member credit used',
};

// The API sends UTC midnight of the day, so only the date part is read: converting the
// instant would show the previous day west of UTC.
const formatDay = (iso) => dayjs(iso.slice(0, 10)).format('D MMM YYYY');

const formatTotal = (total) => (total < 0 ? `-${formatK(-total)}` : formatK(total));

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

// Mounted only while open, so every way of closing starts the next opening from scratch.
const BeginNewCycleModal = (props) => (props.isOpen ? <NewCycleDialog {...props} /> : null);

const NewCycleDialog = ({ isOpen, onClose, onSuccess }) => {
  const [isProcessing, setIsProcessing] = useState(false);
  const [step, setStep] = useState(1); // 1: Confirmation, 2: Processing, 3: Complete

  const [startDate, setStartDate] = useState(() => lusakaToday());
  const [preview, setPreview] = useState(null); // { date, startDate, endDate, laterEntries }
  const [previewError, setPreviewError] = useState(null); // { message, canRetry }
  const [retryCount, setRetryCount] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const closeTimer = useRef(null);
  const finished = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!startDate) return undefined;
    let cancelled = false;
    axios.get(`${API_BASE_URL}/cycle/begin-new-cycle/preview`, {
      params: { startDate },
      headers: authHeaders(),
    }).then(({ data }) => {
      if (!cancelled) setPreview({ ...data, date: startDate });
    }).catch((error) => {
      if (cancelled) return;
      const message = error.response?.data?.error;
      setPreviewError({
        message: message || 'Could not check this date.',
        canRetry: !message || error.response.status !== 400,
      });
    });
    return () => { cancelled = true; };
  }, [startDate, retryCount]);

  const currentPreview = preview?.date === startDate ? preview : null;
  const laterEntries = currentPreview?.laterEntries || [];
  const canSubmit = !!startDate && !!currentPreview && !previewError
    && (laterEntries.length === 0 || confirmed) && !isProcessing;

  const handleDateChange = (e) => {
    setStartDate(e.target.value);
    setPreview(null);
    setPreviewError(null);
    setConfirmed(false);
  };

  const handleRetry = () => {
    setPreviewError(null);
    setRetryCount((n) => n + 1);
  };

  // Close button and timer both land here; the parent must hear about success once.
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    clearTimeout(closeTimer.current);
    onClose();
    onSuccess();
  };

  const handleBeginNewCycle = async () => {
    if (step !== 1 || !canSubmit) return;

    setIsProcessing(true);
    setStep(2);

    try {
      const response = await axios.post(`${API_BASE_URL}/cycle/begin-new-cycle`, {
        startDate,
        confirmLaterEntries: laterEntries.length > 0 && confirmed,
      }, {
        headers: authHeaders()
      });

      const { cycleNumber, backupReports } = response.data;

      if (backupReports) {
        downloadReport('loans_backup.csv', backupReports.loansCSV);
        downloadReport('savings_backup.csv', backupReports.savingsCSV);
        downloadReport('transactions_backup.csv', backupReports.transactionsCSV);
        downloadReport('fines_backup.csv', backupReports.finesCSV);
      }

      setStep(3);
      setIsProcessing(false);
      toast.success(`New cycle ${cycleNumber} has been successfully initiated!`);

      if (mounted.current) closeTimer.current = setTimeout(finish, 3000);

    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to begin new cycle');
      const later = error.response?.status === 409 && error.response.data?.laterEntries;
      if (later) {
        setPreview((p) => p && { ...p, laterEntries: later });
        setConfirmed(false);
      }
      setIsProcessing(false);
      setStep(1);
    }
  };

  const downloadReport = (filename, csvContent) => {
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };

  const handleClose = () => {
    if (isProcessing) return;
    if (step === 3) finish();
    else onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-status-overdue-text">
            {step === 1 && '⚠️ Begin New Cycle'}
            {step === 2 && '🔄 Processing New Cycle'}
            {step === 3 && '✅ New Cycle Complete'}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {step === 1 && (
            <>
              <div>
                <label htmlFor="new-cycle-start-date" className={labelCls}>New cycle start date</label>
                <input
                  id="new-cycle-start-date"
                  type="date"
                  value={startDate}
                  max={lusakaToday()}
                  onChange={handleDateChange}
                  className={inputCls}
                />
                <p className="text-xs text-text-secondary mt-1">
                  Penalty review counts months from this date, so an earlier start can propose missed-savings fines for earlier months.
                </p>
                {currentPreview && (
                  <p className="text-sm text-text-primary mt-2">
                    New cycle: <strong>{formatDay(currentPreview.startDate)}</strong> to <strong>{formatDay(currentPreview.endDate)}</strong>
                  </p>
                )}
                {previewError && (
                  <div className="mt-2">
                    <p role="alert" className="text-sm text-status-overdue-text">{previewError.message}</p>
                    {previewError.canRetry && (
                      <Button variant="outline" size="sm" className="mt-2" onClick={handleRetry}>
                        Try again
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {laterEntries.length > 0 && (
                <div className="bg-status-pending-bg text-status-pending-text rounded-lg p-3 text-sm">
                  <p role="status">These entries are dated on or after the start date and will be archived in the old cycle.</p>
                  <ul className="mt-2 space-y-1">
                    {laterEntries.map(({ type, count, total }) => (
                      <li key={type}>
                        • {ENTRY_LABELS[type] || type}: {count} {count === 1 ? 'entry' : 'entries'}, {formatTotal(total)}
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-2 mt-3 text-text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      className="h-4 w-4 shrink-0 mt-0.5 rounded border-border-default accent-brand-primary focus:ring-brand-primary"
                    />
                    <span>These stay in the old cycle. I will not enter them again.</span>
                  </label>
                </div>
              )}

              <div className="bg-[#FDECEA] border border-status-overdue-text/20 rounded-lg p-4">
                <h3 className="font-semibold text-status-overdue-text mb-2">
                  This action will reset the entire banking cycle
                </h3>
                <ul className="text-sm text-status-overdue-text/80 space-y-1">
                  <li>• All current loans will be reset to zero</li>
                  <li>• All savings balances will be reset to zero</li>
                  <li>• All fines will be cleared</li>
                  <li>• Bank balance will be reset to zero</li>
                  <li>• Historical data will be preserved for reports</li>
                </ul>
              </div>

              <div className="bg-brand-light border border-brand-primary/20 rounded-lg p-4">
                <h3 className="font-semibold text-brand-primary mb-2">
                  Before proceeding, backup reports will be generated:
                </h3>
                <ul className="text-sm text-brand-primary/80 space-y-1">
                  <li>• Loans report (CSV)</li>
                  <li>• Savings report (CSV)</li>
                  <li>• Transactions report (CSV)</li>
                  <li>• Fines report (CSV)</li>
                </ul>
              </div>

              <div className="bg-[#FFF0E0] border border-[#B85A00]/20 rounded-lg p-3">
                <p className="text-sm text-[#B85A00]">
                  <strong>Warning:</strong> This action cannot be undone. Make sure all end-of-cycle activities are complete.
                </p>
              </div>
            </>
          )}

          {step === 2 && (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-primary mx-auto mb-4" />
              <p className="text-text-primary font-medium">Processing new cycle…</p>
              <p className="text-sm text-text-secondary mt-2">Generating backup reports and resetting balances</p>
            </div>
          )}

          {step === 3 && (
            <div className="text-center py-8">
              <div className="text-6xl mb-4">✅</div>
              <p className="text-lg font-semibold text-[#2D7A2D] mb-2">New Cycle Initiated Successfully!</p>
              <p className="text-sm text-text-secondary">Backup reports have been downloaded</p>
              <p className="text-sm text-text-muted mt-1">This dialog will close automatically</p>
            </div>
          )}
        </div>

        <DialogFooter>
          {step === 1 && (
            <>
              <Button variant="outline" onClick={handleClose}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleBeginNewCycle}
                disabled={!canSubmit}
              >
                Begin New Cycle
              </Button>
            </>
          )}
          {step === 2 && (
            <p className="text-sm text-text-secondary w-full text-center">
              Please wait while the new cycle is being processed…
            </p>
          )}
          {step === 3 && (
            <Button onClick={handleClose} className="w-full">
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default BeginNewCycleModal;
