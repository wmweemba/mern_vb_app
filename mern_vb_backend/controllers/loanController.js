// Reverse a paid installment (admin, loan_officer, treasurer only)
const mongoose = require('mongoose');

exports.reverseInstallmentPayment = async (req, res) => {
  const { loanId, month } = req.params;
  const allowedRoles = ['admin', 'loan_officer', 'treasurer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }
  if (!mongoose.isValidObjectId(loanId)) {
    return res.status(404).json({ error: 'Loan not found' });
  }

  const session = await mongoose.startSession();

  try {
    let result;
    await session.withTransaction(async () => {
      const loan = await Loan.findOne({ _id: loanId, ...req.groupScope }).session(session);
      if (!loan) {
        throw Object.assign(new Error('Loan not found'), { status: 404 });
      }
      if (loan.archived) {
        throw Object.assign(new Error('Cannot reverse a payment on an archived loan'), { status: 400 });
      }
      // Revolving loans have their own reversal route (entries/:entryId/reverse).
      if (loan.accrualMode === 'revolving') {
        throw Object.assign(new Error('Revolving loans are reversed from the payment history, not by instalment'), { status: 400 });
      }

      const installment = loan.installments.find(inst => inst.month === Number(month));
      if (!installment) {
        throw Object.assign(new Error('Installment not found'), { status: 404 });
      }
      // A fully paid instalment, or a part-paid one (paidAmount > 0), can be reversed.
      if (!installment.paid && !(installment.paidAmount > 0)) {
        throw Object.assign(new Error('Installment has no payment to reverse'), { status: 400 });
      }

      // Take back exactly what was paid. The `|| total` fallback is only for paid rows
      // recorded before paidAmount existed.
      const paidAmount = installment.paid ? (installment.paidAmount || installment.total) : installment.paidAmount;

      // Validate that paidAmount is reasonable (not corrupted data)
      if (paidAmount > installment.total * 2) {
        throw Object.assign(new Error(`Cannot reverse: paidAmount (${paidAmount}) appears corrupted for installment total (${installment.total})`), { status: 400 });
      }

      // Reverse the payment
      installment.paid = false;
      installment.paymentDate = undefined;
      installment.paidAmount = 0;
      // paidAmount is zeroed in full, so every recorded payment (and its arrival
      // time) goes with it; the installment can then be paid afresh.
      installment.payments = [];
      installment.penalties = { lateInterest: 0, overdueFine: 0, earlyPaymentCharge: 0 };

      // Credit that paid for part of this instalment goes back to the member; the bank
      // only gives back the cash part.
      const match = { sourceType: 'loan', sourceId: loan._id, installmentMonth: installment.month };
      const retainedRestored = roundMoney((await findUnreversedApplied(req.groupScope, match, session))
        .filter(r => r.purpose === RETAINED).reduce((s, r) => s - r.amount, 0));
      const creditRestored = await restoreApplied({
        groupScope: req.groupScope, groupId: req.groupId, match,
        recordedBy: req.memberId, note: `Instalment reversed: Month ${month}`, session,
      });
      await updateBankBalance(creditRestored ? -+(paidAmount - creditRestored).toFixed(2) : -paidAmount, req.groupId, session);

      await logTransaction({
        userId: loan.userId,
        type: 'loan_payment',
        amount: -paidAmount,
        note: `Reversed payment for Month ${month} - Amount: K${paidAmount}`,
        referenceId: loanId,
        groupId: req.groupId
      }, session);
      if (creditRestored) {
        await logTransaction({
          userId: loan.userId, type: 'credit_applied', amount: creditRestored, referenceId: loan._id,
          note: retainedRestored
            ? `K${creditRestored} returned (K${retainedRestored} to money kept in the bank): instalment reversed.`
            : `K${creditRestored} of credit returned: instalment reversed.`,
          groupId: req.groupId,
        }, session);
      }

      loan.fullyPaid = false;

      await loan.save({ session });

      // An automatic partial-payment fine on this instalment is not voided here; the
      // caller is told so it can be voided separately if needed.
      const linkedFines = await Fine.countDocuments({
        ...req.groupScope, loanId: loan._id, installmentMonth: installment.month, cancelled: { $ne: true },
      }).session(session);

      // An overpayment kept as credit is not undone by reversing an instalment.
      const overpaymentKept = await standingOverpayment(req.groupScope, loan._id, session);

      result = {
        loan, reversedAmount: paidAmount, linkedFines, overpaymentKept, retainedRestored,
        creditRestored: roundMoney(creditRestored - retainedRestored),
      };
    });
    // Respond only after the commit has landed.
    res.json({
      message: `Installment payment reversed successfully - K${result.reversedAmount} refunded`,
      loan: result.loan,
      reversedAmount: result.reversedAmount,
      linkedFines: result.linkedFines,
      ...(result.creditRestored ? { creditRestored: result.creditRestored } : {}),
      ...(result.retainedRestored ? { retainedRestored: result.retainedRestored } : {}),
      ...(result.overpaymentKept ? { overpaymentKept: result.overpaymentKept } : {}),
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to reverse payment', details: err.message });
  } finally {
    await session.endSession();
  }
};

// Reverse a wrongly recorded payment on a revolving loan (docs/build/revolving-payment-corrections).
// Appends negated ledger entries (via strategy.reversePayment), reverses the bank balance,
// and logs an offsetting Transaction. Never touches the scheduled-loan reverse path above.
exports.reverseRevolvingPayment = async (req, res) => {
  const { loanId, entryId } = req.params;
  const { cancelReason } = req.body;
  const allowedRoles = ['admin', 'loan_officer', 'treasurer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }
  if (typeof cancelReason !== 'string' || !cancelReason.trim()) {
    return res.status(400).json({ error: 'A cancel reason is required to reverse a payment' });
  }
  const reason = cancelReason.trim();
  if (!mongoose.isValidObjectId(loanId)) {
    return res.status(404).json({ error: 'Loan not found' });
  }

  const session = await mongoose.startSession();

  try {
    let result;
    await session.withTransaction(async () => {
      const loan = await Loan.findOne({ _id: loanId, ...req.groupScope }).session(session);
      if (!loan) {
        throw Object.assign(new Error('Loan not found'), { status: 404 });
      }
      if (loan.accrualMode !== 'revolving') {
        throw Object.assign(new Error('This endpoint only reverses revolving-loan payments'), { status: 400 });
      }
      if (loan.archived) {
        throw Object.assign(new Error('Cannot reverse a payment on an archived loan'), { status: 400 });
      }
      // Reversing reopens a paid-off loan. If the member has since been given a newer
      // open revolving loan, that would leave them with two — and top-ups/repayments
      // would no longer know which one to post to.
      if (loan.fullyPaid) {
        const otherOpenLoan = await Loan.exists({
          ...req.groupScope,
          userId: loan.userId,
          accrualMode: 'revolving',
          fullyPaid: false,
          archived: { $ne: true },
          _id: { $ne: loan._id },
        }).session(session);
        if (otherOpenLoan) {
          throw Object.assign(
            new Error('This member has a newer open loan. Reversing this payment would reopen the paid-off loan alongside it, so it cannot be reversed here.'),
            { status: 409 }
          );
        }
      }

      const strategy = resolveLoanAccrualStrategyForLoan(loan);
      const r = strategy.reversePayment(loan, entryId, { reason, reversedBy: req.memberId });

      // Resolve the original Transaction: by r.transactionId if the entries carry one,
      // else a ±10s match on referenceId/type/amount (legacy, unlinked entries).
      let originalTx;
      if (r.transactionId) {
        originalTx = await Transaction.findOne({ _id: r.transactionId, ...req.groupScope }).session(session);
        if (!originalTx) {
          throw Object.assign(new Error('Original transaction for this payment could not be found'), { status: 409 });
        }
      } else {
        const windowStart = new Date(r.setDate.getTime() - 10000);
        const windowEnd = new Date(r.setDate.getTime() + 10000);
        const candidates = await Transaction.find({
          ...req.groupScope,
          referenceId: loan._id,
          type: 'loan_payment',
          amount: r.totalPaid,
          createdAt: { $gte: windowStart, $lte: windowEnd },
        }).session(session);
        if (candidates.length !== 1) {
          throw Object.assign(
            new Error(`Could not uniquely identify the original transaction for this payment (found ${candidates.length})`),
            { status: 409 }
          );
        }
        originalTx = candidates[0];
      }

      const creditRestored = await restoreApplied({
        groupScope: req.groupScope, groupId: req.groupId,
        match: { sourceType: 'loan', sourceId: loan._id, transactionId: originalTx._id },
        recordedBy: req.memberId, note: `Payment reversed: ${reason}`, session,
      });
      await updateBankBalance(creditRestored ? -+(r.totalPaid - creditRestored).toFixed(2) : -r.totalPaid, req.groupId, session);
      if (creditRestored) {
        await logTransaction({
          userId: loan.userId, type: 'credit_applied', amount: creditRestored, referenceId: loan._id,
          note: `K${creditRestored} of credit returned: loan payment reversed.`, groupId: req.groupId,
        }, session);
      }

      const offsettingTx = await logTransaction({
        userId: loan.userId,
        type: 'loan_payment',
        amount: -r.totalPaid,
        referenceId: loan._id,
        groupId: req.groupId,
        note: `Payment reversed: ${reason}. Original K${r.totalPaid} (interest K${r.toInterest}, principal K${r.toPrincipal}) of ${originalTx.createdAt.toISOString().slice(0, 10)} reversed.`,
      }, session);

      // Link this call's freshly appended reversal entries to the offsetting Transaction.
      // reversePayment() doesn't set transactionId on the entries it pushes, and this is
      // the only write to the loan in this request, so every reversalOf entry still
      // missing a transactionId was just created by the strategy.reversePayment() call above.
      loan.entries.forEach((entry) => {
        if (entry.reversalOf && !entry.transactionId) {
          entry.transactionId = offsettingTx._id;
        }
      });

      if (loan.fullyPaid) {
        loan.fullyPaid = false;
      }

      await loan.save({ session });

      const overpaymentKept = await standingOverpayment(req.groupScope, loan._id, session);

      result = {
        message: 'Payment reversed successfully', loan, reversed: r,
        ...(creditRestored ? { creditRestored } : {}),
        ...(overpaymentKept ? { overpaymentKept } : {}),
      };
    });

    res.json(result);
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Failed to reverse payment', details: err.message });
  } finally {
    await session.endSession();
  }
};

const Loan = require('../models/Loans');
const GroupMember = require('../models/GroupMember');
const Savings = require('../models/Savings');
const Fine = require('../models/Fine');
const { lockMember } = require('../utils/memberGuard');
const {
  EPS, RETAINED, round2: roundMoney, restoreApplied, findUnreversedApplied, standingOverpayment,
  parseRetainedAmount, getRetainedBalance, listRetained, addCreditRow,
} = require('../utils/memberCredit');
const MemberCredit = require('../models/MemberCredit');
const Threshold = require('../models/Threshold');
const { disburseScheduledLoan } = require('../utils/scheduledLoan');
const Transaction = require('../models/Transaction');
const { resolveLoanAccrualStrategy, resolveLoanAccrualKey, resolveLoanAccrualStrategyForLoan } = require('../utils/strategies/loanAccrual');
const { logTransaction } = require('./transactionController');
const { updateBankBalance } = require('./bankBalanceController');
const { getSettings } = require('./groupSettingsController');
const { resolveEntryDate } = require('../utils/cycleHelpers');
const { Parser } = require('json2csv');
const PdfPrinter = require('pdfmake');
const fonts = {
  Roboto: {
    normal: 'node_modules/pdfmake/build/vfs_fonts.js',
    bold: 'node_modules/pdfmake/build/vfs_fonts.js',
    italics: 'node_modules/pdfmake/build/vfs_fonts.js',
    bolditalics: 'node_modules/pdfmake/build/vfs_fonts.js',
  },
};

// Update loan details (admin, loan_officer, treasurer only)
exports.updateLoan = async (req, res) => {
  const { loanId } = req.params;
  const updates = { ...(req.body || {}) };
  const allowedRoles = ['admin', 'loan_officer', 'treasurer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }
  if (!mongoose.isValidObjectId(loanId)) {
    return res.status(404).json({ error: 'Loan not found' });
  }

  // Numeric fields are compared as numbers, so "1000" sent for a loan of 1000 is not a
  // change. When sent they must be valid: above 0, except interestRate which may be 0.
  for (const key of ['amount', 'durationMonths', 'interestRate']) {
    if (updates[key] === undefined) continue;
    const n = Number(updates[key]);
    const tooLow = key === 'interestRate' ? n < 0 : n <= 0;
    if (updates[key] === null || updates[key] === '' || !Number.isFinite(n) || tooLow) {
      return res.status(400).json({ error: `${key} must be a number ${key === 'interestRate' ? '0 or more' : 'above 0'}` });
    }
    updates[key] = n;
  }

  const fail = (status, message) => Object.assign(new Error(message), { status });
  const session = await mongoose.startSession();
  try {
    let result;
    // Bank balance, adjustment Transaction and loan commit together or not at all.
    await session.withTransaction(async () => {
      const loan = await Loan.findOne({ _id: loanId, ...req.groupScope }).session(session);
      if (!loan) throw fail(404, 'Loan not found');
      if (loan.archived) throw fail(400, 'Cannot edit a loan from a closed cycle');

      // Revolving loans have no installment schedule to restate — amount/duration edits
      // are meaningless here; a member's balance changes only via a top-up disbursement
      // (createLoan) or a payment. Only notes are editable.
      if (loan.accrualMode === 'revolving') {
        if (updates.notes !== undefined) loan.notes = updates.notes;
        await loan.save({ session });
        result = loan;
        return;
      }

      // A part-paid instalment counts: rebuilding the schedule would drop that payment
      // while the bank balance keeps the money.
      const hasPartPayment = loan.installments.some(inst => !inst.paid && inst.paidAmount > 0);
      const repaymentsStarted = hasPartPayment || loan.installments.some(inst => inst.paid);
      const restrictedFields = ['amount', 'interestRate'];

      if (hasPartPayment && updates.durationMonths !== undefined && Number(updates.durationMonths) !== loan.durationMonths) {
        throw fail(400, 'Cannot edit durationMonths while an instalment is part paid. Reverse the part payment first.');
      }

      if (repaymentsStarted) {
        for (const field of restrictedFields) {
          if (updates[field] !== undefined && updates[field] !== loan[field]) {
            throw fail(400, `Cannot edit ${field} after repayments have started.`);
          }
        }
      }

      if (updates.amount !== undefined && updates.amount !== loan.amount
        && await getRetainedBalance(req.groupScope, loan._id, session) > EPS) {
        throw fail(400, 'Cannot edit the amount while money from this loan is kept in the bank. Pay out the kept money, or delete the loan.');
      }

      const originalAmount = loan.amount;
      const originalDuration = loan.durationMonths;
      let amountChanged = false;
      let durationChanged = false;

      const allowedFields = ['amount', 'interestRate', 'durationMonths', 'notes'];

      for (const key in updates) {
        if (allowedFields.includes(key) && updates[key] !== undefined) {
          if (repaymentsStarted && restrictedFields.includes(key)) {
            continue;
          }
          if (key === 'amount' && updates[key] !== loan[key]) {
            amountChanged = true;
          }
          if (key === 'durationMonths' && updates[key] !== loan[key]) {
            durationChanged = true;
          }
          loan[key] = updates[key];
        }
      }

      if (amountChanged || durationChanged) {
        const finalAmount = loan.amount;
        const finalDuration = loan.durationMonths;

        if (repaymentsStarted && durationChanged) {
          const paidInstallments = loan.installments.filter(inst => inst.paid);
          const totalPaidPrincipal = paidInstallments.reduce((sum, inst) => sum + inst.principal, 0);
          const remainingPrincipal = finalAmount - totalPaidPrincipal;
          const remainingDuration = finalDuration - paidInstallments.length;

          if (remainingDuration > 0 && remainingPrincipal > 0) {
            const unpaidInstallments = loan.installments.filter(inst => !inst.paid);
            const newInstallmentPrincipal = +(remainingPrincipal / remainingDuration).toFixed(2);

            let principalBalance = remainingPrincipal;
            unpaidInstallments.forEach((inst, index) => {
              const currentPrincipal = index === unpaidInstallments.length - 1 ?
                principalBalance : newInstallmentPrincipal;
              const interest = +(principalBalance * (loan.interestRate / 100)).toFixed(2);

              inst.principal = currentPrincipal;
              inst.interest = interest;
              inst.total = +(currentPrincipal + interest).toFixed(2);
              principalBalance -= currentPrincipal;
            });

            const currentInstallmentCount = loan.installments.length;
            if (finalDuration > currentInstallmentCount) {
              for (let month = currentInstallmentCount + 1; month <= finalDuration; month++) {
                loan.installments.push({
                  month,
                  principal: 0,
                  interest: 0,
                  total: 0,
                  paid: false,
                  penalties: {
                    lateInterest: 0,
                    overdueFine: 0,
                    earlyPaymentCharge: 0
                  }
                });
              }
            } else if (finalDuration < currentInstallmentCount) {
              loan.installments = loan.installments.slice(0, finalDuration);
            }
          }
        } else if (!repaymentsStarted) {
          const strategy = resolveLoanAccrualStrategy({ interestMethod: loan.interestMethod || 'reducing' });
          const { schedule } = strategy.onDisburse(finalAmount, finalDuration, loan.interestRate);
          loan.installments = schedule;
        }
      }

      if (amountChanged && !repaymentsStarted) {
        const amountDifference = +(loan.amount - originalAmount).toFixed(2);
        await updateBankBalance(-amountDifference, req.groupId, session);
        await logTransaction({
          userId: loan.userId,
          type: 'loan',
          amount: amountDifference,
          referenceId: loan._id,
          note: `Loan amount adjusted from K${originalAmount} to K${loan.amount} (difference: K${amountDifference})`,
          groupId: req.groupId
        }, session);
      }

      await loan.save({ session });
      result = loan;
    });
    res.json({ message: 'Loan updated successfully', loan: result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update loan', details: err.message });
  } finally {
    await session.endSession();
  }
};

exports.createLoan = async (req, res) => {
  const { username, amount, duration: customDuration, interestRate: customRate, createdAt } = req.body;
  if (!username || !amount) return res.status(400).json({ error: 'Missing fields' });

  // Backdating (a caller-supplied `createdAt`) is restricted to admin/treasurer
  // and must fall within the currently open cycle — see
  // docs/plan_configurable_group_rules.md Phase 5.
  if (createdAt && !['admin', 'treasurer'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Only admin or treasurer may backdate a loan' });
  }

  try {
    // The part of the loan the member leaves in the bank (plan 2.7). Absent means none.
    const retainedAmount = parseRetainedAmount(req.body.retainedAmount);
    if (retainedAmount > 0 && !(retainedAmount <= Number(amount) + EPS)) {
      return res.status(400).json({ error: 'The kept amount cannot be more than the loan' });
    }

    // Look up member by name within the group
    const member = await GroupMember.findOne({ name: username, ...req.groupScope, active: true, deletedAt: null });
    if (!member) return res.status(400).json({ error: 'Member not found' });
    const userId = member._id;

    const loanCreatedAt = await resolveEntryDate(req.groupId, createdAt);
    const settings = await getSettings(req.groupId);

    const duration = customDuration ? Number(customDuration) : settings.defaultLoanDuration;
    const appliedInterestRate = customRate !== undefined ? Number(customRate) : settings.interestRate;

    const accrualKey = resolveLoanAccrualKey(settings);
    if (retainedAmount > 0 && accrualKey === 'revolving_monthly') {
      return res.status(400).json({ error: 'Only a scheduled loan can be kept in the bank' });
    }
    const session = await mongoose.startSession();
    let loan;
    try {
      // Loan, disbursement Transaction and bank balance commit together or not at all.
      // Everything is (re)built inside the callback so a retry starts clean.
      await session.withTransaction(async () => {
        // First, so two simultaneous loans for one member conflict: otherwise both could
        // see "no open revolving loan" and open two.
        await lockMember(userId, session);

        // Enforce loan limit: amount cannot exceed savings × multiplier. Not every policy
        // uses this rule — grocery_chilimba's loanLimit is 'none' in Phase 2 (the
        // projected_cycle_contribution cap is a separate, later strategy — see
        // docs/plan_configurable_group_rules.md §2.6).
        if (settings.policies?.loanLimit !== 'none') {
          const totalSavings = await Savings.aggregate([
            { $match: { userId, groupId: req.groupId, archived: { $ne: true } } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ]).session(session);
          const memberSavings = totalSavings[0]?.total || 0;
          const maxLoan = memberSavings * settings.loanLimitMultiplier;
          if (amount > maxLoan) {
            throw Object.assign(
              new Error(`Loan amount K${amount} exceeds limit of K${maxLoan} (${settings.loanLimitMultiplier}× savings of K${memberSavings})`),
              { status: 400 }
            );
          }
        }

        if (accrualKey !== 'revolving_monthly') {
          loan = await disburseScheduledLoan({
            groupScope: req.groupScope, groupId: req.groupId, userId, amount, durationMonths: duration,
            interestRate: appliedInterestRate, settings, createdAt: loanCreatedAt, retainedAmount,
            recordedBy: req.memberId, session,
          });
          return;
        }
        const strategy = resolveLoanAccrualStrategy(settings);

        // Top up an existing open revolving loan rather than opening a second one for
        // the same member — mirrors the workbook's "New Loan total" column.
        loan = await Loan.findOne({
          userId, ...req.groupScope, accrualMode: 'revolving', fullyPaid: false, archived: { $ne: true }
        }).sort({ createdAt: -1 }).session(session);
        const isTopUp = !!loan;

        if (isTopUp) {
          strategy.onDisburse(loan, amount, { recordedBy: req.memberId, date: loanCreatedAt });
          loan.interestRate = appliedInterestRate; // rate can move cycle to cycle; the loan tracks the current one
        } else {
          const fields = strategy.onDisburse(null, amount, { recordedBy: req.memberId, date: loanCreatedAt });
          loan = new Loan({
            ...req.groupScope,
            userId,
            amount,
            durationMonths: duration,
            interestRate: appliedInterestRate,
            interestMethod: settings.interestMethod,
            installments: [],
            createdAt: loanCreatedAt,
            ...fields,
          });
        }
        const note = isTopUp
          ? `Loan top-up of K${amount} — new balance K${strategy.outstanding(loan)}.`
          : `Revolving loan of K${amount} disbursed.`;

        const tx = await logTransaction({
          userId,
          type: 'loan',
          amount,
          referenceId: loan._id,
          note,
          groupId: req.groupId,
          createdAt: loanCreatedAt,
        }, session);
        // Link the disbursement entry to its Transaction (payments-corrections.md note 8).
        loan.entries[loan.entries.length - 1].transactionId = tx._id;
        await loan.save({ session });
        await updateBankBalance(-amount, req.groupId, session);
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json(loan);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create loan', details: err.message });
  }
};

exports.deleteLoan = async (req, res) => {
  const { loanId } = req.params;
  const session = await mongoose.startSession();

  try {
    let restored;
    await session.withTransaction(async () => {
      const loan = await Loan.findOne({ _id: loanId, ...req.groupScope }).session(session);
      if (!loan) {
        throw Object.assign(new Error('Loan not found'), { status: 404 });
      }
      // A closed cycle's records are frozen, and its bank balance was reset: restoring
      // the disbursement would add money to the current cycle.
      if (loan.archived) {
        throw Object.assign(new Error('Cannot delete a loan from a closed cycle'), { status: 400 });
      }

      // Revolving loans have no installments[] to check — a top-up, payment, accrual
      // or capitalisation all show up as entries beyond the single opening
      // disbursement. Deleting is only safe for a loan that's still exactly as
      // disbursed, same rule as the scheduled path.
      const hasPayments = loan.accrualMode === 'revolving'
        ? loan.entries.some(e => e.type !== 'disbursement') || loan.entries.filter(e => e.type === 'disbursement').length > 1
        : loan.installments.some(inst => inst.paid || (inst.paidAmount && inst.paidAmount > 0));
      if (hasPayments || loan.fullyPaid) {
        throw Object.assign(
          new Error('Cannot delete a loan that has existing payments. Please reverse all payments first.'),
          { status: 400 }
        );
      }

      // For a still-untouched revolving loan principalBalance equals the original
      // disbursement, but restoring from principalBalance (rather than loan.amount)
      // keeps this correct if that assumption is ever loosened.
      const restoreAmount = loan.accrualMode === 'revolving' ? loan.principalBalance : loan.amount;

      // Money kept in the bank never left, so only the cash part comes back. Once any of
      // it has been paid out (or used), the loan can no longer be deleted.
      const keptDeposits = await MemberCredit.find({
        ...req.groupScope, purpose: RETAINED, sourceId: loan._id, kind: 'deposit', archived: { $ne: true },
      }).session(session);
      const kept = roundMoney(keptDeposits.reduce((s, r) => s + r.amount, 0));
      if (kept > 0) {
        await lockMember(loan.userId, session);
        if (await getRetainedBalance(req.groupScope, loan._id, session) < kept - EPS) {
          throw Object.assign(
            new Error('Cannot delete this loan: some of the money kept in the bank has already been used or paid out'),
            { status: 409 }
          );
        }
        for (const row of keptDeposits) {
          const keptTx = await logTransaction({
            userId: loan.userId, type: 'member_credit', amount: -row.amount, referenceId: loan._id,
            note: `Loan deleted: K${row.amount} kept in the bank reversed.`, groupId: req.groupId,
          }, session);
          await addCreditRow({
            groupId: req.groupId, userId: loan.userId, amount: -row.amount, kind: 'reversal', purpose: RETAINED,
            sourceType: 'loan', sourceId: loan._id, transactionId: keptTx._id, reversalOf: row._id,
            recordedBy: req.memberId, note: 'Loan deleted',
          }, session);
        }
      }
      const cashRestored = kept > 0 ? roundMoney(restoreAmount - kept) : restoreAmount;

      await updateBankBalance(cashRestored, req.groupId, session);

      // A deleted forced loan is unlinked from its threshold; the threshold stays issued.
      if (loan.thresholdId) {
        await Threshold.updateOne(
          { ...req.groupScope, _id: loan.thresholdId },
          { $set: { 'members.$[m].loanId': null, updatedAt: new Date() } },
          { arrayFilters: [{ 'm.loanId': loan._id }], session }
        );
      }

      await logTransaction({
        userId: loan.userId,
        type: 'loan',
        amount: -restoreAmount,
        referenceId: loan._id,
        note: `Loan of K${restoreAmount} deleted - disbursement reversed.`,
        groupId: req.groupId
      }, session);

      await Loan.findByIdAndDelete(loanId).session(session);

      restored = cashRestored;
    });
    // Respond only after the commit has landed.
    res.json({ message: `Loan deleted successfully. K${restored} restored to bank balance.` });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Failed to delete loan', details: err.message });
  } finally {
    await session.endSession();
  }
};

// Each loan with what is still kept in the bank for it.
async function withRetainedBalance(groupScope, loans) {
  const kept = new Map((await listRetained(groupScope)).map(e => [e.loanId, e.balance]));
  return loans.map(l => ({ ...l.toJSON(), retainedBalance: kept.get(String(l._id)) || 0 }));
}

exports.getLoansByUser = async (req, res) => {
  try {
    let userId = req.params.id;
    if (req.query.username) {
      const member = await GroupMember.findOne({ name: req.query.username, ...req.groupScope, active: true, deletedAt: null });
      if (!member) return res.status(404).json({ error: 'Member not found' });
      userId = member._id;
    }
    const loans = await Loan.find({ userId, ...req.groupScope, archived: { $ne: true } });
    res.json(await withRetainedBalance(req.groupScope, loans));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch loans' });
  }
};

exports.exportLoansReport = async (req, res) => {
  try {
    const loans = await Loan.find({ ...req.groupScope, archived: { $ne: true } })
      .populate('userId', 'name email');
    const flatData = [];

    loans.forEach(loan => {
      loan.installments.forEach(installment => {
        flatData.push({
          Name: loan.userId.name,
          Email: loan.userId.email,
          LoanAmount: loan.amount,
          DurationMonths: loan.durationMonths,
          Month: installment.month,
          Principal: installment.principal,
          Interest: installment.interest,
          TotalDue: installment.total,
          Paid: installment.paid,
          PaymentDate: installment.paymentDate || '',
          LateInterest: installment.penalties.lateInterest,
          OverdueFine: installment.penalties.overdueFine,
          EarlyPaymentCharge: installment.penalties.earlyPaymentCharge
        });
      });
    });

    const parser = new Parser();
    const csv = parser.parse(flatData);

    res.header('Content-Type', 'text/csv');
    res.attachment('loan_report.csv');
    return res.send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Failed to export report', details: err.message });
  }
};

exports.exportLoansReportPDF = async (req, res) => {
  try {
    const loans = await Loan.find({ ...req.groupScope }).populate('userId', 'name email');
    const flatData = [];
    loans.forEach(loan => {
      loan.installments.forEach(installment => {
        flatData.push([
          loan.userId.name,
          loan.amount,
          loan.durationMonths,
          installment.month,
          installment.principal,
          installment.interest,
          installment.total,
          installment.paid ? 'Yes' : 'No',
          installment.paymentDate ? installment.paymentDate.toISOString().split('T')[0] : ''
        ]);
      });
    });
    const printer = new PdfPrinter(fonts);
    const docDefinition = {
      content: [
        { text: 'Loan Report', style: 'header', alignment: 'center', margin: [0, 0, 0, 10] },
        {
          table: {
            headerRows: 1,
            widths: ['*', '*', '*', '*', '*', '*', '*', '*', '*'],
            body: [
              ['Name', 'Loan Amount', 'Duration', 'Month', 'Principal', 'Interest', 'Total Due', 'Paid', 'Payment Date'],
              ...flatData
            ]
          },
          layout: 'lightHorizontalLines',
        }
      ],
      styles: {
        header: { fontSize: 16, bold: true }
      },
      defaultStyle: { font: 'Roboto', fontSize: 9 }
    };
    const pdfDoc = printer.createPdfKitDocument(docDefinition);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="loan_report.pdf"');
    pdfDoc.pipe(res);
    pdfDoc.end();
  } catch (err) {
    res.status(500).json({ error: 'Failed to export PDF report', details: err.message });
  }
};

exports.getAllLoans = async (req, res) => {
  try {
    const loans = await Loan.find({ ...req.groupScope, archived: { $ne: true } })
      .populate('userId', 'name email');
    res.json(await withRetainedBalance(req.groupScope, loans));
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch all loans' });
  }
};

// --- Month-end interest run (revolving loans only) ---
// docs/plan_configurable_group_rules.md Phase 2. A treasurer-triggered batch action:
// accrue one period's interest on every open revolving loan in the group, inside a
// single session, idempotent per periodLabel (re-running the same month is a no-op
// for loans already accrued).

function round2(n) {
  return +Number(n).toFixed(2);
}

function currentPeriodLabel() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function hasAccruedForPeriod(loan, periodLabel) {
  return loan.entries.some(e => e.type === 'accrual' && e.periodLabel === periodLabel);
}

// GET — lists what a run would charge, without writing anything. Powers the
// confirmation screen (UI_SPEC.md §6.18) before the treasurer commits.
exports.previewMonthEndInterest = async (req, res) => {
  try {
    const settings = await getSettings(req.groupId);
    const periodLabel = req.query.periodLabel || currentPeriodLabel();
    const rate = settings.interestRate;
    const capitalise = settings.policies?.arrears === 'capitalise';

    const loans = await Loan.find({
      ...req.groupScope, accrualMode: 'revolving', fullyPaid: false, archived: { $ne: true }
    }).populate('userId', 'name');

    let totalInterest = 0;
    const rows = loans.map(loan => {
      const alreadyAccrued = hasAccruedForPeriod(loan, periodLabel);
      if (alreadyAccrued) {
        return { loanId: loan._id, member: loan.userId?.name, alreadyAccrued: true };
      }
      const principalBalance = loan.principalBalance || 0;
      const interestOutstanding = loan.interestOutstanding || 0;
      const willCapitalise = capitalise && interestOutstanding > 0;
      const principalAfterCapitalisation = willCapitalise ? round2(principalBalance + interestOutstanding) : principalBalance;
      const interestCharge = round2(principalAfterCapitalisation * (rate / 100));
      totalInterest += interestCharge;
      return {
        loanId: loan._id,
        member: loan.userId?.name,
        alreadyAccrued: false,
        currentPrincipal: principalBalance,
        currentInterestOutstanding: interestOutstanding,
        willCapitalise,
        capitalisedAmount: willCapitalise ? interestOutstanding : 0,
        interestCharge,
      };
    });

    res.json({
      periodLabel,
      rate,
      capitalise,
      count: rows.filter(r => !r.alreadyAccrued).length,
      totalInterest: round2(totalInterest),
      loans: rows,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to preview month-end interest', details: err.message });
  }
};

// POST — commits the run. Treasurer/admin only, matching other balance-moving actions.
exports.runMonthEndInterest = async (req, res) => {
  const allowedRoles = ['admin', 'treasurer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  const periodLabel = req.body.periodLabel || currentPeriodLabel();
  const session = await mongoose.startSession();

  try {
    let summary;
    await session.withTransaction(async () => {
      const settings = await getSettings(req.groupId);
      const strategy = resolveLoanAccrualStrategy(settings);
      const rate = settings.interestRate;
      const capitalise = settings.policies?.arrears === 'capitalise';

      const loans = await Loan.find({
        ...req.groupScope, accrualMode: 'revolving', fullyPaid: false, archived: { $ne: true }
      }).session(session);

      let accruedCount = 0;
      let skippedCount = 0;
      let totalInterest = 0;

      for (const loan of loans) {
        if (hasAccruedForPeriod(loan, periodLabel)) {
          skippedCount++;
          continue;
        }
        const { interestCharge } = strategy.accrue(loan, {
          periodLabel, rate, capitalise, recordedBy: req.memberId
        });
        totalInterest += interestCharge;
        accruedCount++;
        await loan.save({ session });
      }

      summary = { periodLabel, rate, accruedCount, skippedCount, totalInterest: round2(totalInterest) };
    });

    res.json({ message: 'Month-end interest run complete', ...summary });
  } catch (err) {
    res.status(500).json({ error: 'Failed to run month-end interest', details: err.message });
  } finally {
    await session.endSession();
  }
};
