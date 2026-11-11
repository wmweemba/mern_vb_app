import React, { useState, useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';
import Select from '../components/ui/Select';
import CyclePicker from '../components/reports/CyclePicker';
import DownloadButtons from '../components/reports/DownloadButtons';
import ResponsiveReportTable from '../components/reports/ResponsiveReportTable';
import { GHOST_BTN } from '../components/reports/buttonClasses';
import { REPORTS, columnsFor, downloadReport } from '../lib/reportDefinitions';
import { runItemisedDownload } from '../lib/reportDownloads';

const money = (v) => `K${Number(v || 0).toLocaleString()}`;
const cardCls = 'bg-surface-card rounded-lg p-4';
const OFFICER_ONLY = 'Only officers can view this report.';

// Desktop columns match the card count so no card sits alone on its own row.
const STAT_COLS = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 5: 'md:grid-cols-3 lg:grid-cols-5' };

function StatCards({ stats }) {
  const odd = stats.length % 2 === 1;
  return (
    <div className={`grid grid-cols-2 ${STAT_COLS[stats.length] || 'md:grid-cols-4'} gap-3 mb-4`}>
      {stats.map((s, i) => (
        // On mobile (2 columns) an odd last card spans the full row instead of sitting alone.
        <div key={s.label} className={`${cardCls} ${odd && i === stats.length - 1 ? 'col-span-2 md:col-span-1' : ''}`}>
          <div className="text-xs font-medium uppercase tracking-widest text-text-secondary">{s.label}</div>
          <div className="text-2xl font-bold text-text-primary mt-1 break-words">{s.value}</div>
        </div>
      ))}
    </div>
  );
}

function Header({ title, subtitle, children }) {
  return (
    <div className="mb-4">
      <Link to="/reports" className="text-sm text-text-secondary hover:text-text-primary">← Reports</Link>
      <div className={`${cardCls} mt-2 flex flex-col md:flex-row md:items-center md:justify-between gap-3`}>
        <div>
          <h1 className="text-xl font-bold text-text-primary">{title}</h1>
          {subtitle && <p className="text-sm text-text-secondary">{subtitle}</p>}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">{children}</div>
      </div>
    </div>
  );
}

function NotFound({ text }) {
  return (
    <div className="p-4 w-full max-w-6xl mx-auto">
      <div className="bg-surface-card border border-dashed border-border-dashed rounded-lg px-6 py-8 text-center text-sm text-text-secondary">
        <p className="mb-3">{text}</p>
        <Link to="/reports" className="text-brand-primary font-semibold">Back to reports</Link>
      </div>
    </div>
  );
}

// loans | savings | transactions
function StandardReport({ reportKey }) {
  const { user } = useAuth();
  const def = REPORTS[reportKey];
  const [params, setParams] = useSearchParams();
  const cycle = params.get('cycle') || 'current';
  const type = params.get('type') || '';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [showLines, setShowLines] = useState(false);
  const [busy, setBusy] = useState(null);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v && v !== 'current') next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const q = new URLSearchParams({
      reportType: def.endpointType,
      cycleType: cycle === 'current' ? 'current' : 'historical',
      format: 'json',
    });
    if (cycle !== 'current') q.set('cycleNumber', cycle);
    if (reportKey === 'transactions' && type) q.set('type', type);
    axios.get(`${API_BASE_URL}/reports/enhanced?${q}`)
      .then(res => { if (!cancelled) setData(res.data); })
      .catch(err => { if (!cancelled) setError(err.response?.data?.error || err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [def, reportKey, cycle, type]);

  const download = (format) => {
    setBusy(format);
    try {
      downloadReport(reportKey, data, {
        groupName: user?.groupName,
        format,
        cycleLabel: [data.reportTitle, type && data.types?.find(t => t.value === type)?.label].filter(Boolean).join(' | '),
      });
    } catch (err) {
      setError('Download failed: ' + err.message);
    } finally {
      setBusy(null);
    }
  };

  const columns = data ? columnsFor(reportKey, data) : [];

  return (
    <div className="p-4 w-full max-w-6xl mx-auto">
      <Header title={def.title} subtitle={data?.reportTitle}>
        <CyclePicker value={cycle} onChange={(v) => setParam('cycle', v)} className="sm:w-48" />
        {reportKey === 'transactions' && (
          <Select
            aria-label="Type"
            className="sm:w-48"
            value={type}
            onChange={(e) => setParam('type', e.target.value)}
          >
            <option value="">All types</option>
            {(data?.types || []).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
        )}
        {data && <DownloadButtons onExcel={() => download('excel')} onPdf={() => download('pdf')} busy={busy} />}
      </Header>

      {error && <div className="text-status-overdue-text text-sm mb-3">{error}</div>}
      {loading && !data && <div className="text-text-secondary text-sm">Loading…</div>}

      {data && (
        <>
          <StatCards stats={def.summaryStats(data.summary)} />
          <div className={cardCls}>
            <ResponsiveReportTable columns={columns} rows={data.rows} emptyText={`No ${def.title.toLowerCase()} for this selection.`} rowKey={reportKey === 'loans' ? 'loanId' : undefined} />
          </div>
          {def.lineColumns && data.lines?.length > 0 && (
            <div className={`${cardCls} mt-4`}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-text-primary">{def.sheetNames[1]}</h2>
                <button type="button" className={GHOST_BTN} onClick={() => setShowLines(v => !v)}>
                  {showLines ? 'Hide' : 'Show'} {def.sheetNames[1].toLowerCase()} ({data.lines.length})
                </button>
              </div>
              {showLines && (
                <div className="mt-3">
                  <ResponsiveReportTable columns={def.lineColumns} rows={data.lines} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// interest-obligation and contribution/:typeId: officer-only, current cycle.
function ObligationReport({ typeId }) {
  const { user } = useAuth();
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const url = typeId ? 'contribution-liability' : 'interest-obligation';
    axios.get(`${API_BASE_URL}/reports/${url}`)
      .then(res => { if (!cancelled) setPayload(res.data); })
      .catch(err => {
        if (cancelled) return;
        setError(err.response?.status === 403 ? OFFICER_ONLY : (err.response?.data?.error || err.message));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [typeId]);

  if (loading) return <div className="p-4 text-text-secondary text-sm">Loading…</div>;
  if (error) return <NotFound text={error} />;

  const type = typeId ? payload?.types?.find(t => t.contributionTypeId === typeId) : null;
  if (typeId && !type) return <NotFound text="That report doesn't exist." />;

  const title = typeId ? type.name : 'Interest obligation';
  const target = typeId ? type.target : payload.target;
  const rows = typeId ? type.rows : payload.rows;
  const valueKey = typeId ? 'paid' : 'credited';
  const gapKey = typeId ? 'outstanding' : 'shortfall';
  const columns = [
    { key: 'name', label: 'Member', mobilePrimary: true },
    { key: valueKey, label: typeId ? 'Paid' : 'Credited', money: true },
    { key: gapKey, label: typeId ? 'Outstanding' : 'Shortfall', money: true },
  ];
  const gapTotal = rows.reduce((t, r) => t + Number(r[gapKey] || 0), 0);

  const download = async (format) => {
    setBusy(format);
    setDownloadError('');
    try {
      await runItemisedDownload({ kind: typeId ? 'type' : 'topup', type, format, groupName: user?.groupName });
    } catch (err) {
      setDownloadError('Download failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="p-4 w-full max-w-6xl mx-auto">
      <Header title={title} subtitle="Current cycle">
        <DownloadButtons onExcel={() => download('excel')} onPdf={() => download('pdf')} busy={busy} />
      </Header>
      {downloadError && <div className="text-status-overdue-text text-sm mb-3">{downloadError}</div>}
      <StatCards stats={[
        { label: 'Target per member', value: money(target) },
        { label: typeId ? 'Outstanding' : 'Total shortfall', value: money(gapTotal) },
      ]} />
      <div className={cardCls}>
        <ResponsiveReportTable columns={columns} rows={rows} rowKey="memberId" emptyText="No members yet." />
      </div>
    </div>
  );
}

export default function ReportView() {
  const { reportKey, typeId } = useParams();
  if (typeId) return <ObligationReport typeId={typeId} />;
  if (reportKey === 'interest-obligation') return <ObligationReport />;
  if (REPORTS[reportKey]) return <StandardReport reportKey={reportKey} />;
  return <NotFound text="That report doesn't exist." />;
}
