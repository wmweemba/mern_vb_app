// Forced borrowing by threshold (docs/plan_kamesha_phase_d.md Part 2). The server
// recomputes every figure; nothing the client sends is trusted beyond the officer's own
// inputs (pot, exclusions, note lines, kept amounts).
const mongoose = require('mongoose');
const Threshold = require('../models/Threshold');
const Loan = require('../models/Loans');
const GroupMember = require('../models/GroupMember');
const BankBalance = require('../models/BankBalance');
const MemberCredit = require('../models/MemberCredit');
const { getSettings } = require('./groupSettingsController');
const { getCurrentCycleNumber } = require('./cycleController');
const { getOpenCycle } = require('../utils/cycleHelpers');
const { resolveLoanAccrualKey } = require('../utils/strategies/loanAccrual');
const { computeThreshold } = require('../utils/threshold');
const { disburseScheduledLoan } = require('../utils/scheduledLoan');
const { lockMember } = require('../utils/memberGuard');
const { EPS, RETAINED, round2, listRetained } = require('../utils/memberCredit');
const { sendServerError } = require('../utils/sendServerError');

// A forced loan is repaid in one month (constitution; plan 2.1).
const FORCED_LOAN_MONTHS = 1;
const MAX_NOTE_LINES = 20;

const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });
const sendError = (res, err, fallback) => {
  if (!err.status) return sendServerError(res, err, fallback);
  return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
};

// Every endpoint needs the policy on and a scheduled-loan group.
exports.requireForcedBorrowing = async (req, res, next) => {
  try {
    const settings = await getSettings(req.groupId);
    if (settings.policies?.forcedBorrowing !== 'threshold') {
      return res.status(404).json({ error: 'Forced borrowing is not turned on for this group' });
    }
    if (!['scheduled_reducing', 'scheduled_flat'].includes(resolveLoanAccrualKey(settings))) {
      return res.status(400).json({ error: 'Forced borrowing needs a group with scheduled loans' });
    }
    req.groupSettings = settings;
    return next();
  } catch (err) { return sendError(res, err, 'Failed to read group settings'); }
};

async function currentCycle(groupId, session = null) {
  const open = await getOpenCycle(groupId, session);
  if (open) return { cycleNumber: open.cycleNumber, startDate: open.startDate };
  return { cycleNumber: await getCurrentCycleNumber(groupId, session), startDate: null };
}

// Month of a loan in Zambian time (UTC+2, no daylight saving).
const monthKey = (date) => new Date(new Date(date).getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 7);

// Every active member with everything borrowed this cycle, repaid loans included.
async function loadBorrowing(groupScope, session = null) {
  const members = await GroupMember.find({ ...groupScope, active: true, deletedAt: null }).select('name').sort({ name: 1 }).session(session);
  const loans = await Loan.find({ ...groupScope, archived: { $ne: true } }).select('userId amount createdAt').session(session);
  const byMember = new Map();
  for (const loan of loans) {
    const id = String(loan.userId);
    const cur = byMember.get(id) || { borrowed: 0, months: new Map() };
    cur.borrowed = round2(cur.borrowed + loan.amount);
    const month = monthKey(loan.createdAt);
    cur.months.set(month, round2((cur.months.get(month) || 0) + loan.amount));
    byMember.set(id, cur);
  }
  return members.map(m => {
    const b = byMember.get(String(m._id));
    return {
      userId: String(m._id),
      name: m.name,
      borrowed: b?.borrowed || 0,
      monthly: b ? [...b.months].sort(([a], [c]) => a.localeCompare(c)).map(([month, amount]) => ({ month, amount })) : [],
    };
  });
}

function parsePot(value) {
  const n = Number(value);
  if (value === '' || value === null || !Number.isFinite(n) || n <= 0) throw fail(400, 'The amount available to lend must be above 0');
  if (Math.abs(n - round2(n)) > 1e-9) throw fail(400, 'The amount available to lend can have at most 2 decimals');
  return round2(n);
}

function parseExcluded(value) {
  if (value === undefined || value === null) return new Set();
  if (!Array.isArray(value)) throw fail(400, 'excludedUserIds must be a list');
  return new Set(value.map(String));
}

// "For the record" lines. They are notes only and never change the calculation.
function parseNoteLines(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_NOTE_LINES) throw fail(400, `noteLines must be a list of at most ${MAX_NOTE_LINES} lines`);
  return value.map((line) => {
    const label = typeof line?.label === 'string' ? line.label.trim() : '';
    const amount = Number(line?.amount);
    if (!label || label.length > 100) throw fail(400, 'Every note line needs a label of at most 100 characters');
    if (line.amount === '' || line.amount === null || !Number.isFinite(amount)) throw fail(400, `Enter an amount for "${label}"`);
    return { label, amount: round2(amount) };
  });
}

// The whole member list, excluded members included (they take no forced loan).
function calculate({ borrowing, excluded, pot, settings }) {
  const roundingStep = settings.thresholdRoundingStep || 1;
  const interestRate = settings.interestRate;
  const result = computeThreshold({
    members: borrowing.filter(m => !excluded.has(m.userId)), pot, roundingStep, interestRate,
  });
  const computed = new Map(result.members.map(m => [m.userId, m]));
  return {
    pot, roundingStep, interestRate,
    exactThreshold: result.exactThreshold,
    threshold: result.threshold,
    members: borrowing.map(m => (computed.has(m.userId)
      ? { ...computed.get(m.userId), excluded: false }
      : { ...m, excluded: true, forcedAmount: 0, interest: 0 })),
    totals: result.totals,
  };
}

// What forced loans may pay out of. The bank balance includes money members left in the
// bank for their own loans, which is ring-fenced and not free to lend. Queries run one
// at a time so they can share a transaction session.
async function cashPosition(groupScope, session = null) {
  const bank = await BankBalance.findOne({ ...groupScope }).session(session);
  const retained = await listRetained(groupScope, {}, session);
  const bankBalance = round2(bank?.balance || 0);
  const keptInBank = round2(retained.reduce((s, e) => s + e.balance, 0));
  return { bankBalance, keptInBank, cashAvailable: round2(bankBalance - keptInBank) };
}

// How much of the forced loans, kept amounts included, the free cash does not cover.
// Newly kept money counts too: it joins the ring-fenced money, so it needs real cash
// behind it just as much as money paid out.
const shortfallOf = (forcedTotal, cashAvailable) => Math.max(0, round2(forcedTotal - cashAvailable));
const money = (v) => `K${v.toLocaleString('en-US')}`;

// Prefills for the note lines. General credit is split per member into what is left of
// future-savings deposits (spends are taken from other credit first) and the rest.
async function noteLinePrefills(groupScope) {
  const [cash, rows] = await Promise.all([
    cashPosition(groupScope),
    MemberCredit.find({ ...groupScope, purpose: { $ne: RETAINED }, archived: { $ne: true } }).select('userId amount purpose'),
  ]);
  const perMember = new Map();
  for (const r of rows) {
    const id = String(r.userId);
    const cur = perMember.get(id) || { total: 0, future: 0 };
    cur.total += r.amount;
    if (r.purpose === 'future_savings') cur.future += r.amount;
    perMember.set(id, cur);
  }
  let future = 0;
  let other = 0;
  for (const { total, future: f } of perMember.values()) {
    const share = Math.max(0, Math.min(f, total));
    future += share;
    other += total - share;
  }
  return {
    ...cash,
    noteLines: [
      { label: 'Bank balance', amount: cash.bankBalance },
      { label: 'Retained loans', amount: cash.keptInBank },
      { label: 'Future savings', amount: round2(future) },
      { label: 'Overpayments', amount: round2(other) },
    ],
  };
}

// GET /api/threshold/inputs
exports.getInputs = async (req, res) => {
  try {
    const cycle = await currentCycle(req.groupId);
    const [members, prefills, threshold] = await Promise.all([
      loadBorrowing(req.groupScope),
      noteLinePrefills(req.groupScope),
      Threshold.findOne({ ...req.groupScope, cycleNumber: cycle.cycleNumber }),
    ]);
    res.json({
      cycleNumber: cycle.cycleNumber,
      cycleStartDate: cycle.startDate,
      groupName: req.groupSettings.groupName,
      roundingStep: req.groupSettings.thresholdRoundingStep || 1,
      interestRate: req.groupSettings.interestRate,
      members,
      ...prefills,
      // Only a saved, unissued draft has forced loans waiting to be covered.
      shortfall: threshold?.status === 'draft' ? shortfallOf(threshold.totals.forced, prefills.cashAvailable) : null,
      threshold,
    });
  } catch (err) { sendError(res, err, 'Failed to load threshold inputs'); }
};

// POST /api/threshold/preview  - writes nothing
exports.preview = async (req, res) => {
  try {
    const pot = parsePot(req.body.pot);
    const excluded = parseExcluded(req.body.excludedUserIds);
    const noteLines = parseNoteLines(req.body.noteLines);
    const borrowing = await loadBorrowing(req.groupScope);
    const cash = await cashPosition(req.groupScope);
    const calc = calculate({ borrowing, excluded, pot, settings: req.groupSettings });
    res.json({ ...calc, noteLines, ...cash, shortfall: shortfallOf(calc.totals.forced, cash.cashAvailable) });
  } catch (err) { sendError(res, err, 'Failed to calculate the threshold'); }
};

// Kept amounts per member: 0 up to that member's forced loan.
function applyRetained(members, input) {
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) {
    throw fail(400, 'retained must be an object of member amounts');
  }
  const retained = input || {};
  const byId = new Map(members.map(m => [m.userId, m]));
  const amounts = new Map();
  for (const [userId, value] of Object.entries(retained)) {
    if (value === '' || value === null) continue;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw fail(400, 'A kept amount must be a number, 0 or more');
    if (Math.abs(n - round2(n)) > 1e-9) throw fail(400, 'A kept amount can have at most 2 decimals');
    if (n === 0) continue;
    const member = byId.get(userId);
    if (!member) throw fail(400, 'A kept amount was sent for someone who is not an active member');
    if (n > member.forcedAmount + EPS) {
      throw fail(400, `${member.name} cannot keep K${n}: their forced loan is K${member.forcedAmount}`);
    }
    amounts.set(userId, round2(n));
  }
  return members.map(m => ({ ...m, retainedAmount: amounts.get(m.userId) || 0 }));
}

const totalsOf = (calc, members) => ({
  forced: calc.totals.forced,
  interest: calc.totals.interest,
  overLend: calc.totals.overLend,
  retained: round2(members.reduce((s, m) => s + (m.retainedAmount || 0), 0)),
});

async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

// PUT /api/threshold  - saves or replaces this cycle's draft. The pot is never compared
// with the bank balance (plan 8, O4): a group may agree its own figure.
exports.saveDraft = async (req, res) => {
  try {
    const pot = parsePot(req.body.pot);
    const excluded = parseExcluded(req.body.excludedUserIds);
    const noteLines = parseNoteLines(req.body.noteLines);

    const saved = await inTransaction(async (session) => {
      const { cycleNumber } = await currentCycle(req.groupId, session);
      let doc = await Threshold.findOne({ ...req.groupScope, cycleNumber }).session(session);
      if (doc?.status === 'issued') throw fail(409, 'Forced loans have already been issued for this cycle');
      const borrowing = await loadBorrowing(req.groupScope, session);
      const calc = calculate({ borrowing, excluded, pot, settings: req.groupSettings });
      const members = applyRetained(calc.members, req.body.retained);
      if (!doc) doc = new Threshold({ ...req.groupScope, cycleNumber, createdBy: req.memberId });
      doc.set({
        status: 'draft', pot, noteLines, roundingStep: calc.roundingStep, interestRate: calc.interestRate,
        exactThreshold: calc.exactThreshold, threshold: calc.threshold, members,
        totals: totalsOf(calc, members), updatedAt: new Date(),
      });
      await doc.save({ session });
      return doc;
    });
    res.json({ message: 'Draft saved', threshold: saved });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Another officer saved at the same time. Reload and try again.' });
    return sendError(res, err, 'Failed to save the threshold');
  }
};

// POST /api/threshold/issue  - creates every forced loan, or none.
// Optional `expectedUpdatedAt`: the draft the officer confirmed on screen.
// `confirmOverLend`: required when the forced loans are more than the free cash, and
// must equal the shortfall as it stands inside this transaction.
exports.issue = async (req, res) => {
  try {
    const expected = req.body?.expectedUpdatedAt;
    const issued = await inTransaction(async (session) => {
      const { cycleNumber } = await currentCycle(req.groupId, session);
      const draft = await Threshold.findOne({ ...req.groupScope, cycleNumber }).session(session);
      if (!draft) throw fail(404, 'Save a draft before issuing forced loans');
      if (draft.status === 'issued') throw fail(409, 'Forced loans have already been issued for this cycle');
      if (expected && new Date(expected).getTime() !== draft.updatedAt.getTime()) {
        throw fail(409, 'The saved draft has changed: review it and issue again');
      }

      const settings = req.groupSettings;
      const borrowing = await loadBorrowing(req.groupScope, session);
      const excluded = new Set(draft.members.filter(m => m.excluded).map(m => String(m.userId)));
      const calc = calculate({ borrowing, excluded, pot: draft.pot, settings });

      const forcedBefore = new Map(draft.members.map(m => [String(m.userId), m.forcedAmount]));
      const forcedNow = new Map(calc.members.map(m => [m.userId, m.forcedAmount]));
      const changed = [...new Set([...forcedBefore.keys(), ...forcedNow.keys()])]
        .some(id => Math.abs((forcedBefore.get(id) || 0) - (forcedNow.get(id) || 0)) > EPS);
      if (changed || calc.interestRate !== draft.interestRate) {
        throw fail(409, 'Borrowing changed since this was saved: review and save again');
      }

      const kept = Object.fromEntries(draft.members.map(m => [String(m.userId), m.retainedAmount]));
      const members = applyRetained(calc.members, kept);
      const forced = members.filter(m => m.forcedAmount > 0);
      if (!forced.length) throw fail(400, 'No member needs a forced loan');

      const cashNeeded = round2(forced.reduce((s, m) => s + m.forcedAmount - m.retainedAmount, 0));
      const cash = await cashPosition(req.groupScope, session);
      const forcedTotal = calc.totals.forced;
      const shortfall = shortfallOf(forcedTotal, cash.cashAvailable);
      const figures = { cashNeeded, forcedTotal, ...cash, shortfall };
      // No confirmation can pay out cash the bank does not hold.
      if (cashNeeded > cash.bankBalance + EPS) {
        throw fail(409, `Not enough cash: these loans pay out ${money(cashNeeded)} but the bank balance is ${money(cash.bankBalance)}`, figures);
      }
      const confirmed = req.body?.confirmOverLend;
      const isConfirming = confirmed !== undefined && confirmed !== null;
      const matches = typeof confirmed === 'number' && Math.abs(confirmed - shortfall) < EPS;
      const explanation = `These forced loans total ${money(forcedTotal)} but only ${money(cash.cashAvailable)} is free (bank ${money(cash.bankBalance)} less ${money(cash.keptInBank)} kept in the bank for members' loans). Over-lend ${money(shortfall)}.`;
      if (shortfall > EPS && !matches) {
        throw fail(409, isConfirming ? `The over-lend is not what was confirmed. ${explanation}` : explanation, figures);
      }
      if (shortfall <= EPS && isConfirming && !matches) {
        throw fail(409, 'The figures have changed and there is no longer an over-lend. Review and issue again.', figures);
      }

      // No savings-multiple limit and no term-by-amount table: a forced loan is not a
      // request, and always runs for one month at the group's rate.
      const loanIds = new Map();
      const createdAt = new Date();
      for (const m of forced) {
        await lockMember(m.userId, session);
        const loan = await disburseScheduledLoan({
          groupScope: req.groupScope, groupId: req.groupId, userId: new mongoose.Types.ObjectId(m.userId),
          amount: m.forcedAmount, durationMonths: FORCED_LOAN_MONTHS, interestRate: calc.interestRate,
          settings, createdAt, retainedAmount: m.retainedAmount, recordedBy: req.memberId,
          loanFields: { forced: true, thresholdId: draft._id }, session,
        });
        loanIds.set(m.userId, loan._id);
      }

      if (shortfall > EPS) draft.overLendConfirmed = { amount: shortfall, by: req.memberId, at: createdAt };
      draft.set({
        status: 'issued', exactThreshold: calc.exactThreshold, threshold: calc.threshold,
        roundingStep: calc.roundingStep,
        members: members.map(m => ({ ...m, loanId: loanIds.get(m.userId) || null })),
        totals: totalsOf(calc, members), issuedBy: req.memberId, issuedAt: createdAt, updatedAt: createdAt,
      });
      await draft.save({ session });
      return draft;
    });
    // Responds only after the commit has landed.
    res.status(201).json({ message: 'Forced loans issued', threshold: issued });
  } catch (err) { sendError(res, err, 'Failed to issue forced loans'); }
};
