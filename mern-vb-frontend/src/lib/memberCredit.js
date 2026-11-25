// Pure helpers for the member credit screens. The server enforces every rule; these
// only decide what to show.
export const CREDIT_ROLES = ['admin', 'treasurer', 'loan_officer'];
export const canUseCredit = (role) => CREDIT_ROLES.includes(role);

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const formatK = (v) => `K${Number(v || 0).toLocaleString()}`;

// Payload fragment: sent only when some credit is actually being used.
export function creditPayload(value) {
  const n = Number(value);
  return value !== '' && Number.isFinite(n) && n > 0 ? { creditAmount: n } : {};
}

// "K400 from credit + K600 received"
export function creditSplitText(total, credit) {
  const used = Number(credit) || 0;
  const received = Math.max(0, round2((Number(total) || 0) - used));
  return `${formatK(used)} from credit + ${formatK(received)} received`;
}

// Why credit cannot be used for this kind of record right now, or null.
export function creditBlockReason(kind, info) {
  if (!info) return null;
  if (kind !== 'fine' && info.unpaidFines > 0) return 'Clear this member\'s unpaid fines before using credit here.';
  if (kind === 'saving' && info.overdueInstalments > 0) return 'Pay this member\'s overdue loan instalments before saving from credit.';
  return null;
}

// Rows that can still be reversed: deposits and overpayments with no reversal row.
export function reversibleRowIds(history = []) {
  const reversed = new Set(history.filter(r => r.reversalOf).map(r => String(r.reversalOf)));
  return new Set(history
    .filter(r => ['deposit', 'overpayment'].includes(r.kind) && !reversed.has(String(r._id)))
    .map(r => String(r._id)));
}

export const CREDIT_KIND_LABELS = {
  overpayment: 'Overpayment',
  deposit: 'Deposit',
  applied_saving: 'Used for savings',
  applied_loan: 'Used for loan',
  applied_fine: 'Used for fine',
  refund: 'Paid out',
  reversal: 'Reversal',
};

// Message shown after reversing a loan payment, or '' when nothing needs saying.
export function reversalNotice(data = {}) {
  const parts = [];
  if (data.creditRestored > 0) parts.push(`${formatK(data.creditRestored)} of credit was returned to the member.`);
  if (data.overpaymentKept > 0) parts.push(`An overpayment of ${formatK(data.overpaymentKept)} is still held as credit; reversing a payment does not undo it.`);
  if (data.linkedFines > 0) parts.push('A fine is linked to this payment; void it separately if needed.');
  return parts.length ? `Payment reversed. ${parts.join(' ')}` : '';
}
