import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import axios from 'axios';
import { UserPlus, Pencil, RotateCw, Send, Trash2, X } from 'lucide-react';
import SlideoverDrawer from '../components/ui/SlideoverDrawer';
import RemoveMemberModal from '../components/ui/RemoveMemberModal';
import MemberCreditDrawer from '../components/credit/MemberCreditDrawer';
import { formatK } from '../lib/memberCredit';
import Select from '../components/ui/Select';
import { API_BASE_URL } from '../lib/utils';
import { useAuth } from '../store/auth';

const AVATAR_COLORS = [
  { bg: '#F5E6DC', text: '#C8501A' },
  { bg: '#E8F0F8', text: '#2C5F8A' },
  { bg: '#EAF5E8', text: '#2D7A2D' },
  { bg: '#F5EAF0', text: '#8A2C5F' },
  { bg: '#F8F0E8', text: '#8A5F2C' },
  { bg: '#E8F5F0', text: '#2C8A6B' },
];

function avatarColor(name = '') {
  const code = name.charCodeAt(0) || 0;
  return AVATAR_COLORS[code % AVATAR_COLORS.length];
}

function RoleBadge({ role }) {
  const styles = {
    admin: 'bg-[#FDECEA] text-[#C62828]',
    treasurer: 'bg-[#E8F0F8] text-[#2C5F8A]',
    loan_officer: 'bg-[#EAF5E8] text-[#2D7A2D]',
    member: 'bg-[#F0EDE8] text-[#6B6560]',
  };
  const labels = {
    admin: 'Admin',
    treasurer: 'Treasurer',
    loan_officer: 'Loan Officer',
    member: 'Member',
  };
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${styles[role] || styles.member}`}>
      {labels[role] || role}
    </span>
  );
}

function MemberRow({ member, canSeeStatus, canEdit, canRemove, onEdit, onRemove, onSendInvite, credit, onViewCredit }) {
  const [sending, setSending] = useState(false);
  const color = avatarColor(member.name);
  const initials = member.name
    .split(' ')
    .map(w => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const isPending = canSeeStatus && member.isVerified === false;

  async function handleSendInvite() {
    setSending(true);
    try {
      await onSendInvite(member);
    } finally {
      setSending(false);
    }
  }

  // Credit and kept-loan money are shown only when there is something to show (a K0 net credit is hidden).
  const creditBalance = Number(credit?.balance) || 0;
  const keptTotal = (credit?.retained || []).reduce((s, r) => s + r.balance, 0);
  const creditParts = [];
  if (Math.abs(creditBalance) > 0.004) creditParts.push(`Credit ${formatK(creditBalance)}`);
  if (keptTotal > 0.004) creditParts.push(`Kept for loan ${formatK(keptTotal)}`);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 border-b border-border-default last:border-b-0">
      <div
        className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold"
        style={{ backgroundColor: color.bg, color: color.text }}
      >
        {initials}
      </div>
      <div className="flex-1 min-w-[8rem]">
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold text-text-primary truncate">{member.name}</p>
          {isPending && (
            <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-status-pending-bg text-status-pending-text flex-shrink-0">
              Pending
            </span>
          )}
        </div>
        {member.email && (
          <p className="text-xs text-text-secondary truncate">{member.email}</p>
        )}
      </div>
      <div className="flex items-center gap-2 ml-auto">
        {canEdit && (
          <button
            onClick={() => onEdit(member)}
            className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-surface-page transition-colors flex-shrink-0"
            title="Edit member details"
          >
            <Pencil size={13} />
          </button>
        )}
        {isPending && member.email && (
          <button
            onClick={handleSendInvite}
            disabled={sending}
            className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-surface-page transition-colors disabled:opacity-60 flex-shrink-0"
            title="Send invite email"
          >
            <Send size={13} className={sending ? 'animate-pulse' : ''} />
          </button>
        )}
        <RoleBadge role={member.role} />
        {canRemove && (
          <button
            type="button"
            onClick={() => onRemove(member)}
            className="p-1.5 rounded-md text-text-muted hover:text-status-overdue-text hover:bg-status-overdue-bg transition-colors flex-shrink-0"
            title="Remove member"
            aria-label={`Remove ${member.name}`}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      {creditParts.length > 0 && (
        <button
          type="button"
          onClick={() => onViewCredit(member)}
          className="order-last basis-full ml-[3.25rem] sm:order-none sm:basis-auto sm:ml-0 max-w-full text-left text-xs font-medium text-text-secondary border border-border-default rounded-2xl sm:rounded-full px-3 py-1 hover:bg-surface-page transition-colors"
        >
          {creditParts.join(' · ')}
        </button>
      )}
    </div>
  );
}

function PendingInviteRow({ invite, canResend, onResent }) {
  const [resending, setResending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const isExpired = new Date(invite.expiresAt) < new Date();

  async function handleResend() {
    setResending(true);
    try {
      const res = await axios.post(`${API_BASE_URL}/invites/${invite._id}/resend`);
      if (res.data.warning) {
        toast.warning(`Invite refreshed, but email delivery failed. Share this link manually: ${res.data.signUpUrl}`);
      } else {
        toast.success(res.data.message || `Invite resent to ${invite.email}`);
      }
      onResent();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Failed to resend invite. Please try again.');
    } finally {
      setResending(false);
    }
  }

  async function handleCancel() {
    if (!window.confirm(`Cancel the invite to ${invite.name} (${invite.email})?`)) return;
    setCancelling(true);
    try {
      const res = await axios.delete(`${API_BASE_URL}/invites/${invite._id}`);
      toast.success(res.data.message || 'Invite cancelled');
      onResent();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Failed to cancel invite. Please try again.');
      setCancelling(false);
    }
  }

  return (
    <div className="flex items-center gap-3 py-3 border-b border-border-default last:border-b-0">
      <div className="w-10 h-10 rounded-full bg-status-pending-bg flex items-center justify-center flex-shrink-0">
        <span className="text-xs font-bold text-status-pending-text">?</span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-text-primary truncate">{invite.name}</p>
        <p className="text-xs text-text-secondary truncate">{invite.email}</p>
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <RoleBadge role={invite.role} />
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded-full ${
            isExpired ? 'bg-status-overdue-bg text-status-overdue-text' : 'bg-status-pending-bg text-status-pending-text'
          }`}
        >
          {isExpired ? 'Expired' : 'Pending'}
        </span>
        {canResend && (
          <button
            onClick={handleResend}
            disabled={resending || cancelling}
            className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-surface-page transition-colors disabled:opacity-60"
            title="Resend invite"
          >
            <RotateCw size={13} className={resending ? 'animate-spin' : ''} />
          </button>
        )}
        {canResend && (
          <button
            onClick={handleCancel}
            disabled={resending || cancelling}
            className="p-1.5 rounded-md text-text-muted hover:text-status-overdue-text hover:bg-status-overdue-bg transition-colors disabled:opacity-60"
            title="Cancel invite"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

function EditMemberDrawer({ member, open, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', email: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (member) setForm({ name: member.name || '', email: member.email || '' });
    setError('');
  }, [member]);

  function handleChange(e) {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }));
    setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const joined = member.isVerified === true;
    if (!form.name.trim() || (!joined && !form.email.trim())) {
      setError(joined ? 'Name is required.' : 'Name and email are required.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await axios.put(`${API_BASE_URL}/users/${member._id}`, {
        name: form.name.trim(),
        ...(joined ? {} : { email: form.email.trim().toLowerCase() }),
      });
      toast.success('Member details updated.');
      onClose();
      onSaved();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to update member.');
    } finally {
      setLoading(false);
    }
  }

  const footer = (
    <button
      form="edit-member-form"
      type="submit"
      disabled={loading}
      className="w-full bg-brand-primary hover:bg-brand-hover text-white text-sm font-semibold rounded-full py-2.5 transition-colors disabled:opacity-60"
    >
      {loading ? 'Saving…' : 'Save Changes'}
    </button>
  );

  return (
    <SlideoverDrawer open={open} onClose={onClose} title="Edit Member" footer={footer}>
      <form id="edit-member-form" onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-text-secondary">
          {member?.isVerified
            ? 'You can correct the name. The email is their sign-in address, so it cannot be changed here.'
            : 'Correct the name or email before sending an invite. The email must match the address the member will use to sign up.'}
        </p>
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
            Full Name
          </label>
          <input
            name="name"
            type="text"
            value={form.name}
            onChange={handleChange}
            className="w-full border border-border-default rounded-xl px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary placeholder:text-text-muted"
          />
        </div>
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
            Email Address
          </label>
          <input
            name="email"
            type="email"
            value={form.email}
            onChange={handleChange}
            disabled={!!member?.isVerified}
            className="disabled:opacity-60 w-full border border-border-default rounded-xl px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary placeholder:text-text-muted"
          />
        </div>
        {error && (
          <p className="text-xs text-status-overdue-text bg-status-overdue-bg rounded-lg px-3 py-2">
            {error}
          </p>
        )}
      </form>
    </SlideoverDrawer>
  );
}

function InviteDrawer({ open, onClose, onInvited }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'member' });
  const [error, setError] = useState('');
  const [limitReached, setLimitReached] = useState(false);
  const [loading, setLoading] = useState(false);

  function handleChange(e) {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }));
    setError('');
    setLimitReached(false);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) {
      setError('Name and email are required.');
      return;
    }
    setLoading(true);
    setError('');
    setLimitReached(false);
    try {
      const res = await axios.post(`${API_BASE_URL}/invites/email`, form);
      if (res.data.warning) {
        // Invite saved but email not delivered — show the sign-up link so the
        // admin can share it manually.
        toast.warning(`Invite saved, but email delivery failed. Share this link manually: ${res.data.signUpUrl}`);
      } else {
        toast.success(`Invite sent to ${form.email}`);
      }
      setForm({ name: '', email: '', role: 'member' });
      onClose();
      onInvited();
    } catch (err) {
      if (err?.response?.data?.error === 'member_limit_reached') {
        setLimitReached(true);
        setError(err.response.data.message);
      } else {
        setError(err?.response?.data?.error || 'Failed to send invite. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  const footer = (
    <button
      form="invite-form"
      type="submit"
      disabled={loading}
      className="w-full bg-brand-primary hover:bg-brand-hover text-white text-sm font-semibold rounded-full py-2.5 transition-colors disabled:opacity-60"
    >
      {loading ? 'Sending…' : 'Send Invite'}
    </button>
  );

  return (
    <SlideoverDrawer open={open} onClose={onClose} title="Invite Member" footer={footer}>
      <form id="invite-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
            Full Name
          </label>
          <input
            name="name"
            type="text"
            value={form.name}
            onChange={handleChange}
            placeholder="e.g. Grace Phiri"
            className="w-full border border-border-default rounded-xl px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary placeholder:text-text-muted"
          />
        </div>
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
            Email Address
          </label>
          <input
            name="email"
            type="email"
            value={form.email}
            onChange={handleChange}
            placeholder="grace@example.com"
            className="w-full border border-border-default rounded-xl px-3.5 py-2.5 text-sm text-text-primary bg-surface-card focus:outline-none focus:ring-1 focus:ring-brand-primary placeholder:text-text-muted"
          />
        </div>
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary mb-1.5">
            Role
          </label>
          <Select
            name="role"
            value={form.role}
            onChange={handleChange}
          >
            <option value="member">Member</option>
            <option value="treasurer">Treasurer</option>
            <option value="loan_officer">Loan Officer</option>
          </Select>
        </div>
        {error && (
          <p className="text-xs text-status-overdue-text bg-status-overdue-bg rounded-lg px-3 py-2">
            {error}
            {limitReached && (
              <>
                {' '}
                <Link to="/upgrade" className="underline font-medium">Upgrade your plan</Link>
              </>
            )}
          </p>
        )}
      </form>
    </SlideoverDrawer>
  );
}

export default function MembersPage() {
  const { user } = useAuth();
  const [members, setMembers] = useState([]);
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Credit shows only where there is credit history; groups without any see no change.
  const [creditBalances, setCreditBalances] = useState([]);
  const [creditView, setCreditView] = useState(null); // { userId, name }

  const canInvite = user && user.role !== 'member';
  const canEdit = user?.role === 'admin';
  const [editingMember, setEditingMember] = useState(null);
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);
  const [removingMember, setRemovingMember] = useState(null);

  function handleEditMember(member) {
    setEditingMember(member);
    setEditDrawerOpen(true);
  }

  function handleEditClose() {
    setEditDrawerOpen(false);
    setEditingMember(null);
  }

  async function handleSendInvite(member) {
    try {
      const res = await axios.post(`${API_BASE_URL}/invites/email`, {
        name: member.name,
        email: member.email,
        role: member.role,
      });
      if (res.data.warning) {
        toast.warning(`Invite saved, but email delivery failed. Share this link manually: ${res.data.signUpUrl}`);
      } else {
        toast.success(`Invite sent to ${member.email}`);
      }
      fetchData();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Failed to send invite. Please try again.');
    }
  }

  async function fetchData() {
    try {
      const [membersRes, pendingRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/users`),
        axios.get(`${API_BASE_URL}/invites/pending`),
      ]);
      setMembers(membersRes.data);
      setPending(pendingRes.data);
    } catch {
      // silently fail — members will be empty
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchData();
  }, []);

  const fetchCredit = () => {
    if (!user?.role || user.role === 'member') return;
    axios.get(`${API_BASE_URL}/member-credit`)
      .then(res => setCreditBalances(Array.isArray(res.data) ? res.data : []))
      .catch(() => setCreditBalances([]));
  };

  useEffect(() => {
    fetchCredit();
    window.addEventListener('loanDataChanged', fetchCredit);
    return () => window.removeEventListener('loanDataChanged', fetchCredit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role]);

  return (
    <div className="px-4 md:px-8 py-6 max-w-2xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Members</h1>
          <p className="text-sm text-text-secondary mt-0.5">
            {members.length} active member{members.length !== 1 ? 's' : ''}
          </p>
        </div>
        {canInvite && (
          <button
            onClick={() => setDrawerOpen(true)}
            className="flex items-center gap-2 bg-brand-primary hover:bg-brand-hover text-white text-sm font-semibold rounded-full px-4 py-2 transition-colors"
          >
            <UserPlus size={16} />
            <span>Invite Member</span>
          </button>
        )}
      </div>

      {/* Member list */}
      <div className="bg-surface-card rounded-xl border border-border-default px-4 mb-6">
        {loading ? (
          <div className="py-10 text-center text-sm text-text-secondary">Loading members…</div>
        ) : members.length === 0 ? (
          <div className="py-10 text-center text-sm text-text-secondary">
            No members yet. Invite your first member to get started.
          </div>
        ) : (
          members.map(m => (
            <MemberRow
              key={m._id}
              member={m}
              canSeeStatus={canInvite}
              canEdit={canEdit}
              canRemove={canEdit && String(m._id) !== String(user?._id)}
              onEdit={handleEditMember}
              onRemove={setRemovingMember}
              onSendInvite={handleSendInvite}
              credit={creditBalances.find(c => String(c.userId) === String(m._id))}
              onViewCredit={(member) => setCreditView({ userId: member._id, name: member.name })}
            />
          ))
        )}
      </div>

      {/* Pending invites */}
      {pending.length > 0 && (
        <div className="bg-surface-card rounded-xl border border-border-default px-4">
          <div className="border-b border-border-default py-3">
            <h2 className="text-sm font-semibold text-text-primary uppercase tracking-wider">
              Pending Invites
            </h2>
          </div>
          {pending.map(inv => (
            <PendingInviteRow key={inv._id} invite={inv} canResend={canInvite} onResent={fetchData} />
          ))}
        </div>
      )}

      <MemberCreditDrawer
        open={!!creditView}
        onClose={() => setCreditView(null)}
        userId={creditView?.userId}
        name={creditView?.name}
        onChanged={fetchCredit}
      />

      {removingMember && (
        <RemoveMemberModal
          member={removingMember}
          onClose={() => setRemovingMember(null)}
          onRemoved={fetchData}
        />
      )}

      <InviteDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onInvited={fetchData}
      />

      <EditMemberDrawer
        member={editingMember}
        open={editDrawerOpen}
        onClose={handleEditClose}
        onSaved={fetchData}
      />
    </div>
  );
}
