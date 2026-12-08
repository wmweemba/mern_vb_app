import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { Ban, Pencil, Trash2 } from 'lucide-react';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';
import Select from '../components/ui/Select';
import DownloadButtons from '../components/reports/DownloadButtons';
import ResponsiveReportTable from '../components/reports/ResponsiveReportTable';
import { Header, StatCards } from '../components/reports/ReportLayout';
import EditFineDialog from '../components/fines/EditFineDialog';
import VoidFineDialog from '../components/fines/VoidFineDialog';
import DeleteFineDialog from '../components/fines/DeleteFineDialog';
import { formatReportDate } from '../lib/export';
import {
  STATUS_LABEL, fineStatus, filterFines, fineTotals, fineStats, memberOptions, dateOptions, downloadFines,
} from '../lib/fines';

const BADGE = {
  paid: 'bg-status-paid-bg text-status-paid-text',
  unpaid: 'bg-status-pending-bg text-status-pending-text',
  voided: 'bg-surface-page text-text-secondary',
};
const DIALOGS = { edit: EditFineDialog, void: VoidFineDialog, delete: DeleteFineDialog };
const iconBtn = 'w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-md transition-colors';

function Status({ fine }) {
  const status = fineStatus(fine);
  return (
    <div className="flex flex-col items-end md:items-start gap-1 py-1">
      <span className={`${BADGE[status]} rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide`}>
        {STATUS_LABEL[status]}
      </span>
      {fine.cancelled && fine.cancelReason && (
        <span className="text-xs text-text-secondary break-words">{fine.cancelReason}</span>
      )}
    </div>
  );
}

function Actions({ fine, onAction }) {
  const who = fine.userId?.name || 'member';
  const button = (action, label, Icon, tone) => (
    <button
      type="button"
      title={`${label} fine`}
      aria-label={`${label} fine for ${who}`}
      className={`${iconBtn} ${tone}`}
      onClick={() => onAction(action, fine)}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );
  const plain = 'text-text-secondary hover:bg-surface-page';
  return (
    <div className="flex items-center justify-end md:justify-start gap-1">
      {!fine.paid && !fine.cancelled && button('edit', 'Edit', Pencil, plain)}
      {!fine.cancelled && button('void', 'Void', Ban, plain)}
      {button('delete', 'Delete', Trash2, 'text-status-overdue-text hover:bg-status-overdue-bg')}
    </div>
  );
}

export default function Fines() {
  const { user } = useAuth();
  const isOfficer = ['admin', 'loan_officer', 'treasurer'].includes(user?.role);
  const [params, setParams] = useSearchParams();
  const [fines, setFines] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [dialog, setDialog] = useState(null); // { action, fine }

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await axios.get(`${API_BASE_URL}/payments/fines`);
      setFines(res.data);
    } catch {
      setError('Failed to load fines');
    }
  }, []);

  useEffect(() => {
    load();
    // Fines issued or paid from the action modals while this page is open.
    const events = ['finesChanged', 'loanDataChanged'];
    events.forEach(e => window.addEventListener(e, load));
    return () => events.forEach(e => window.removeEventListener(e, load));
  }, [load]);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const all = fines || [];
  const members = memberOptions(all);
  const dates = dateOptions(all);
  // A selection that no longer exists (e.g. its last fine was deleted) falls back to "all".
  const member = isOfficer && members.some(m => m.id === params.get('member')) ? params.get('member') : '';
  const status = STATUS_LABEL[params.get('status')] ? params.get('status') : '';
  const date = dates.includes(params.get('date')) ? params.get('date') : '';

  // The cards ignore the status filter so paid, unpaid and voided stay comparable.
  const scoped = filterFines(all, { member, date });
  const shown = filterFines(scoped, { status });

  const download = (format) => {
    setBusy(format);
    try {
      downloadFines({
        fines: shown,
        isOfficer,
        groupName: user?.groupName,
        format,
        filterLabel: [
          members.find(m => m.id === member)?.name,
          STATUS_LABEL[status],
          date && `Issued ${date}`,
        ].filter(Boolean).join(', ') || 'All fines',
      });
    } catch (err) {
      setError('Download failed: ' + err.message);
    } finally {
      setBusy(null);
    }
  };

  const columns = [
    ...(isOfficer ? [{ key: 'member', label: 'Member', mobilePrimary: true }] : []),
    { key: 'amount', label: 'Amount', money: true },
    { key: 'reason', label: 'Reason' },
    { key: 'issued', label: 'Issued', nowrap: true, mobilePrimary: !isOfficer },
    { key: 'status', label: 'Status' },
    ...(isOfficer ? [{ key: 'actions', label: 'Actions' }] : []),
  ];
  const rows = shown.map(f => ({
    id: f._id,
    member: f.userId?.name || '—',
    amount: f.amount,
    reason: f.note || '—',
    issued: formatReportDate(f.issuedAt) || '—',
    status: <Status fine={f} />,
    actions: <Actions fine={f} onAction={(action, fine) => setDialog({ action, fine })} />,
  }));

  const ActiveDialog = dialog && DIALOGS[dialog.action];

  return (
    <div className="p-4 w-full max-w-6xl mx-auto">
      <Header title="Fines & Penalties" subtitle={isOfficer ? 'All member fines' : 'Your fines'}>
        {fines && <DownloadButtons onExcel={() => download('excel')} onPdf={() => download('pdf')} busy={busy} />}
      </Header>

      {error && <div className="text-status-overdue-text text-sm mb-3">{error}</div>}
      {!fines && !error && <div className="text-text-secondary text-sm">Loading…</div>}

      {fines && (
        <>
          <StatCards stats={fineStats(fineTotals(scoped))} />
          <div className="bg-surface-card rounded-lg p-4">
            <div className="flex flex-col sm:flex-row gap-2 mb-3">
              {isOfficer && (
                <Select aria-label="Member" className="sm:w-56" value={member} onChange={(e) => setParam('member', e.target.value)}>
                  <option value="">All members</option>
                  {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              )}
              <Select aria-label="Status" className="sm:w-44" value={status} onChange={(e) => setParam('status', e.target.value)}>
                <option value="">All statuses</option>
                {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
              <Select aria-label="Issue date" className="sm:w-44" value={date} onChange={(e) => setParam('date', e.target.value)}>
                <option value="">All issue dates</option>
                {dates.map(d => <option key={d} value={d}>{d}</option>)}
              </Select>
            </div>
            <ResponsiveReportTable
              columns={columns}
              rows={rows}
              rowKey="id"
              emptyText={all.length ? 'No fines match these filters.' : 'No fines yet.'}
            />
          </div>
        </>
      )}

      {ActiveDialog && <ActiveDialog fine={dialog.fine} onClose={() => setDialog(null)} onDone={load} />}
    </div>
  );
}
