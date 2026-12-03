/**
 * Pure planner for scripts/seedGroupFromFixture.js: turns the Kamesha fixture
 * (scripts/extractKameshaWorkbook.js output) into an ordered list of operations.
 * No database access, so it can be dry-run and unit tested with made-up data.
 *
 * Rules (docs/plan_kamesha_phase_f.md section 3 F2, plus William's answers after F1):
 *  - The sheet is the source of truth for WHO paid WHAT. The bank statement gives timing only.
 *  - July to October payments: on time = Friday before the meeting 12:00 Lusaka; a savings
 *    payment the sheet penalised as late = meeting Saturday 09:00; missed = meeting day 15:00.
 *  - November payments use the extracted arrival times. A sheet payment with no bank credit is
 *    recorded as on time (Friday 13 Nov, date only) unless the sheet marks it late.
 *  - History is copied, not recalculated. November penalties are NOT seeded (the walkthrough runs
 *    that review); manual meeting fines are.
 */
const P = require('../../utils/penaltyReview');
const calc = require('../../utils/loanCalculator');

const r2 = P.round2;
const PENALTY_KINDS = ['late_savings', 'missed_savings', 'missed_instalment'];
const GAP_LIMIT = 5000;

const addMonths = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const diffMonths = (a, b) => {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
};

// monthRank orders ops: -1 setup, 0..n calendar months from the cycle start, 99 later receipts.
const PHASE = { opening: -2, adminFund: -1, saving: 1, instPay: 2, meetingFine: 3, disburse: 5, review: 6, finePay: 7, credit: 8 };

function buildPlan(fx) {
  const issues = [];
  const note = (kind, member, message) => issues.push({ kind, member: member || null, message });
  const cycle = fx.group.cycle;
  const settings = fx.group.settings;
  const rules = settings.penaltyRules;
  const months = cycle.meetings.filter((m) => !m.future).map((m) => m.month); // July to November
  const lastMonth = months[months.length - 1];
  const pastMonths = months.slice(0, -1);
  const meetingYmd = (ym) => cycle.meetings.find((m) => m.month === ym).date;
  const monthRank = (ym) => diffMonths(cycle.startMonth, ym);
  const cycleMonthNo = (ym) => monthRank(ym) + 1;
  const T = {
    onTime: (ym) => P.lusakaInstant(P.shiftDay(meetingYmd(ym), -1), '12:00'),
    late: (ym) => P.lusakaInstant(meetingYmd(ym), '09:00'),
    missed: (ym) => P.lusakaInstant(meetingYmd(ym), '15:00'),
    meetingFine: (ym) => P.lusakaInstant(meetingYmd(ym), '10:00'),
    review: (ym) => P.lusakaInstant(meetingYmd(ym), '16:00'),
    disburse: (ym) => P.lusakaInstant(meetingYmd(ym), '17:00'),
  };
  const cycleStart = P.lusakaInstant(`${cycle.startMonth}-01`, '08:00');
  const ops = [];
  let seq = 0;
  const push = (op) => { const o = { seq: seq++, later: false, ...op }; ops.push(o); return o; };

  // November arrivals: instants and received times
  const instantOf = (a) => ({
    at: P.lusakaInstant(a.date, a.time || '12:00'),
    receivedAt: a.time ? P.lusakaInstant(a.date, a.time) : undefined,
  });
  const novPay = (member, purpose) => fx.novemberPayments.filter((p) => p.member === member && p.purpose === purpose);
  // The cash arrivals of one November payment. A sheet amount with no bank credit becomes an
  // on-time arrival on Friday 13 Nov (date only). Under K1 left over is rounding: it joins the last arrival.
  function arrivalsOf(p) {
    const items = p.arrivals.map((a) => ({ cash: a.amount, date: a.date, time: a.time || null, later: !!a.laterReceipt, creditId: a.creditId || null, late: !!a.late, synthetic: false }));
    const unc = r2(p.cashAmount - items.reduce((s, i) => s + i.cash, 0));
    if (Math.abs(unc) > 0.005) {
      if (items.length && Math.abs(unc) <= 1) {
        items[items.length - 1].cash = r2(items[items.length - 1].cash + unc);
        items[items.length - 1].rounded = unc;
      } else if (unc > 0) {
        items.push({ cash: unc, date: '2026-11-13', time: null, later: false, creditId: null, late: false, synthetic: true });
      } else {
        note('over_covered', p.member, `November ${p.purpose}: bank arrivals exceed the sheet cash by K${-unc}`);
      }
    }
    return items;
  }

  // ── Savings ────────────────────────────────────────────────────────────────
  for (const m of fx.members) {
    for (const s of m.savings) {
      if (!(s.amount > 0) || !pastMonths.includes(s.month)) continue;
      const kinds = m.fines.filter((f) => f.month === s.month).map((f) => f.kind);
      const at = kinds.includes('missed_savings') ? T.missed(s.month) : kinds.includes('late_savings') ? T.late(s.month) : T.onTime(s.month);
      push({ kind: 'saving', phase: PHASE.saving, ym: s.month, member: m.name, amount: s.amount, cycleMonth: cycleMonthNo(s.month), at, receivedAt: at });
    }
    let novTotal = 0;
    for (const p of novPay(m.name, 'savings')) {
      for (const a of arrivalsOf(p)) {
        const t = instantOf(a);
        push({ kind: 'saving', phase: PHASE.saving, ym: lastMonth, member: m.name, amount: a.cash, cycleMonth: cycleMonthNo(lastMonth), ...t, later: a.later, creditId: a.creditId, synthetic: a.synthetic });
        novTotal += a.cash;
      }
    }
    const sheetNov = (m.savings.find((s) => s.month === lastMonth) || {}).amount || 0;
    if (Math.abs(sheetNov - novTotal) > 0.005) note('nov_savings_mismatch', m.name, `November savings: member sheet K${sheetNov} vs payments planned K${novTotal}`);
  }

  // ── Fines (collected first; loans decide which are settled by loan payments) ─
  const fines = new Map(); // key -> record
  const novFinePool = new Map(); // member -> [{cash, date, time, later, ...}]
  for (const p of fx.novemberPayments.filter((x) => x.purpose === 'fine')) {
    if (!novFinePool.has(p.member)) novFinePool.set(p.member, []);
    novFinePool.get(p.member).push(...arrivalsOf(p));
  }
  const expectedNovemberPenalties = [];
  for (const m of fx.members) {
    for (const f of m.fines) {
      if (f.month > lastMonth) continue;
      if (f.kind === null) { note('unclassified_fine', m.name, `${f.month} K${f.amount} not seeded: no kind`); continue; }
      if (f.month === lastMonth && PENALTY_KINDS.includes(f.kind)) {
        expectedNovemberPenalties.push({ member: m.name, kind: f.kind, amount: f.amount, paid: f.paid });
        note('november_penalty_not_seeded', m.name, `${f.month} ${f.kind} K${f.amount}: not seeded, the November review produces it`);
        continue;
      }
      fines.set(`${m.name}|${f.id}`, { key: `${m.name}|${f.id}`, member: m.name, ...f, review: PENALTY_KINDS.includes(f.kind) });
    }
  }

  // ── Loans ──────────────────────────────────────────────────────────────────
  const loanInfo = new Map();
  const rate = settings.interestRate;
  for (const loan of fx.loans) {
    const sched = calc(loan.amount, loan.termMonths, rate, 'reducing').schedule;
    const ym0 = loan.monthTaken;
    if (!pastMonths.includes(ym0)) { note('loan_not_in_past_months', loan.member, `loan taken ${ym0} is outside July to October: not seeded`); continue; }
    const memberFx = fx.members.find((m) => m.name === loan.member);
    const info = { loan, sched, ym0, addons: [], payments: [] };
    loanInfo.set(loan.member, info);

    // Arrears add-ons: the sheet's actual interest above the printed interest, applied at the meeting before.
    sched.forEach((inst) => {
      const X = addMonths(ym0, inst.month);
      if (X > lastMonth) return;
      const lm = loan.months.find((x) => x.month === X);
      const diff = lm && lm.interest != null ? r2(lm.interest - inst.interest) : 0;
      if (diff > 0.005) info.addons.push({ k: inst.month, ym: X, amount: diff, reviewYm: addMonths(X, -1) < cycle.startMonth ? ym0 : addMonths(X, -1) });
      else if (diff < -0.005) note('interest_below_schedule', loan.member, `${X}: sheet interest K${lm.interest} is below the printed K${inst.interest}; not adjusted`);
    });

    push({ kind: 'disburse', phase: PHASE.disburse, ym: ym0, member: loan.member, amount: loan.amount, kept: loan.keptAmount || 0, termMonths: loan.termMonths, at: T.disburse(ym0) });

    // Payments, July to October
    for (const lm of loan.months) {
      if (!(lm.payment > 0) || !pastMonths.includes(lm.month)) continue;
      const k = diffMonths(ym0, lm.month);
      const inst = sched.find((s) => s.month === k);
      const penalised = memberFx.fines.some((f) => f.month === lm.month && f.kind === 'missed_instalment');
      const full = inst && lm.payment >= inst.total - 0.5;
      const at = penalised && full ? T.missed(lm.month) : T.onTime(lm.month);
      info.payments.push(push({ kind: 'instPay', phase: PHASE.instPay, ym: lm.month, member: loan.member, amount: lm.payment, retained: 0, at, receivedAt: at }));
    }
    // November payments. Kept money pays the instalment (William, 3 Dec: "kept money pays", as the sheet does).
    // The cash the bank shows is recorded as cash; the kept part is applied from the money held for this loan.
    for (const p of novPay(loan.member, 'loan')) {
      const items = arrivalsOf(p);
      const keptLeft = p.keptApplied || 0;
      if (!items.length && keptLeft > 0) items.push({ cash: 0, date: '2026-11-13', time: null, later: false, creditId: null, late: false, synthetic: true });
      items.forEach((a, i) => {
        const t = instantOf(a);
        info.payments.push(push({
          kind: 'instPay', phase: PHASE.instPay, ym: lastMonth, member: loan.member,
          amount: r2(a.cash + (i === 0 ? keptLeft : 0)), retained: i === 0 ? keptLeft : 0,
          ...t, later: a.later, creditId: a.creditId, synthetic: a.synthetic, lateFlag: a.late,
        }));
      });
    }
    const keptUsed = r2(info.payments.reduce((s, o) => s + o.retained, 0));
    if (keptUsed > (loan.keptAmount || 0) + 0.005) note('kept_over_used', loan.member, `kept applied K${keptUsed} exceeds the kept amount K${loan.keptAmount}`);

    // Totals: fines in the loan table settled by loan payments, and rounding
    info.payments.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const totalDue = r2(sched.reduce((s, i) => s + i.total, 0) + info.addons.reduce((s, a) => s + a.amount, 0));
    const paid = r2(info.payments.reduce((s, o) => s + o.amount, 0));
    const loanFines = [...fines.values()].filter((f) => f.member === loan.member && f.kind === 'missed_instalment' && f.source === 'loan table' && f.paid);
    const F = r2(loanFines.reduce((s, f) => s + f.amount, 0));
    const last = info.payments[info.payments.length - 1];
    if (F > 0 && last) {
      const excess = r2(paid - totalDue);
      if (Math.abs(excess - F) <= 1 && last.amount > F && last.retained === 0) {
        last.amount = r2(last.amount - F);
        for (const f of loanFines) {
          f.settledByLoanPayment = true;
          push({ kind: 'finePay', phase: PHASE.finePay, ym: last.ym, fineKey: f.key, member: loan.member, amount: f.amount, at: last.at, receivedAt: last.receivedAt, later: last.later, viaLoanPayment: true });
        }
        note('loan_fine_settled_by_loan_payment', loan.member, `K${F} of the loan payments settles the loan-table penalty (sheet balance reached 0)`);
      } else {
        note('loan_fine_not_settled', loan.member, `sheet says a loan-table penalty of K${F} is paid but payments (K${paid}) less instalments due (K${totalDue}) is K${excess}; left unpaid`);
        for (const f of loanFines) f.forceUnpaid = true;
      }
    }
    const loanPaid = r2(info.payments.reduce((s, o) => s + o.amount, 0));
    const residual = r2(totalDue - loanPaid);
    if (last && loanPaid >= totalDue - 0.02 - 1e-9 && Math.abs(residual) > 0.0001 && Math.abs(residual) <= 0.02) {
      last.amount = r2(last.amount + residual);
      last.rounding = residual;
      note('rounding', loan.member, `last payment adjusted by K${residual} so the instalments close exactly (calculator vs sheet rounding)`);
    } else if (last && loanPaid > totalDue + 1) {
      const over = r2(loanPaid - totalDue);
      last.amount = r2(last.amount - over);
      push({ kind: 'credit', phase: PHASE.credit, ym: last.ym, member: loan.member, amount: over, creditKind: 'overpayment', purpose: 'general', at: last.at, receivedAt: last.receivedAt, later: last.later, note: 'Loan payment above what the schedule needed, kept as credit' });
      note('loan_overpayment', loan.member, `payments exceed what is owed by K${over}; the extra is kept as member credit`);
    }
  }

  // ── Fine issue and fine payment ops ────────────────────────────────────────
  for (const f of fines.values()) {
    const m = f.member;
    const issuedAt = f.review ? T.review(f.month) : T.meetingFine(f.month);
    f.issuedAt = issuedAt;
    let k = null;
    let loanMember = null;
    if (f.kind === 'missed_instalment') {
      const info = loanInfo.get(m);
      if (info) {
        const kk = diffMonths(info.ym0, f.month);
        if (kk >= 1 && kk <= info.loan.termMonths) { k = kk; loanMember = m; }
        else note('fine_instalment_out_of_range', m, `${f.month} K${f.amount} missed_instalment does not fall on an instalment month; seeded without a loan link`);
      }
    }
    f.loanMember = loanMember;
    f.installmentMonth = k;
    if (!f.review) {
      // a meeting fine paid before its issue time is issued just before the payment
      push({ kind: 'meetingFine', phase: PHASE.meetingFine, ym: f.month, fineKey: f.key, member: m, amount: f.amount, at: issuedAt, note: f.note || 'Meeting fine (from the sheet)' });
    }
  }
  // payments of fines not settled by loan payments
  for (const f of fines.values()) {
    if (!f.paid || f.settledByLoanPayment || f.forceUnpaid) continue;
    if (f.paidAmount != null && f.paidAmount < f.amount - 0.005) { note('fine_part_paid', f.member, `${f.month} K${f.amount}: only K${f.paidAmount} paid; left unpaid`); continue; }
    let at; let receivedAt; let later = false;
    const paidMonth = f.paidMonth && f.paidMonth > f.month ? f.paidMonth : f.month;
    if (paidMonth !== lastMonth) {
      at = T.onTime(paidMonth);
    } else {
      const pool = novFinePool.get(f.member) || [];
      const hit = pool.find((a) => !a.used && a.cash + 0.005 >= f.amount && Math.abs(a.cash - f.amount) < 0.005) || pool.find((a) => !a.used && a.cash + 0.005 >= f.amount);
      if (hit) {
        hit.cash = r2(hit.cash - f.amount);
        if (hit.cash <= 0.005) hit.used = true;
        ({ at, receivedAt } = instantOf(hit));
        later = hit.later;
      } else {
        at = P.lusakaInstant('2026-11-13', '12:00');
        note('fine_payment_no_cash_record', f.member, `${f.month} K${f.amount} paid in November with no matching November fine payment on the sheet; dated Fri 13 Nov`);
      }
    }
    const minAt = new Date(f.issuedAt.getTime() + 30 * 60 * 1000);
    if (at < minAt) {
      // the sheet has no charge date: issue it a minute before the payment arrived
      f.issuedAt = new Date(at.getTime() - 60 * 1000);
      const issueOp = ops.find((o) => o.kind === 'meetingFine' && o.fineKey === f.key);
      if (issueOp) issueOp.at = f.issuedAt;
      else note('review_fine_paid_early', f.member, `${f.month} penalty K${f.amount} paid before its review time`);
    }
    push({ kind: 'finePay', phase: PHASE.finePay, ym: paidMonth, fineKey: f.key, member: f.member, amount: f.amount, at, receivedAt, later });
  }
  // leftovers in the November fine pool
  for (const [member, pool] of novFinePool) {
    for (const a of pool) {
      if (a.used || a.cash <= 0.005) continue;
      if (a.later) {
        const t = instantOf(a);
        push({ kind: 'credit', phase: PHASE.credit, ym: lastMonth, member, amount: a.cash, creditKind: 'deposit', purpose: 'general', ...t, later: true, creditId: a.creditId, note: 'Received 14 Nov after the agreed balance. The sheet shows a K200 late-savings fine, which the November review has not charged yet, so it is held as credit.' });
        note('later_fine_held_as_credit', member, `K${a.cash} received for a fine the November review has not charged yet: posted as member credit`);
      } else {
        note('fine_payment_not_recorded', member, `K${a.cash} of a November fine payment has no fine to settle and is not recorded`);
      }
    }
  }

  // ── Reviews (July to October) ──────────────────────────────────────────────
  for (const ym of pastMonths) {
    const lines = [];
    const mtg = meetingYmd(ym);
    const times = P.meetingTimes(rules, mtg);
    for (const f of fines.values()) {
      if (!f.review || f.month !== ym) continue;
      let basis = { due: 0, paidByDeadline: 0, paidByCutoff: 0, lastArrival: null, timeUnknown: false };
      let computedKind = null;
      if (f.kind === 'late_savings' || f.kind === 'missed_savings') {
        const due = cycleMonthNo(ym) === 1 ? settings.minimumSavingsMonth1 : settings.minimumSavingsMonthly;
        const pays = ops.filter((o) => o.kind === 'saving' && o.member === f.member && o.ym === ym).map((o) => ({ amount: o.amount, receivedAt: o.receivedAt, fallback: o.at }));
        const l = P.savingsLine(due, pays, mtg, times, rules);
        if (l) { basis = l.basis; computedKind = l.kind; } else basis.due = due;
      } else if (f.loanMember) {
        const info = loanInfo.get(f.loanMember);
        const inst = info.sched.find((s) => s.month === f.installmentMonth);
        const pays = ops.filter((o) => o.kind === 'instPay' && o.member === f.loanMember && o.ym === ym).map((o) => ({ amount: o.amount, receivedAt: o.receivedAt, fallback: o.at }));
        const l = inst ? P.instalmentLine(inst.total, pays, mtg, times, rules) : null;
        if (l) { basis = l.basis; computedKind = l.kind; } else if (inst) basis.due = inst.total;
      }
      lines.push({ type: 'fine', fineKey: f.key, member: f.member, kind: f.kind, amount: f.amount, loanMember: f.loanMember, installmentMonth: f.installmentMonth, basis, computedKind });
    }
    for (const [member, info] of loanInfo) {
      for (const a of info.addons) {
        if (a.reviewYm !== ym) continue;
        lines.push({ type: 'addon', member, kind: 'arrears_interest', amount: a.amount, loanMember: member, installmentMonth: a.k, basis: {} });
      }
    }
    push({ kind: 'review', phase: PHASE.review, ym, meetingYmd: mtg, at: T.review(ym), lines });
  }

  // ── Credits: future savings, Veronique's K400, later receipts without a fine ─
  const futureAt = P.lusakaInstant('2026-11-13', '12:00');
  for (const m of fx.members) {
    for (const fs of m.futureSavings || []) {
      push({ kind: 'credit', phase: PHASE.credit, ym: lastMonth, member: m.name, amount: fs.amount, creditKind: 'deposit', purpose: 'future_savings', forMonth: cycleMonthNo(fs.month), at: futureAt, note: `Future savings for ${fs.month}` });
    }
  }
  if (fx.group.veroniqueCredit && fx.group.veroniqueCredit.amount > 0) {
    const v = fx.members.find((m) => m.name.startsWith('Veronique'));
    push({ kind: 'credit', phase: PHASE.credit, ym: lastMonth, member: v.name, amount: fx.group.veroniqueCredit.amount, creditKind: 'deposit', purpose: 'future_savings', forMonth: 6, at: futureAt, note: 'Kept in the bank towards December savings' });
  }
  for (const lr of fx.laterReceipts || []) {
    for (const part of lr.parts || []) {
      if (part.purpose !== 'unallocated') continue;
      push({ kind: 'credit', phase: PHASE.credit, ym: lastMonth, member: lr.member, amount: part.amount, creditKind: 'deposit', purpose: 'general', at: lr.date ? P.lusakaInstant(lr.date, lr.time || '18:00') : P.lusakaInstant('2026-11-14', '18:00'), later: true, creditId: lr.id, note: 'Received after the meeting; the split between savings, instalment and penalties is not on any source, so it is held as credit' });
      note('later_unallocated_held_as_credit', lr.member, `K${part.amount} (${lr.id}) held as general credit: date and split are unknown (dated Sat 14 Nov 18:00)`);
    }
  }

  // ── Admin Fund ─────────────────────────────────────────────────────────────
  if (fx.group.adminFund && fx.group.adminFund.total > 0) {
    push({ kind: 'adminFund', phase: PHASE.adminFund, ym: cycle.startMonth, amount: fx.group.adminFund.total, at: cycleStart });
  }

  // ── Order and projection ───────────────────────────────────────────────────
  const rank = (o) => (o.later ? 99 : o.kind === 'adminFund' || o.kind === 'opening' ? -1 : monthRank(o.ym));
  ops.sort((a, b) => rank(a) - rank(b) || a.phase - b.phase || a.at - b.at || a.seq - b.seq);

  const cash = (o) => {
    switch (o.kind) {
      case 'saving': case 'finePay': case 'credit': return o.amount;
      case 'instPay': return r2(o.amount - o.retained);
      case 'disburse': return -r2(o.amount - o.kept);
      default: return 0;
    }
  };
  const projectedBeforeLater = r2(ops.filter((o) => !o.later).reduce((s, o) => s + cash(o), 0));
  const laterCash = r2(ops.filter((o) => o.later).reduce((s, o) => s + cash(o), 0));
  const target = fx.group.bank.agreedBalance;
  const gap = r2(target - projectedBeforeLater);

  return {
    ops, fines, loanInfo, issues, expectedNovemberPenalties, cycleStart,
    projectedBeforeLater, laterCash, target, gap, gapOk: Math.abs(gap) <= GAP_LIMIT, gapLimit: GAP_LIMIT,
    cash,
  };
}

module.exports = { buildPlan, addMonths, diffMonths, GAP_LIMIT, PENALTY_KINDS };
