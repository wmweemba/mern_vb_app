// Penalty review: propose, decide, apply (docs/plan_kamesha_phase_c.md). The server computes
// every proposal from the group's penaltyRules. Applying writes unpaid Fines only: it never
// changes the bank balance or writes a Transaction (fines credit the bank when paid).
const mongoose = require('mongoose');
const PenaltyReview = require('../models/PenaltyReview');
const Fine = require('../models/Fine');
const Saving = require('../models/Savings');
const Loan = require('../models/Loans');
const GroupMember = require('../models/GroupMember');
const { getSettings } = require('./groupSettingsController');
const { getOpenCycle } = require('../utils/cycleHelpers');
const { sendServerError } = require('../utils/sendServerError');
const P = require('../utils/penaltyReview');
const { arrearsInterestLine, applyArrearsAddOn } = require('../utils/arrearsInterest');

const fail = (status, message) => Object.assign(new Error(message), { status });
const sendError = (res, err, fallback) => {
  if (!err.status) return sendServerError(res, err, fallback);
  return res.status(err.status).json({ error: err.message });
};

const DECISIONS = ['approved', 'edited', 'waived'];
const money = (v) => `K${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const KIND_TEXT = {
  late_savings: 'late savings',
  missed_savings: 'savings not paid',
  late_instalment: 'late loan instalment',
  missed_instalment: 'loan instalment not paid',
  schedule_overrun: 'loan not repaid by the end of its schedule',
  arrears_interest: 'interest on the previous balance',
};

// Every endpoint needs the penalty rules switched on.
exports.requirePenaltyRules = async (req, res, next) => {
  try {
    const settings = await getSettings(req.groupId);
    if (!settings.penaltyRules?.enabled) {
      return res.status(404).json({ error: 'Penalty rules are not turned on for this group' });
    }
    req.groupSettings = settings;
    return next();
  } catch (err) { return sendError(res, err, 'Failed to read group settings'); }
};

async function openCycleOrFail(groupId, session = null) {
  const cycle = await getOpenCycle(groupId, session);
  if (!cycle) throw fail(400, 'This group has no open cycle, so a penalty review cannot be run');
  return cycle;
}

// The meeting day ('YYYY-MM-DD') in each calendar month of the cycle that has a meeting
// on or after the cycle start. Months the rule does not reach (a fifth Saturday) are skipped.
function cycleMeetings(cycle, rule) {
  const out = [];
  const start = P.lusakaParts(cycle.startDate);
  const endIdx = P.monthIndex(cycle.endDate);
  const startDay = P.lusakaYmd(cycle.startDate);
  const endDay = P.lusakaYmd(cycle.endDate);
  for (let idx = start.y * 12 + start.m; idx <= endIdx; idx++) {
    const day = P.meetingDayInMonth(rule, Math.floor(idx / 12), idx % 12);
    if (day && day >= startDay && day <= endDay) out.push(day);
  }
  return out;
}

const dayDate = (ymd) => P.lusakaInstant(ymd, '00:00');

function parseMeetingDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value.trim())) throw fail(400, 'meetingDate must be a date (YYYY-MM-DD)');
  const ymd = value.trim().slice(0, 10);
  const [y, m, d] = ymd.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) throw fail(400, 'meetingDate must be a real date');
  return ymd;
}

// Proposed lines for one meeting. Reads only; `session` lets the caller share a transaction.
async function computeLines({ groupScope, settings, cycle, meetingYmd, excludeReviewId, session = null }) {
  const rules = settings.penaltyRules;
  const times = P.meetingTimes(rules, meetingYmd);
  const meetingMonth = P.monthIndex(dayDate(meetingYmd));
  const cycleMonth = meetingMonth - P.monthIndex(cycle.startDate) + 1;

  const members = await GroupMember.find({ ...groupScope, active: true, deletedAt: null }).select('name').sort({ name: 1 }).session(session);
  const savings = await Saving.find({ ...groupScope, archived: { $ne: true }, cancelled: { $ne: true } }).session(session);
  const loans = await Loan.find({ ...groupScope, archived: { $ne: true }, accrualMode: { $ne: 'revolving' } }).session(session);

  // Loans whose end-of-schedule fine an earlier applied review already charged.
  const charged = new Set();
  const earlier = await PenaltyReview.find({
    ...groupScope, status: 'applied', ...(excludeReviewId ? { _id: { $ne: excludeReviewId } } : {}),
    'lines.kind': 'schedule_overrun',
  }).select('lines').session(session);
  for (const r of earlier) for (const l of r.lines) if (l.kind === 'schedule_overrun' && l.fineId) charged.add(String(l.loanId));

  // Unpaid fines on each loan feed the arrears-interest base (Phase E 3.1).
  const arrearsOn = settings.policies?.arrearsInterest === 'previous_balance';
  const finesByLoan = new Map();
  if (arrearsOn && loans.length) {
    const unpaid = await Fine.find({
      ...groupScope, loanId: { $in: loans.map(l => l._id) }, paid: false, cancelled: { $ne: true }, archived: { $ne: true },
    }).select('loanId amount').session(session);
    for (const f of unpaid) finesByLoan.set(String(f.loanId), (finesByLoan.get(String(f.loanId)) || 0) + f.amount);
  }

  const savedBy = new Map();
  for (const s of savings) {
    const id = String(s.userId);
    if (!savedBy.has(id)) savedBy.set(id, []);
    savedBy.get(id).push(s);
  }
  const loansBy = new Map();
  for (const l of loans) {
    const id = String(l.userId);
    if (!loansBy.has(id)) loansBy.set(id, []);
    loansBy.get(id).push(l);
  }

  const lines = [];
  for (const m of members) {
    const id = String(m._id);
    const mySavings = savedBy.get(id) || [];
    const myLoans = loansBy.get(id) || [];
    const add = (l) => lines.push({ ...l, memberId: m._id, username: m.name });

    // Savings are checked for everyone in cycle month 1, then for members who have saved
    // or borrowed this cycle.
    const covered = cycleMonth === 1 || mySavings.length > 0 || myLoans.length > 0;
    if (covered && cycleMonth >= 1 && cycleMonth <= settings.cycleLengthMonths) {
      const due = cycleMonth === 1 ? settings.minimumSavingsMonth1 : settings.minimumSavingsMonthly;
      const payments = mySavings.filter(s => s.month === cycleMonth).map(s => ({ amount: s.amount, receivedAt: s.receivedAt, fallback: s.date }));
      const line = P.savingsLine(due, payments, meetingYmd, times, rules);
      if (line) add(line);
    }
    for (const loan of myLoans) {
      for (const l of P.loanLines(loan, meetingYmd, meetingMonth, times, rules, charged.has(String(loan._id)))) add(l);
      if (arrearsOn) {
        const a = arrearsInterestLine(loan, meetingMonth, finesByLoan.get(String(loan._id)) || 0);
        if (a) add({ kind: 'arrears_interest', loanId: loan._id, installmentMonth: a.installmentMonth, basis: a.basis, proposedAmount: a.proposedAmount });
      }
    }
  }
  return lines;
}

const freshLine = (l) => ({
  memberId: l.memberId, username: l.username, kind: l.kind, loanId: l.loanId || null, installmentMonth: l.installmentMonth ?? null,
  basis: l.basis, proposedAmount: l.proposedAmount, decision: 'pending',
});

// Merges a recomputed proposal into a draft: a decision survives only when the line and
// its proposed amount are unchanged; anything else goes back to pending.
function mergeLines(existing, computed) {
  const old = new Map(existing.map(l => [P.lineKey(l), l]));
  return computed.map((c) => {
    const prev = old.get(P.lineKey(c));
    const fresh = freshLine(c);
    if (!prev) return fresh;
    if (prev.decision !== 'pending' && Math.abs(prev.proposedAmount - c.proposedAmount) < P.EPS) {
      return { ...fresh, _id: prev._id, decision: prev.decision, finalAmount: prev.finalAmount, reason: prev.reason, decidedBy: prev.decidedBy, decidedAt: prev.decidedAt };
    }
    return { ...fresh, _id: prev._id, ...(prev.decision !== 'pending' ? { note: 'The basis changed since this line was decided' } : {}) };
  });
}

// Penalties (fines) and arrears-interest add-ons are totalled apart: only fines become Fines.
const isInterest = (l) => l.kind === 'arrears_interest';
const decided = (l) => ['approved', 'edited'].includes(l.decision);
const totalsOf = (review) => {
  const lines = review.lines || [];
  const fines = lines.filter(l => !isInterest(l));
  const interest = lines.filter(isInterest);
  const finalOf = (list) => P.round2(list.filter(decided).reduce((s, l) => s + (l.finalAmount || 0), 0));
  return {
    lines: lines.length,
    pending: lines.filter(l => l.decision === 'pending').length,
    proposed: P.round2(fines.reduce((s, l) => s + l.proposedAmount, 0)),
    final: finalOf(fines),
    interestLines: interest.length,
    interestProposed: P.round2(interest.reduce((s, l) => s + l.proposedAmount, 0)),
    interestFinal: finalOf(interest),
  };
};
const present = (review) => ({ ...review.toObject(), meetingDay: P.lusakaYmd(review.meetingDate), totals: totalsOf(review) });

// POST /api/penalty-reviews/run { meetingDate }
exports.run = async (req, res) => {
  try {
    const settings = req.groupSettings;
    const meetingYmd = parseMeetingDay(req.body?.meetingDate);
    const cycle = await openCycleOrFail(req.groupId);
    if (!cycleMeetings(cycle, settings.penaltyRules.meetingRule).includes(meetingYmd)) {
      throw fail(400, 'That is not a meeting date in the current cycle');
    }
    if (meetingYmd > P.lusakaYmd(new Date())) throw fail(400, 'A review can only be run for a meeting that has happened');

    let review = await PenaltyReview.findOne({ ...req.groupScope, meetingDate: dayDate(meetingYmd) });
    if (review?.status === 'applied') throw fail(409, 'This meeting has already been reviewed and applied');

    const computed = await computeLines({ groupScope: req.groupScope, settings, cycle, meetingYmd, excludeReviewId: review?._id });
    if (!review) {
      try {
        review = await PenaltyReview.create({
          groupId: req.groupId, cycleNumber: cycle.cycleNumber, meetingDate: dayDate(meetingYmd),
          lines: computed.map(freshLine), createdBy: req.memberId,
        });
        return res.status(201).json({ review: present(review) });
      } catch (err) {
        // A simultaneous first run created it: fall through and refresh that draft.
        if (err.code !== 11000) throw err;
        review = await PenaltyReview.findOne({ ...req.groupScope, meetingDate: dayDate(meetingYmd) });
        if (review?.status === 'applied') throw fail(409, 'This meeting has already been reviewed and applied');
      }
    }
    review.lines = mergeLines(review.lines.map(l => l.toObject()), computed);
    review.cycleNumber = cycle.cycleNumber;
    await review.save();
    return res.json({ review: present(review) });
  } catch (err) { return sendError(res, err, 'Failed to run the penalty review'); }
};

// PATCH /api/penalty-reviews/:id/lines/:lineId { decision, amount?, reason? }
exports.decide = async (req, res) => {
  try {
    const { decision } = req.body || {};
    if (!DECISIONS.includes(decision)) throw fail(400, 'decision must be approved, edited or waived');
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length > 500) throw fail(400, 'The reason can be at most 500 characters');
    let amount;
    if (decision === 'edited') {
      amount = req.body.amount;
      if (amount === undefined || amount === null || amount === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) {
        throw fail(400, 'An edit needs an amount of 0 or more');
      }
      amount = P.round2(Number(amount));
    }
    if (decision !== 'approved' && !reason) throw fail(400, decision === 'waived' ? 'A waiver needs a reason' : 'An edit needs a reason');

    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.lineId)) throw fail(404, 'Line not found');
    const review = await PenaltyReview.findOne({ _id: req.params.id, ...req.groupScope });
    if (!review) throw fail(404, 'Penalty review not found');
    if (review.status === 'applied') throw fail(409, 'This review has been applied and can no longer be changed');
    const line = review.lines.id(req.params.lineId);
    if (!line) throw fail(404, 'Line not found');

    line.decision = decision;
    line.finalAmount = decision === 'waived' ? 0 : decision === 'edited' ? amount : line.proposedAmount;
    line.reason = reason || undefined;
    line.note = undefined;
    line.decidedBy = req.memberId;
    line.decidedAt = new Date();
    await review.save();
    return res.json({ review: present(review) });
  } catch (err) { return sendError(res, err, 'Failed to save the decision'); }
};

// POST /api/penalty-reviews/:id/apply
exports.apply = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, 'Penalty review not found');
    const session = await mongoose.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        const review = await PenaltyReview.findOne({ _id: req.params.id, ...req.groupScope }).session(session);
        if (!review) throw fail(404, 'Penalty review not found');
        if (review.status === 'applied') throw fail(409, 'This review has already been applied');
        const pending = review.lines.filter(l => l.decision === 'pending').length;
        if (pending) throw fail(400, `${pending} line${pending === 1 ? ' is' : 's are'} still pending. Approve, edit or waive every line before applying`);

        const cycle = await getOpenCycle(req.groupId, session);
        const meetingYmd = P.lusakaYmd(review.meetingDate);
        const meetingText = new Date(`${meetingYmd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
        const now = new Date();
        let count = 0; let total = 0; let interestTotal = 0; const interestLoans = new Set();
        for (const line of review.lines) {
          if (!['approved', 'edited'].includes(line.decision) || !(line.finalAmount > 0)) continue;
          if (isInterest(line)) {
            // Interest only: no Fine, no Transaction, no bank movement (Phase E 3.3).
            const loan = await Loan.findOne({ _id: line.loanId, ...req.groupScope }).session(session);
            const inst = loan?.installments.find(i => i.month === line.installmentMonth);
            if (!inst) throw fail(409, `The loan for ${line.username} changed since this review was drawn up. Refresh the review`);
            applyArrearsAddOn(inst, line.finalAmount);
            if (loan.fullyPaid) loan.fullyPaid = false;
            await loan.save({ session });
            line.appliedTo = { loanId: loan._id, installmentMonth: inst.month };
            interestTotal += line.finalAmount; interestLoans.add(String(loan._id));
            continue;
          }
          const [fine] = await Fine.create([{
            ...req.groupScope,
            userId: line.memberId,
            username: line.username,
            amount: line.finalAmount,
            note: `Penalty review, ${meetingText} meeting: ${KIND_TEXT[line.kind]}`,
            issuedBy: req.memberId,
            issuedAt: now,
            loanId: line.loanId || null,
            installmentMonth: line.installmentMonth ?? null,
            cycleNumber: review.cycleNumber,
            ...(cycle ? { cycleEndDate: cycle.endDate } : {}),
          }], { session });
          line.fineId = fine._id;
          count += 1; total += line.finalAmount;
        }
        review.status = 'applied';
        review.appliedBy = req.memberId;
        review.appliedAt = now;
        await review.save({ session });
        result = { review, count, total: P.round2(total), interestTotal: P.round2(interestTotal), interestLoans: interestLoans.size };
      });
    } finally {
      await session.endSession();
    }
    const parts = [`${result.count} fine${result.count === 1 ? '' : 's'} created, ${money(result.total)} in total`];
    if (result.interestLoans) parts.push(`${money(result.interestTotal)} interest added to ${result.interestLoans} loan${result.interestLoans === 1 ? '' : 's'}`);
    return res.json({
      review: present(result.review), finesCreated: result.count, totalFined: result.total,
      interestAdded: result.interestTotal, loansChanged: result.interestLoans, message: parts.join('; '),
    });
  } catch (err) { return sendError(res, err, 'Failed to apply the penalty review'); }
};

// GET /api/penalty-reviews/meetings: this cycle's meetings that can be reviewed, with status.
exports.meetings = async (req, res) => {
  try {
    const cycle = await openCycleOrFail(req.groupId);
    const today = P.lusakaYmd(new Date());
    const days = cycleMeetings(cycle, req.groupSettings.penaltyRules.meetingRule);
    const reviews = await PenaltyReview.find({ ...req.groupScope, cycleNumber: cycle.cycleNumber }).select('meetingDate status lines');
    const byDay = new Map(reviews.map(r => [P.lusakaYmd(r.meetingDate), r]));
    res.json({
      cycleNumber: cycle.cycleNumber,
      meetings: days.map(d => ({
        meetingDate: d, past: d <= today,
        review: byDay.has(d) ? { _id: byDay.get(d)._id, status: byDay.get(d).status, totals: totalsOf(byDay.get(d)) } : null,
      })),
    });
  } catch (err) { sendError(res, err, 'Failed to list meetings'); }
};

// GET /api/penalty-reviews?cycle=
exports.list = async (req, res) => {
  try {
    const query = { ...req.groupScope };
    if (req.query.cycle !== undefined) {
      const n = Number(req.query.cycle);
      if (!Number.isInteger(n) || n < 1) throw fail(400, 'cycle must be a whole number');
      query.cycleNumber = n;
    }
    const reviews = await PenaltyReview.find(query).sort({ meetingDate: -1 });
    res.json({ reviews: reviews.map(r => ({ _id: r._id, cycleNumber: r.cycleNumber, meetingDay: P.lusakaYmd(r.meetingDate), status: r.status, appliedAt: r.appliedAt, totals: totalsOf(r) })) });
  } catch (err) { sendError(res, err, 'Failed to list penalty reviews'); }
};

// GET /api/penalty-reviews/:id
exports.getOne = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, 'Penalty review not found');
    const review = await PenaltyReview.findOne({ _id: req.params.id, ...req.groupScope });
    if (!review) throw fail(404, 'Penalty review not found');
    const names = await GroupMember.find({ _id: { $in: [review.appliedBy, review.createdBy].filter(Boolean) }, ...req.groupScope }).select('name');
    const nameOf = (id) => names.find(n => String(n._id) === String(id))?.name || null;
    res.json({
      review: { ...present(review), appliedByName: nameOf(review.appliedBy), createdByName: nameOf(review.createdBy) },
      times: P.meetingTimes(req.groupSettings.penaltyRules, P.lusakaYmd(review.meetingDate)),
    });
  } catch (err) { sendError(res, err, 'Failed to fetch the penalty review'); }
};

exports._computeLines = computeLines;
