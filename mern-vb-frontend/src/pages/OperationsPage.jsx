import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../lib/utils';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard,
  ArrowUpRight,
  AlertTriangle,
  CheckCircle,
  List,
  Landmark,
  RefreshCw,
  PiggyBank,
  Coins,
  Wallet,
  Gavel,
} from 'lucide-react';
import { useAuth } from '../store/auth';
import ManagePaymentModal from '../components/ui/ManagePaymentModal';
import AddFineModal from '../components/ui/AddFineModal';
import FinesModal from '../components/ui/FinesModal';
import ManageBankBalanceModal from '../components/ui/ManageBankBalanceModal';
import BeginNewCycleModal from '../components/ui/BeginNewCycleModal';
import CreditModal from '../components/credit/CreditModal';
import { CREDIT_ROLES } from '../lib/memberCredit';
import SlideoverDrawer from '../components/ui/SlideoverDrawer';
import AddContributionForm from '../features/contributions/AddContributionForm';
import RecordSocialFundExpenseForm from '../features/contributions/RecordSocialFundExpenseForm';

const hasRole = (user, roles) => roles.includes(user?.role);

export default function OperationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [showPayment, setShowPayment] = useState(false);
  const [paymentType, setPaymentType] = useState('repayment');
  const [showFine, setShowFine] = useState(false);
  const [showFinesModal, setShowFinesModal] = useState(false);
  const [showBankBalance, setShowBankBalance] = useState(false);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [showContribution, setShowContribution] = useState(false);
  const [showExpense, setShowExpense] = useState(false);
  const [creditMode, setCreditMode] = useState(null); // 'deposit' | 'refund' | 'refund_kept'
  // The penalty review shows only for groups that have turned penalty rules on.
  const [penaltyRules, setPenaltyRules] = useState(false);
  useEffect(() => {
    axios.get(`${API_BASE_URL}/group-settings`)
      .then(res => setPenaltyRules(!!res.data?.penaltyRules?.enabled))
      .catch(() => setPenaltyRules(false));
  }, []);

  const openPayment = (type) => {
    setPaymentType(type);
    setShowPayment(true);
  };

  const GROUPS = [
    {
      label: 'Payments',
      items: [
        {
          icon: CreditCard,
          title: 'Record Loan Repayment',
          description: 'Apply a member\'s installment payment to their active loan',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => openPayment('repayment'),
        },
        {
          icon: ArrowUpRight,
          title: 'Record Payout',
          description: 'Disburse funds to a member and reduce the group bank balance',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => openPayment('payout'),
        },
        {
          icon: PiggyBank,
          title: 'Future Savings',
          description: 'Record money a member leaves with the group ahead of time',
          roles: CREDIT_ROLES,
          action: () => setCreditMode('deposit'),
        },
        {
          icon: Wallet,
          title: 'Pay Out Credit',
          description: 'Pay a member back money held as their credit',
          roles: CREDIT_ROLES,
          action: () => setCreditMode('refund'),
        },
        {
          icon: Landmark,
          title: 'Pay Out Kept Money',
          description: 'Pay a member loan money they left in the bank',
          roles: CREDIT_ROLES,
          action: () => setCreditMode('refund_kept'),
        },
      ],
    },
    {
      label: 'Fines',
      items: [
        {
          icon: AlertTriangle,
          title: 'Issue Fine / Penalty',
          description: 'Issue a new fine or penalty to a group member',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => setShowFine(true),
        },
        {
          icon: CheckCircle,
          title: 'Record Fine Payment',
          description: 'Mark an outstanding unpaid fine as settled',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => openPayment('fine'),
        },
        ...(penaltyRules ? [{
          icon: Gavel,
          title: 'Penalty Review',
          description: 'Review late and missed payments after a meeting and apply the penalties',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => navigate('/penalty-review'),
        }] : []),
        {
          icon: List,
          title: 'View & Manage Fines',
          description: 'Review all fines, edit amounts, or void cancelled penalties',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => setShowFinesModal(true),
        },
      ],
    },
    {
      label: 'Contributions',
      items: [
        {
          icon: Coins,
          title: 'Record Contribution',
          description: 'Record a member\'s contribution to the main pool or any named fund',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => setShowContribution(true),
        },
        {
          icon: Wallet,
          title: 'Record Fund Expense',
          description: 'Pay out of a named fund — welfare, the app subscription, or any pot the group keeps',
          roles: ['admin', 'treasurer'],
          action: () => setShowExpense(true),
        },
      ],
    },
    {
      label: 'Administration',
      items: [
        {
          icon: Landmark,
          title: 'Manage Bank Balance',
          description: 'Adjust the group\'s recorded bank balance',
          roles: ['admin', 'treasurer'],
          action: () => setShowBankBalance(true),
        },
        {
          icon: RefreshCw,
          title: 'Begin New Cycle',
          description: 'Reset all balances and start a new banking cycle',
          roles: ['admin'],
          action: () => setShowNewCycle(true),
        },
        {
          icon: PiggyBank,
          title: 'Edit Savings Entry',
          description: 'Correct an existing savings record for a member',
          roles: ['admin', 'treasurer', 'loan_officer'],
          action: () => navigate('/savings'),
        },
      ],
    },
  ];

  return (
    <div className="max-w-3xl mx-auto py-6">
      <h1 className="text-xl font-semibold text-text-primary mb-1">Operations</h1>
      <p className="text-sm text-text-secondary mb-6">Record payments, manage fines, and administer group finances.</p>

      <div className="space-y-8">
        {GROUPS.map(group => {
          const visibleItems = group.items.filter(item => hasRole(user, item.roles));
          if (visibleItems.length === 0) return null;

          return (
            <div key={group.label}>
              <p className="text-xs font-medium uppercase tracking-widest text-text-secondary mb-3">
                {group.label}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {visibleItems.map(item => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      onClick={item.action}
                      className="bg-surface-card rounded-xl p-5 flex items-start gap-4 text-left border border-border-default transition-colors hover:border-brand-primary/30 hover:bg-surface-page focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                    >
                      <div className="w-10 h-10 rounded-md bg-brand-light flex items-center justify-center text-brand-primary flex-shrink-0">
                        <Icon size={20} />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                        <p className="text-xs text-text-secondary mt-0.5 leading-relaxed">{item.description}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modals */}
      <ManagePaymentModal
        open={showPayment}
        onClose={() => setShowPayment(false)}
        initialType={paymentType}
      />
      <AddFineModal
        open={showFine}
        onClose={() => setShowFine(false)}
      />
      <FinesModal
        open={showFinesModal}
        onClose={() => setShowFinesModal(false)}
      />
      <ManageBankBalanceModal
        open={showBankBalance}
        onClose={() => setShowBankBalance(false)}
      />
      <CreditModal open={!!creditMode} mode={creditMode || 'deposit'} onClose={() => setCreditMode(null)} />
      <BeginNewCycleModal
        isOpen={showNewCycle}
        onClose={() => setShowNewCycle(false)}
        onSuccess={() => window.location.reload()}
      />

      <SlideoverDrawer
        open={showContribution}
        onClose={() => setShowContribution(false)}
        title="Record Contribution"
        footer={
          <button type="submit" form="add-contribution-form" className="w-full bg-brand-primary hover:bg-brand-hover text-white font-semibold rounded-md py-3 text-sm transition-colors">
            Record Contribution
          </button>
        }
      >
        <AddContributionForm
          formId="add-contribution-form"
          onSuccess={() => setShowContribution(false)}
        />
      </SlideoverDrawer>

      <SlideoverDrawer
        open={showExpense}
        onClose={() => setShowExpense(false)}
        title="Record Fund Expense"
        footer={
          <button type="submit" form="record-expense-form" className="w-full bg-brand-primary hover:bg-brand-hover text-white font-semibold rounded-md py-3 text-sm transition-colors">
            Record Expense
          </button>
        }
      >
        <RecordSocialFundExpenseForm
          formId="record-expense-form"
          onSuccess={() => setShowExpense(false)}
        />
      </SlideoverDrawer>
    </div>
  );
}
