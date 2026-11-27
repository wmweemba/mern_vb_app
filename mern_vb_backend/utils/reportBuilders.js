// Pure builders for the Loans, Savings and Transactions reports. No DB, no `req`.
// Every report surface (View, Excel, PDF) reads the output of these functions so the
// numbers cannot disagree. Read-only on money: nothing here writes anything.
const { interestPaidOnLoan } = require('../controllers/interestObligationController');

function round2(n) {
  return +Number(n || 0).toFixed(2);
}

function memberOf(userId) {
  if (userId && typeof userId === 'object' && (userId.name || userId._id)) {
    return { memberId: userId._id ? String(userId._id) : '', member: userId.name || 'N/A' };
  }
  return { memberId: userId ? String(userId) : '', member: 'N/A' };
}

function toISODate(d) {
  if (!d) return '';
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().split('T')[0];
}

function byMemberThenDate(dateKey) {
  return (a, b) => {
    const m = a.member.localeCompare(b.member);
    if (m !== 0) return m;
    return String(a[dateKey]).localeCompare(String(b[dateKey]));
  };
}

// Interest-first split of an installment's paid amount, matching interestPaidOnLoan.
function installmentSplit(inst) {
  const interest = inst.interest || 0;
  const principal = inst.principal || 0;
  const paidAmount = inst.paidAmount || 0;
  const interestPart = inst.paid ? interest : Math.min(paidAmount, interest);
  const principalPart = inst.paid ? principal : Math.max(0, paidAmount - interest);
  return { interestPart, principalPart };
}

// Revolving ledgers store a reversal as a negated entry of the same type, so plain
// sums by type already net reversals to zero.
function sumEntries(loan, ...types) {
  return (loan.entries || [])
    .filter(e => types.includes(e.type))
    .reduce((s, e) => s + (e.amount || 0), 0);
}

function buildLoanRow(loan) {
  const { memberId, member } = memberOf(loan.userId);
  const revolving = loan.accrualMode === 'revolving';
  let borrowed;
  let capitalised = 0;
  let principalPaid;
  let principalBalance;
  let interestCharged;
  let interestOwed;
  const interestPaid = interestPaidOnLoan(loan);

  if (revolving) {
    const disbursed = sumEntries(loan, 'disbursement');
    // Fall back to loan.amount when the ledger has no disbursement entry (legacy or
    // imported loans whose entries start at an accrual).
    borrowed = disbursed > 0 ? disbursed : (loan.amount || 0);
    capitalised = sumEntries(loan, 'capitalisation');
    principalPaid = sumEntries(loan, 'principal_payment');
    interestCharged = sumEntries(loan, 'accrual', 'interest_charge');
    principalBalance = loan.principalBalance || 0;
    interestOwed = loan.interestOutstanding || 0;
  } else {
    // Penalties are excluded on purpose: fines have their own report.
    borrowed = loan.amount || 0;
    principalPaid = 0;
    interestCharged = 0;
    for (const inst of loan.installments || []) {
      principalPaid += installmentSplit(inst).principalPart;
      interestCharged += inst.interest || 0;
    }
    principalBalance = borrowed - principalPaid;
    interestOwed = interestCharged - interestPaid;
  }

  return {
    loanId: String(loan._id || ''),
    memberId,
    member,
    loanDate: toISODate(loan.createdAt),
    mode: revolving ? 'revolving' : 'scheduled',
    borrowed: round2(borrowed),
    capitalised: round2(capitalised),
    principalPaid: round2(principalPaid),
    principalBalance: round2(principalBalance),
    interestCharged: round2(interestCharged),
    interestPaid: round2(interestPaid),
    interestOwed: round2(interestOwed),
    totalOutstanding: round2(round2(principalBalance) + round2(interestOwed)),
    status: loan.fullyPaid ? 'Paid' : 'Active',
  };
}

function buildLoanPaymentLines(loan) {
  const { memberId, member } = memberOf(loan.userId);
  const lines = [];

  if (loan.accrualMode === 'revolving') {
    const live = (loan.entries || []).filter(e => !e.reversedAt && !e.reversalOf && e.date);
    const groups = new Map();
    for (const e of live) {
      if (!['interest_payment', 'principal_payment', 'interest_charge'].includes(e.type)) continue;
      const key = new Date(e.date).getTime();
      if (!groups.has(key)) groups.set(key, { interest: 0, principal: 0, charged: false, date: e.date });
      const g = groups.get(key);
      if (e.type === 'interest_payment') g.interest += e.amount;
      else if (e.type === 'principal_payment') g.principal += e.amount;
      else g.charged = true;
    }
    for (const g of groups.values()) {
      if (g.interest + g.principal <= 0) continue;
      lines.push({
        date: toISODate(g.date),
        memberId,
        member,
        interest: round2(g.interest),
        principal: round2(g.principal),
        total: round2(g.interest + g.principal),
        note: g.charged ? 'In-month interest charged' : '',
      });
    }
  } else {
    for (const inst of loan.installments || []) {
      const { interestPart, principalPart } = installmentSplit(inst);
      if (interestPart + principalPart <= 0) continue;
      lines.push({
        date: toISODate(inst.paymentDate),
        memberId,
        member,
        interest: round2(interestPart),
        principal: round2(principalPart),
        total: round2(interestPart + principalPart),
        note: `Installment ${inst.month}`,
      });
    }
  }
  return lines;
}

function buildLoansReport(loans) {
  const list = loans || [];
  const rows = list.map(buildLoanRow).sort(byMemberThenDate('loanDate'));
  const lines = list.flatMap(buildLoanPaymentLines).sort(byMemberThenDate('date'));
  const sum = key => round2(rows.reduce((s, r) => s + r[key], 0));
  return {
    rows,
    lines,
    summary: {
      loanCount: rows.length,
      borrowed: sum('borrowed'),
      principalBalance: sum('principalBalance'),
      interestPaid: sum('interestPaid'),
      totalOutstanding: sum('totalOutstanding'),
    },
    hasCapitalised: rows.some(r => r.capitalised > 0),
  };
}

function buildSavingsReport(savings) {
  const live = (savings || []).filter(s => s.cancelled !== true);
  const lines = live.map(s => {
    const { memberId, member } = memberOf(s.userId);
    return {
      date: toISODate(s.date || s.createdAt),
      memberId,
      member,
      month: s.month || '',
      amount: round2(s.amount),
      fine: round2(s.fine),
      interestEarned: round2(s.interestEarned),
    };
  }).sort(byMemberThenDate('date'));

  const byMember = new Map();
  for (const l of lines) {
    const key = l.memberId || l.member;
    if (!byMember.has(key)) {
      byMember.set(key, { memberId: l.memberId, member: l.member, deposits: 0, totalSaved: 0, interestEarned: 0, fines: 0 });
    }
    const r = byMember.get(key);
    r.deposits += 1;
    r.totalSaved += l.amount;
    r.interestEarned += l.interestEarned;
    r.fines += l.fine;
  }
  const rows = [...byMember.values()]
    .map(r => ({ ...r, totalSaved: round2(r.totalSaved), interestEarned: round2(r.interestEarned), fines: round2(r.fines) }))
    .sort((a, b) => a.member.localeCompare(b.member));

  const sum = key => round2(rows.reduce((s, r) => s + r[key], 0));
  return {
    rows,
    lines,
    summary: { memberCount: rows.length, totalSaved: sum('totalSaved'), interestEarned: sum('interestEarned'), fines: sum('fines') },
  };
}

const CREDIT_KIND_LABELS = {
  overpayment: 'Overpayment',
  deposit: 'Deposit',
  applied_saving: 'Used for savings',
  applied_loan: 'Used for loan',
  applied_fine: 'Used for fine',
  refund: 'Paid out',
  reversal: 'Reversal',
};

// Which summary column a ledger row belongs in. A reversal counts against the column
// of the row it undoes, so reversed money disappears from that column.
function creditColumn(kind) {
  if (kind === 'deposit' || kind === 'overpayment') return 'added';
  if (kind === 'refund') return 'paidOut';
  return 'used';
}

// `loanAmounts` (Map loanId -> amount) names the loan on rows of money kept in the bank.
// Kept money is never part of a member's credit columns: it has its own column.
function buildMemberCreditReport(rows, loanAmounts = new Map()) {
  const all = rows || [];
  // The kept-in-bank column and total appear only when there is kept money.
  const hasKeptMoney = all.some(r => r.purpose === 'retained_loan');
  const byId = new Map(all.map(r => [String(r._id), r]));
  const byMember = new Map();
  const lines = all.map(r => {
    const { memberId, member } = memberOf(r.userId);
    const key = memberId || member;
    if (!byMember.has(key)) byMember.set(key, { memberId, member, added: 0, used: 0, paidOut: 0, balance: 0, ...(hasKeptMoney ? { keptInBank: 0 } : {}) });
    const m = byMember.get(key);
    const original = r.kind === 'reversal' ? byId.get(String(r.reversalOf)) : r;
    const column = creditColumn(original ? original.kind : 'applied_loan');
    const isRetained = r.purpose === 'retained_loan';
    if (isRetained) {
      m.keptInBank += r.amount;
    } else {
      // 'added' is positive money in; 'used' and 'paidOut' are shown as positive amounts out.
      m[column] += column === 'added' ? r.amount : -r.amount;
      m.balance += r.amount;
    }
    const loanAmount = isRetained ? loanAmounts.get(String(r.sourceId)) : undefined;
    const retainedLabel = loanAmount === undefined ? 'Kept for loan' : `Kept for loan of K${Number(loanAmount).toLocaleString('en-US')}`;
    return {
      date: toISODate(r.createdAt),
      memberId,
      member,
      kind: r.kind,
      kindLabel: CREDIT_KIND_LABELS[r.kind] || r.kind,
      purpose: isRetained ? retainedLabel : r.purpose === 'future_savings' ? 'Future savings' : 'General',
      forMonth: r.forMonth || '',
      amount: round2(r.amount),
      note: r.note || '',
    };
  }).sort(byMemberThenDate('date'));

  const memberRows = [...byMember.values()]
    .map(r => ({ ...r, added: round2(r.added), used: round2(r.used), paidOut: round2(r.paidOut), balance: round2(r.balance), ...(hasKeptMoney ? { keptInBank: round2(r.keptInBank) } : {}) }))
    .sort((a, b) => a.member.localeCompare(b.member));
  const sum = key => round2(memberRows.reduce((s, r) => s + r[key], 0));
  return {
    rows: memberRows,
    lines,
    hasKeptMoney,
    summary: { memberCount: memberRows.length, added: sum('added'), used: sum('used'), paidOut: sum('paidOut'), balance: sum('balance'), ...(hasKeptMoney ? { keptInBank: sum('keptInBank') } : {}) },
  };
}

const TRANSACTION_TYPE_LABELS = {
  loan: 'Loan disbursed',
  saving: 'Saving',
  fine: 'Fine',
  payment: 'Payment',
  loan_payment: 'Loan repayment',
  payout: 'Payout',
  cycle_reset: 'Cycle reset',
  contribution: 'Contribution',
  social_fund_credit: 'Social fund in',
  social_fund_debit: 'Social fund out',
  fund_credit: 'Fund in',
  fund_debit: 'Fund out',
  member_credit: 'Member credit',
  credit_applied: 'Credit used',
};

function buildTransactionsReport(transactions, { type } = {}) {
  const all = transactions || [];
  const labelOf = t => TRANSACTION_TYPE_LABELS[t] || t;
  const seen = new Set(all.map(t => t.type).filter(Boolean));
  const types = [...seen].map(value => ({ value, label: labelOf(value) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const rows = all
    .filter(t => !type || t.type === type)
    .map(t => {
      const { memberId, member } = memberOf(t.userId);
      return {
        date: toISODate(t.createdAt),
        memberId,
        member,
        type: t.type,
        typeLabel: labelOf(t.type),
        amount: round2(t.amount),
        note: t.note || '',
        _ts: t.createdAt ? new Date(t.createdAt).getTime() : 0,
      };
    })
    .sort((a, b) => b._ts - a._ts)
    .map(({ _ts, ...r }) => r);

  return {
    rows,
    summary: { count: rows.length, net: round2(rows.reduce((s, r) => s + r.amount, 0)) },
    types,
  };
}

module.exports = {
  buildLoanRow,
  buildLoanPaymentLines,
  buildLoansReport,
  buildSavingsReport,
  buildTransactionsReport,
  buildMemberCreditReport,
  TRANSACTION_TYPE_LABELS,
};
