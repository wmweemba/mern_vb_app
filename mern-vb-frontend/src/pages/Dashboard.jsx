import { useEffect, useState } from 'react';
import NewCycleBanner from '../components/NewCycleBanner';
import BeginNewCycleModal from '../components/ui/BeginNewCycleModal';
import DashboardStatsCard from '../components/ui/DashboardStatsCard';
import InterestObligationCard from '../components/ui/InterestObligationCard';
import ContributionLiabilityCard from '../components/ui/ContributionLiabilityCard';
import CycleCollectionsCard from '../components/ui/CycleCollectionsCard';
import OwnCreditCard from '../components/credit/OwnCreditCard';
import axios from 'axios';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';

const CYCLE_ROLES = ['admin', 'treasurer', 'loan_officer'];

const Dashboard = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showNewCycle, setShowNewCycle] = useState(false);

  const fetchStats = async () => {
    setLoading(true); setError('');
    try {
      const [dashboardRes, balRes, fineRes, sfRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/savings/dashboard`),
        axios.get(`${API_BASE_URL}/bank-balance`),
        axios.get(`${API_BASE_URL}/bank-balance/fines`),
        axios.get(`${API_BASE_URL}/funds?active=true`),
      ]);
      setStats({
        ...dashboardRes.data,
        bankBalance: balRes.data.balance,
        totalFines: fineRes.data.totalFines,
        funds: Array.isArray(sfRes.data) ? sfRes.data : [],
      });
    } catch {
      setError('Failed to load dashboard stats');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
    const refresh = () => fetchStats();
    window.addEventListener('loanDataChanged', refresh);
    window.addEventListener('contributionsChanged', refresh);
    return () => {
      window.removeEventListener('loanDataChanged', refresh);
      window.removeEventListener('contributionsChanged', refresh);
    };
  }, []);

  return (
    <div className="py-4 w-full max-w-2xl mx-auto">
      <NewCycleBanner isVisible={CYCLE_ROLES.includes(user?.role)} onBeginCycle={() => setShowNewCycle(true)} />
      <BeginNewCycleModal
        isOpen={showNewCycle}
        onClose={() => setShowNewCycle(false)}
        onSuccess={() => window.location.reload()}
      />

      {loading ? (
        <div className="text-text-secondary text-sm">Loading stats...</div>
      ) : error ? (
        <div className="text-status-overdue-text text-sm">{error}</div>
      ) : (
        <>
          <OwnCreditCard />
          <InterestObligationCard />
          <ContributionLiabilityCard />
          <CycleCollectionsCard />
          <DashboardStatsCard stats={stats} />
        </>
      )}
    </div>
  );
};

export default Dashboard;
