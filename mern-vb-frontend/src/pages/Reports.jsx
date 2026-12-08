import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_BASE_URL } from '../lib/utils';
import ReportCard from '../components/reports/ReportCard';
import { REPORTS, downloadReport } from '../lib/reportDefinitions';
import { runItemisedDownload } from '../lib/reportDownloads';
import { downloadFines } from '../lib/fines';
import { useAuth } from '../store/auth';

const money = (v) => `K${Number(v || 0).toLocaleString()}`;

const Reports = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState({ key: '', format: '' });
  const [error, setError] = useState('');
  // The credit report only appears once the group (or this member) has credit history.
  const [hasCredit, setHasCredit] = useState(false);
  const [interestObligation, setInterestObligation] = useState(null);
  const [contributionLiability, setContributionLiability] = useState(null);

  const isOfficer = ['admin', 'loan_officer', 'treasurer'].includes(user?.role);
  const groupName = user?.groupName;

  useEffect(() => {
    axios.get(`${API_BASE_URL}/reports/enhanced?reportType=credit&cycleType=current&format=json`)
      .then(res => setHasCredit((res.data?.rows?.length || 0) > 0))
      .catch(() => setHasCredit(false));
  }, []);

  useEffect(() => {
    if (!isOfficer) return;
    axios.get(`${API_BASE_URL}/reports/interest-obligation`)
      .then(res => setInterestObligation(res.data))
      .catch(() => setInterestObligation(null));
    axios.get(`${API_BASE_URL}/reports/contribution-liability`)
      .then(res => setContributionLiability(res.data))
      .catch(() => setContributionLiability(null));
  }, [isOfficer]);

  // Index downloads always cover the current cycle.
  const run = async (key, format, fn) => {
    setBusy({ key, format });
    setError('');
    try {
      await fn();
    } catch (err) {
      setError('Download failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy({ key: '', format: '' });
    }
  };

  const standardDownload = (key, format) => run(key, format, async () => {
    const def = REPORTS[key];
    const params = new URLSearchParams({ reportType: def.endpointType, cycleType: 'current', format: 'json' });
    const res = await axios.get(`${API_BASE_URL}/reports/enhanced?${params}`);
    downloadReport(key, res.data, { groupName, format, cycleLabel: 'Current cycle' });
  });

  const itemisedDownload = (key, kind, type, format) => run(key, format, () => runItemisedDownload({ kind, type, format, groupName }));

  const finesDownload = (format) => run('fines', format, async () => {
    const res = await axios.get(`${API_BASE_URL}/payments/fines`);
    downloadFines({ fines: res.data, isOfficer, groupName, format, filterLabel: 'All fines' });
  });

  const busyFor = (key) => (busy.key === key ? busy.format : null);
  const shortCount = interestObligation?.rows?.filter(r => r.shortfall > 0).length || 0;

  return (
    <div className="p-4 w-full max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold mb-4 text-text-primary">Reports</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {Object.entries(REPORTS).filter(([key]) => key !== 'credit' || hasCredit).map(([key, def]) => (
          <ReportCard
            key={key}
            title={def.title}
            description={def.description}
            onView={() => navigate(`/reports/${key}`)}
            onExcel={() => standardDownload(key, 'excel')}
            onPdf={() => standardDownload(key, 'pdf')}
            busy={busyFor(key)}
          />
        ))}

        {isOfficer && interestObligation && interestObligation.target > 0 && (
          <ReportCard
            title="Interest obligation"
            description={`Target ${money(interestObligation.target)} per member this cycle`}
            summary={`${shortCount} of ${interestObligation.rows.length} members short`}
            summaryClassName={shortCount > 0 ? 'text-status-overdue-text' : 'text-status-paid-text'}
            onView={() => navigate('/reports/interest-obligation')}
            onExcel={() => itemisedDownload('interest-obligation', 'topup', null, 'excel')}
            onPdf={() => itemisedDownload('interest-obligation', 'topup', null, 'pdf')}
            busy={busyFor('interest-obligation')}
          />
        )}

        {isOfficer && contributionLiability?.types?.map(type => {
          const outstanding = type.rows.reduce((t, r) => t + Number(r.outstanding || 0), 0);
          const key = `contribution-${type.contributionTypeId}`;
          return (
            <ReportCard
              key={key}
              title={type.name}
              description={`Target ${money(type.target)} per member this cycle`}
              summary={`${money(outstanding)} outstanding`}
              summaryClassName={outstanding > 0 ? 'text-status-overdue-text' : 'text-status-paid-text'}
              onView={() => navigate(`/reports/contribution/${type.contributionTypeId}`)}
              onExcel={() => itemisedDownload(key, 'type', type, 'excel')}
              onPdf={() => itemisedDownload(key, 'type', type, 'pdf')}
              busy={busyFor(key)}
            />
          );
        })}

        <ReportCard
          title="Fines and penalties"
          description={isOfficer
            ? 'View and manage all member fines and penalties.'
            : 'View any fines or penalties issued to your account.'}
          onView={() => navigate('/reports/fines')}
          onExcel={() => finesDownload('excel')}
          onPdf={() => finesDownload('pdf')}
          busy={busyFor('fines')}
        />
      </div>

      {error && <div className="text-status-overdue-text mt-3 text-sm">{error}</div>}
    </div>
  );
};

export default Reports;
