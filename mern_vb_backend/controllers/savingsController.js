const mongoose = require('mongoose');
const Saving = require('../models/Savings');
const Loan = require('../models/Loans');
const GroupMember = require('../models/GroupMember');
const Transaction = require('../models/Transaction');
const { logTransaction } = require('./transactionController');
const { updateBankBalance } = require('./bankBalanceController');
const { getSettings } = require('./groupSettingsController');
const { resolveEntryDate } = require('../utils/cycleHelpers');
const { parseReceivedAt } = require('../utils/receivedAt');
const { lockMember } = require('../utils/memberGuard');
const {
  round2, assertCreditRole, parseCreditAmount, assertNoUnpaidFines, assertNothingOverdue,
  spendCredit, findUnreversedApplied, restoreApplied,
} = require('../utils/memberCredit');
const { Parser } = require('json2csv');

// Optional free text kept with the entry. Returns '' when absent or blank.
function parseNotes(input) {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') throw Object.assign(new Error('Notes must be text'), { status: 400 });
  const text = input.trim();
  if (text.length > 1000) throw Object.assign(new Error('Notes can be at most 1000 characters'), { status: 400 });
  return text;
}

exports.createSaving = async (req, res) => {
  const { username, month, amount, date } = req.body;
  try {
    const notes = parseNotes(req.body.notes);
    const settings = await getSettings(req.groupId);
    // Optional arrival time (Africa/Lusaka). Validated up front; unset when not sent.
    const receivedAt = parseReceivedAt(req.body.receivedAt);

    // Part (or all) of this saving may come from the member's credit; the rest is cash.
    const creditAmount = parseCreditAmount(req.body.creditAmount);
    if (creditAmount > 0) {
      assertCreditRole(req);
      if (creditAmount > Number(amount) + 0.005) return res.status(400).json({ error: 'Credit used cannot be more than the saving amount' });
    }
    const cashAmount = creditAmount > 0 ? round2(Number(amount) - creditAmount) : Number(amount);
    // The record's arrival time describes the cash; with no cash there is none.
    const recordReceivedAt = cashAmount > 0 ? receivedAt : undefined;

    const member = await GroupMember.findOne({ name: username, ...req.groupScope, active: true, deletedAt: null });
    if (!member) return res.status(400).json({ error: 'Member not found' });
    const userId = member._id;

    // Backdating (a caller-supplied `date`) is restricted to admin/treasurer and
    // must fall within the currently open cycle — see
    // docs/plan_configurable_group_rules.md Phase 5. Any allowed role may still
    // record a savings entry dated "now".
    if (date && !['admin', 'treasurer'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Only admin or treasurer may backdate a savings entry' });
    }
    const savingDate = await resolveEntryDate(req.groupId, date);

    let fine = 0;
    let interest = +(amount * (settings.savingsInterestRate / 100)).toFixed(2);

    if (month === 1 && amount < settings.minimumSavingsMonth1) fine = settings.savingsShortfallFine;
    else if (month > 1 && amount < settings.minimumSavingsMonthly) fine = settings.savingsShortfallFine;
    else if (month <= 3 && amount > settings.maximumSavingsFirst3Months) return res.status(400).json({ error: `Cannot save more than K${settings.maximumSavingsFirst3Months.toLocaleString()} in the first 3 months` });

    // One transaction: the saving, its Transaction and the bank balance commit together
    // or not at all. The response is sent only after the commit.
    const session = await mongoose.startSession();
    let saving;
    try {
      await session.withTransaction(async () => {
        if (creditAmount > 0) {
          // Credit clears fines and overdue instalments before it can become a saving.
          await lockMember(userId, session);
          await assertNoUnpaidFines(req.groupScope, userId, session);
          await assertNothingOverdue(req.groupScope, userId, session);
        }
        saving = new Saving({
          ...req.groupScope,
          userId,
          month,
          amount,
          date: savingDate,
          ...(recordReceivedAt ? { receivedAt: recordReceivedAt } : {}),
          fine,
          interestEarned: interest,
          ...(notes ? { notes } : {}),
        });
        await saving.save({ session });
        const tx = await logTransaction({
          userId,
          type: 'saving',
          amount,
          referenceId: saving._id,
          note: `Savings of K${amount} for month ${month}.`,
          groupId: req.groupId,
          createdAt: savingDate,
          receivedAt: recordReceivedAt,
        }, session);
        if (creditAmount > 0) {
          await spendCredit({
            groupScope: req.groupScope, groupId: req.groupId, userId, amount: creditAmount, kind: 'applied_saving',
            sourceType: 'saving', sourceId: saving._id, transactionId: tx._id, forMonth: month, recordedBy: req.memberId, session,
          });
          await logTransaction({
            userId, type: 'credit_applied', amount: -creditAmount, referenceId: saving._id,
            note: `K${creditAmount} of credit used for savings, month ${month}.`, groupId: req.groupId,
          }, session);
        }
        await updateBankBalance(creditAmount > 0 ? cashAmount : amount, req.groupId, session);
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json(saving);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to save contribution', details: err.message });
  }
};

exports.getSavingsByUser = async (req, res) => {
  try {
    const savings = await Saving.find({ userId: req.params.id, ...req.groupScope, archived: { $ne: true } });
    res.json(savings);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch savings' });
  }
};

exports.getAllSavings = async (req, res) => {
  try {
    const savings = await Saving.find({ ...req.groupScope, archived: { $ne: true } })
      .populate('userId', 'name email');
    res.json(savings);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch all savings' });
  }
};

// Fields an edit may change. Anything else is refused (it used to be copied raw onto
// the document, which let a request move a saving to another group).
const EDITABLE_SAVING_FIELDS = ['amount', 'month', 'date', 'receivedAt', 'username', 'notes'];

// Update savings entry (admin, loan_officer, treasurer only)
exports.updateSaving = async (req, res) => {
  const { savingId } = req.params;
  const updates = req.body || {};
  const allowedRoles = ['admin', 'loan_officer', 'treasurer'];

  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  const unknown = Object.keys(updates).filter((k) => !EDITABLE_SAVING_FIELDS.includes(k));
  if (unknown.length) {
    return res.status(400).json({ error: `These fields cannot be edited: ${unknown.join(', ')}` });
  }
  if (!mongoose.isValidObjectId(savingId)) {
    return res.status(404).json({ error: 'Savings entry not found' });
  }

  const session = await mongoose.startSession();
  try {
    // receivedAt: Africa/Lusaka, no future, null/'' clears, absent leaves it (throws 400).
    const receivedAtSent = Object.prototype.hasOwnProperty.call(updates, 'receivedAt');
    const receivedAtValue = receivedAtSent ? parseReceivedAt(updates.receivedAt) : undefined;

    let result;
    await session.withTransaction(async () => {
      const saving = await Saving.findOne({ _id: savingId, ...req.groupScope }).session(session);
      if (!saving) throw Object.assign(new Error('Savings entry not found'), { status: 404 });
      if (saving.cancelled) throw Object.assign(new Error('Cannot edit a reversed savings entry'), { status: 400 });
      if (saving.archived) throw Object.assign(new Error('Cannot edit a savings entry from a closed cycle'), { status: 400 });

      // The member cannot change: the original Transaction stays with them, so moving
      // only the saving would break the records.
      if (updates.username !== undefined) {
        const member = await GroupMember.findOne({ _id: saving.userId, ...req.groupScope }).session(session);
        if (!member || member.name !== updates.username) {
          throw Object.assign(new Error('Reverse this entry and record it for the right member.'), { status: 400 });
        }
      }

      const originalAmount = saving.amount;
      let newAmount = originalAmount;
      if (updates.amount !== undefined) {
        newAmount = Number(updates.amount);
        if (updates.amount === '' || !Number.isFinite(newAmount) || newAmount <= 0) {
          throw Object.assign(new Error('Amount must be a number above 0'), { status: 400 });
        }
      }
      let newMonth = saving.month;
      if (updates.month !== undefined) {
        newMonth = Number(updates.month);
        if (updates.month === '' || !Number.isInteger(newMonth) || newMonth < 1) {
          throw Object.assign(new Error('Month must be a whole number, 1 or more'), { status: 400 });
        }
      }

      // Date: only a changed day is validated (same role rule and cycle window as
      // createSaving); an unchanged day keeps the stored date.
      if (updates.date) {
        const requested = new Date(updates.date);
        if (Number.isNaN(requested.getTime())) throw Object.assign(new Error('Invalid date'), { status: 400 });
        const dayOf = (d) => d.toISOString().split('T')[0];
        if (!saving.date || dayOf(requested) !== dayOf(saving.date)) {
          if (!['admin', 'treasurer'].includes(req.user.role)) {
            throw Object.assign(new Error('Only admin or treasurer may backdate a savings entry'), { status: 403 });
          }
          saving.date = await resolveEntryDate(req.groupId, updates.date, session);
        }
      }

      const amountChanged = newAmount !== originalAmount;
      if (amountChanged && (await findUnreversedApplied(req.groupScope, { sourceType: 'saving', sourceId: saving._id }, session)).length) {
        throw Object.assign(new Error('This saving was paid partly from credit. Reverse it and record it again.'), { status: 400 });
      }
      const monthChanged = newMonth !== saving.month;
      if (amountChanged || monthChanged) {
        const settings = await getSettings(req.groupId);
        // Formula unchanged. The month is read as sent (a form sends text), so the
        // first-month minimum still does not apply from an edit, exactly as before
        // (docs/plan_payment_write_safety.md section 6).
        const month = updates.month !== undefined ? updates.month : saving.month;
        let fine = 0;
        if (month === 1 && newAmount < settings.minimumSavingsMonth1) fine = settings.savingsShortfallFine;
        else if (month > 1 && newAmount < settings.minimumSavingsMonthly) fine = settings.savingsShortfallFine;
        else if (month <= 3 && newAmount > settings.maximumSavingsFirst3Months) {
          throw Object.assign(new Error(`Cannot save more than K${settings.maximumSavingsFirst3Months.toLocaleString()} in the first 3 months`), { status: 400 });
        }
        saving.fine = fine;
        saving.interestEarned = +(newAmount * (settings.savingsInterestRate / 100)).toFixed(2);
        saving.amount = newAmount;
        saving.month = newMonth;
      }

      // Absent leaves the notes alone; blank clears them.
      if (updates.notes !== undefined) saving.set('notes', parseNotes(updates.notes) || undefined);

      if (receivedAtSent) {
        if (receivedAtValue) saving.receivedAt = receivedAtValue;
        else saving.set('receivedAt', undefined);
        // Keep the original deposit's Transaction in step: the first transaction logged
        // against this saving (ObjectIds are time-ordered). Adjustment rows are left alone.
        const original = await Transaction.findOne({ referenceId: saving._id, type: 'saving', ...req.groupScope }).sort({ _id: 1 }).session(session);
        if (original) {
          if (receivedAtValue) original.receivedAt = receivedAtValue;
          else original.set('receivedAt', undefined);
          await original.save({ session });
        }
      }

      await saving.save({ session });

      const amountDifference = newAmount - originalAmount;
      if (amountDifference !== 0) {
        await updateBankBalance(amountDifference, req.groupId, session);
        await logTransaction({
          userId: saving.userId,
          type: 'saving',
          amount: amountDifference,
          referenceId: saving._id,
          note: `Savings adjustment: ${amountDifference > 0 ? '+' : ''}K${Math.abs(amountDifference)} for month ${saving.month}.`,
          groupId: req.groupId
        }, session);
      }
      result = saving._id;
    });

    // Respond only after the commit has landed.
    const populatedSaving = await Saving.findById(result).populate('userId', 'name email');
    res.json({ message: 'Savings updated successfully', saving: populatedSaving });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update savings', details: err.message });
  } finally {
    await session.endSession();
  }
};

// Reverse a wrong savings entry — keeps audit trail; reverses bank balance and
// logs an offsetting Transaction. Mirrors paymentController.voidFine.
exports.reverseSaving = async (req, res) => {
  const { savingId } = req.params;
  const { cancelReason } = req.body;
  if (!cancelReason || !cancelReason.trim()) {
    return res.status(400).json({ error: 'A cancel reason is required to reverse a savings entry' });
  }

  const session = await mongoose.startSession();
  try {
    let saving;
    await session.withTransaction(async () => {
      saving = await Saving.findOne({ _id: savingId, ...req.groupScope }).session(session);
      if (!saving) throw Object.assign(new Error('Savings entry not found'), { status: 404 });
      if (saving.cancelled) throw Object.assign(new Error('Savings entry is already reversed'), { status: 400 });
      if (saving.archived) throw Object.assign(new Error('Cannot reverse a savings entry from a closed cycle'), { status: 400 });

      // Only `amount` was ever added to the bank balance at creation/update time
      // (see createSaving/updateSaving) — `fine` is descriptive-only on this record
      // and must not be included in the reversal.
      // Any credit that paid for part of this saving goes back to the member; the bank
      // only gives back the cash part.
      const restored = await restoreApplied({
        groupScope: req.groupScope, groupId: req.groupId, match: { sourceType: 'saving', sourceId: saving._id },
        recordedBy: req.memberId, note: `Savings entry reversed: ${cancelReason}`, session,
      });
      await updateBankBalance(restored ? -round2(saving.amount - restored) : -saving.amount, req.groupId, session);
      await logTransaction({
        userId: saving.userId,
        type: 'saving',
        amount: -saving.amount,
        referenceId: saving._id,
        note: `Savings entry reversed: ${cancelReason}. Original amount K${saving.amount} reversed.`,
        groupId: req.groupId
      }, session);
      if (restored) {
        await logTransaction({
          userId: saving.userId, type: 'credit_applied', amount: restored, referenceId: saving._id,
          note: `K${restored} of credit returned: savings entry reversed.`, groupId: req.groupId,
        }, session);
      }

      saving.cancelled = true;
      saving.cancelledAt = new Date();
      saving.cancelledBy = req.memberId;
      saving.cancelReason = cancelReason.trim();
      await saving.save({ session });
    });
    // Responding only after withTransaction resolves guarantees the commit has
    // actually landed — res.json() called from inside the callback can reach the
    // client before commitTransaction() finishes, letting an immediate re-fetch
    // race the write and see stale (pre-reversal) balances.
    res.json({ message: 'Savings entry reversed successfully', saving });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Failed to reverse savings entry', details: err.message });
  } finally {
    await session.endSession();
  }
};

exports.getDashboardStats = async (req, res) => {
  try {
    const savingsAgg = await Saving.aggregate([
      { $match: { groupId: req.groupId, archived: { $ne: true }, cancelled: { $ne: true } } },
      {
        $group: {
          _id: null,
          totalSaved: { $sum: '$amount' },
          totalInterestSavings: { $sum: '$interestEarned' }
        }
      }
    ]);
    const totalSaved = savingsAgg[0]?.totalSaved || 0;
    const totalInterestSavings = savingsAgg[0]?.totalInterestSavings || 0;

    const loans = await Loan.find({ groupId: req.groupId, archived: { $ne: true } });
    let totalLoaned = 0;
    let totalInterestLoans = 0;
    loans.forEach(loan => {
      // Revolving loans are topped up on their single Loan document rather than
      // getting a new one each time (loanController.createLoan) — loan.amount is
      // only ever the member's first disbursement and never reflects later top-ups.
      // principalBalance + interestOutstanding is the loan's real current total.
      totalLoaned += loan.accrualMode === 'revolving'
        ? (loan.principalBalance || 0) + (loan.interestOutstanding || 0)
        : loan.amount;
      // installments[].interest is charged across the whole schedule regardless of
      // paid status, so this is total interest charged, not total interest collected.
      // Revolving loans have no installments — the equivalent is each period's
      // 'accrual' entry (utils/strategies/loanAccrual/revolvingMonthly.js), which is
      // likewise charged whether or not it's later paid. In-month interest charges
      // (recorded at payment time, before Month-End runs) are also included; their
      // negated reversal entries net out automatically.
      if (loan.accrualMode === 'revolving') {
        if (Array.isArray(loan.entries)) {
          totalInterestLoans += loan.entries
            .filter(e => e.type === 'accrual' || e.type === 'interest_charge')
            .reduce((sum, e) => sum + (e.amount || 0), 0);
        }
      } else if (Array.isArray(loan.installments)) {
        totalInterestLoans += loan.installments.reduce((sum, inst) => sum + (inst.interest || 0), 0);
      }
    });

    res.json({
      totalSaved,
      totalLoaned,
      totalInterestSavings,
      totalInterestLoans
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch dashboard stats', details: err.message });
  }
};

exports.exportSavingsReport = async (req, res) => {
  try {
    const savings = await Saving.find({ ...req.groupScope, archived: { $ne: true } })
      .populate('userId', 'name email');
    const data = savings.map(s => ({
      Name: s.userId.name,
      Email: s.userId.email,
      Amount: s.amount,
      Month: s.month,
      Date: s.date,
      Fine: s.fine,
      InterestEarned: s.interestEarned
    }));

    const parser = new Parser();
    const csv = parser.parse(data);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    res.header('Content-Type', 'text/csv');
    res.attachment('savings_report.csv');
    return res.send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Failed to export savings report', details: err.message });
  }
};
