const { updateBankBalance } = require('./bankBalanceController');
const { logTransaction } = require('./transactionController');
const { getSettings } = require('./groupSettingsController');
const { resolveLoanAccrualStrategyForLoan } = require('../utils/strategies/loanAccrual');
const GroupMember = require('../models/GroupMember');
const Fine = require('../models/Fine');
const Loan = require('../models/Loans');
const mongoose = require('mongoose');
const { parseReceivedAt } = require('../utils/receivedAt');
const { lockMember } = require('../utils/memberGuard');
const {
  EPS, round2, assertCreditRole, parseCreditAmount, parseRetainedAmount, assertNoUnpaidFines,
  getRetainedBalance, spendCredit, addCreditRow, restoreApplied,
} = require('../utils/memberCredit');

exports.repayment = async (req, res) => {
  const { username, amount, note, loanId, allocation, chargeInterestShortfall } = req.body;
  // Expected refusals carry a status; `extra` is merged into the error body.
  const fail = (status, message, extra) => Object.assign(new Error(message), { status, extra });

  let session;
  try {
    if (!username || !amount || amount <= 0) {
      return res.status(400).json({ error: 'Invalid username or amount' });
    }
    const paymentAmount = Number(amount);
    if (isNaN(paymentAmount)) {
      return res.status(400).json({ error: 'Invalid payment amount' });
    }

    // Optional arrival time, read as Africa/Lusaka wall time. Never affects which
    // cycle/month the payment belongs to.
    const receivedAt = parseReceivedAt(req.body.receivedAt);

    // `amount` is the whole payment; `creditAmount` of it comes from member credit.
    const creditAmount = parseCreditAmount(req.body.creditAmount);
    if (creditAmount > 0) {
      assertCreditRole(req);
      if (creditAmount > paymentAmount + EPS) throw fail(400, 'Credit used cannot be more than the payment');
    }
    // `retainedAmount` of it comes from the money kept in the bank for this loan. A
    // separate input, so it can never draw on general credit, and the reverse.
    const retainedAmount = parseRetainedAmount(req.body.retainedAmount);
    if (retainedAmount > 0) {
      assertCreditRole(req);
      if (round2(creditAmount + retainedAmount) > paymentAmount + EPS) {
        throw fail(400, 'Credit and kept money used cannot be more than the payment');
      }
    }
    const funded = round2(creditAmount + retainedAmount);
    const keepExcessAsCredit = req.body.keepExcessAsCredit === true;
    const cashAmount = funded > 0 ? round2(paymentAmount - funded) : paymentAmount;
    // The records' arrival time describes the cash; with no cash there is none.
    const recordReceivedAt = cashAmount > 0 ? receivedAt : undefined;

    // A payment above what is owed on the loan is refused unless the officer has
    // confirmed that the extra is kept as the member's credit.
    const splitExcess = (owed) => {
      const excess = round2(paymentAmount - owed);
      if (excess <= EPS) return 0;
      if (creditAmount > 0) {
        throw fail(400, `The payment is K${excess} more than is owed. Use less credit.`);
      }
      if (retainedAmount > 0) {
        throw fail(400, `The payment is K${excess} more than is owed. Use less kept money.`);
      }
      if (!keepExcessAsCredit) {
        throw fail(409, `K${excess} more than is owed on this loan. Confirm to keep it as the member's credit.`, { excess });
      }
      return excess;
    };

    session = await mongoose.startSession();
    let body;
    // One transaction; the callback can be retried, so it rebuilds everything it needs.
    await session.withTransaction(async () => {
      const member = await GroupMember.findOne({ name: username, ...req.groupScope, active: true, deletedAt: null }).session(session);
      if (!member) throw fail(404, `Member '${username}' not found`);
      const userId = member._id;
      if (funded > 0 || keepExcessAsCredit) await lockMember(userId, session);

      let loan;
      if (loanId) {
        loan = await Loan.findOne({ _id: loanId, userId, ...req.groupScope, archived: { $ne: true } }).session(session);
      } else {
        loan = await Loan.findOne({ userId, ...req.groupScope, fullyPaid: false, archived: { $ne: true } })
          .sort({ createdAt: -1 })
          .session(session);
      }
      if (!loan) throw fail(404, `No active loan found for member '${username}'`);

      // Credit pays fines first.
      if (creditAmount > 0) await assertNoUnpaidFines(req.groupScope, userId, session);

      // Kept money is the loan itself, so the fines-first rule does not apply to it.
      if (retainedAmount > 0) {
        const kept = await getRetainedBalance(req.groupScope, loan._id, session);
        if (retainedAmount > kept + EPS) throw fail(400, `Only K${kept} is kept in the bank for this loan`);
      }

      // Money that is more than the loan needs: a separate cash row plus ledger entry.
      const recordExcess = async (excess) => {
        if (!excess) return;
        const tx = await logTransaction({
          userId, type: 'member_credit', amount: excess, referenceId: loan._id,
          note: `Overpayment of K${excess} kept as credit.`, groupId: req.groupId, receivedAt: recordReceivedAt,
        }, session);
        await addCreditRow({
          groupId: req.groupId, userId, amount: excess, kind: 'overpayment', sourceType: 'loan', sourceId: loan._id,
          transactionId: tx._id, receivedAt: recordReceivedAt, recordedBy: req.memberId,
        }, session);
      };
      const spendOnLoan = (value, paymentTx, installmentMonth, retainedLoanId) => spendCredit({
        retainedLoanId,
        groupScope: req.groupScope, groupId: req.groupId, userId, amount: value, kind: 'applied_loan',
        sourceType: 'loan', sourceId: loan._id, installmentMonth, transactionId: paymentTx._id,
        recordedBy: req.memberId, session,
      });
      const logCreditUsed = async () => {
        if (!creditAmount) return;
        await logTransaction({
          userId, type: 'credit_applied', amount: -creditAmount, referenceId: loan._id,
          note: `K${creditAmount} of credit used for a loan payment.`, groupId: req.groupId,
        }, session);
      };

      if (loan.accrualMode === 'revolving') {
        const strategy = resolveLoanAccrualStrategyForLoan(loan);
        const paymentDate = new Date();

        const principalOwed = loan.principalBalance || 0;
        const requestedInterest = allocation && allocation.toInterest !== undefined ? Number(allocation.toInterest) : 0;
        // With the in-month charge confirmed, allocating more to interest raises it.
        const interestOwed = Math.max(loan.interestOutstanding || 0, chargeInterestShortfall === true ? requestedInterest || 0 : 0);
        const owed = round2(principalOwed + interestOwed);
        if (owed <= EPS) throw fail(400, 'This loan has nothing left to pay');
        const excess = splitExcess(owed);
        const loanAmount = excess ? owed : paymentAmount;
        // With an excess the loan is paid off in full, so the split is fixed.
        const split = excess
          ? (allocation ? { toInterest: round2(interestOwed), toPrincipal: round2(principalOwed) } : {})
          : (allocation || {});

        let result;
        try {
          result = strategy.applyPayment(loan, loanAmount, split, {
            recordedBy: req.memberId,
            date: paymentDate,
            chargeInterestShortfall: chargeInterestShortfall === true,
            receivedAt: recordReceivedAt,
          });
        } catch (err) {
          throw fail(err.status || 400, err.message);
        }

        if (result.fullyPaid) loan.fullyPaid = true;

        await updateBankBalance(cashAmount, req.groupId, session);
        const defaultNote = result.interestCharged > 0
          ? `Payment — in-month interest charged K${result.interestCharged}; interest K${result.toInterest}, principal K${result.toPrincipal}`
          : `Payment — interest K${result.toInterest}, principal K${result.toPrincipal}`;
        const tx = await logTransaction({
          userId,
          type: 'loan_payment',
          amount: loanAmount,
          note: note || defaultNote,
          referenceId: loan._id,
          groupId: req.groupId,
          receivedAt: recordReceivedAt,
        }, session);

        loan.entries.forEach(entry => {
          if (entry.date && entry.date.getTime() === paymentDate.getTime()) {
            entry.transactionId = tx._id;
          }
        });
        await loan.save({ session });

        if (creditAmount > 0) await spendOnLoan(creditAmount, tx);
        await logCreditUsed();
        await recordExcess(excess);

        body = {
          message: 'Loan payment recorded successfully',
          paymentAmount,
          allocation: {
            toInterest: result.toInterest,
            toPrincipal: result.toPrincipal,
            interestCharged: result.interestCharged,
          },
          loanFullyPaid: result.fullyPaid,
          loan,
          ...(excess ? { excessKeptAsCredit: excess } : {}),
          ...(creditAmount ? { creditUsed: creditAmount } : {}),
        };
        return;
      }

      const nextInstallment = loan.installments.find(inst => !inst.paid);
      if (!nextInstallment) throw fail(400, 'All loan installments are already paid');

      const owed = loan.installments.filter(i => !i.paid).reduce((sum, i) => sum + (i.total - (i.paidAmount || 0)), 0);
      const excess = splitExcess(owed);
      const loanAmount = excess ? round2(owed) : paymentAmount;

      const strategy = resolveLoanAccrualStrategyForLoan(loan);
      // With an excess, apply the unrounded total so every instalment closes exactly.
      const installmentsToUpdate = strategy.applyPayment(loan, excess ? owed : paymentAmount);
      if (installmentsToUpdate.length === 0) throw fail(400, 'No installments available for payment');

      // Kept money, then general credit, is applied to the earliest instalments first,
      // and each instalment remembers its share so a reversal can give exactly that back.
      let keptLeft = retainedAmount;
      let creditLeft = creditAmount;
      const keptShares = [];
      const creditShares = [];
      for (const update of installmentsToUpdate) {
        const kept = round2(Math.min(keptLeft, update.paymentApplied));
        keptLeft = round2(keptLeft - kept);
        const credit = round2(Math.max(0, Math.min(creditLeft, update.paymentApplied - kept)));
        creditLeft = round2(creditLeft - credit);
        keptShares.push(kept);
        creditShares.push(credit);
      }

      installmentsToUpdate.forEach((update, i) => {
        const installment = loan.installments[update.index];
        installment.paidAmount = update.newPaidAmount;
        // Keep every payment's arrival time: a partly paid installment can take several
        // payments, and paymentDate (below) is overwritten.
        installment.payments.push({
          amount: update.paymentApplied,
          ...(recordReceivedAt ? { receivedAt: recordReceivedAt } : {}),
          // The part not paid in cash: general credit plus kept money.
          ...(round2(creditShares[i] + keptShares[i]) ? { creditAmount: round2(creditShares[i] + keptShares[i]) } : {}),
          recordedAt: new Date(),
        });
        if (update.willBePaid) {
          installment.paid = true;
          installment.paymentDate = new Date();
        }
      });

      const allPaid = loan.installments.every(inst => inst.paid);
      if (allPaid) loan.fullyPaid = true;

      await loan.save({ session });
      await updateBankBalance(cashAmount, req.groupId, session);
      const tx = await logTransaction({
        userId,
        type: 'loan_payment',
        amount: loanAmount,
        note: note || `Payment for ${installmentsToUpdate.length} installment(s)`,
        referenceId: loan._id,
        groupId: req.groupId,
        receivedAt: recordReceivedAt,
      }, session);

      for (let i = 0; i < installmentsToUpdate.length; i++) {
        const month = loan.installments[installmentsToUpdate[i].index].month;
        if (keptShares[i]) await spendOnLoan(keptShares[i], tx, month, loan._id);
        if (creditShares[i]) await spendOnLoan(creditShares[i], tx, month);
      }
      await logCreditUsed();
      if (retainedAmount > 0) {
        await logTransaction({
          userId, type: 'credit_applied', amount: -retainedAmount, referenceId: loan._id,
          note: `K${retainedAmount} paid from money kept in the bank.`, groupId: req.groupId,
        }, session);
      }
      await recordExcess(excess);

      // Auto-fine: interest covered but principal carried forward
      const partial = installmentsToUpdate.find(u => !u.willBePaid);
      if (partial) {
        const inst = loan.installments[partial.index];
        if (partial.newPaidAmount >= inst.interest) {
          const settings = await getSettings(req.groupId);
          const fineAmount = Number(settings.partialPaymentFineAmount) || 0;
          if (fineAmount > 0) {
            const existing = await Fine.findOne({
              ...req.groupScope,
              userId,
              loanId: loan._id,
              installmentMonth: inst.month,
              cancelled: { $ne: true },
            }).session(session);
            if (!existing) {
              await Fine.create([{
                ...req.groupScope,
                userId,
                username: member.name,
                amount: fineAmount,
                note: `Partial payment — Month ${inst.month} principal not paid`,
                issuedBy: req.memberId,
                loanId: loan._id,
                installmentMonth: inst.month,
              }], { session });
            }
          }
        }
      }

      body = {
        message: 'Loan payment recorded successfully',
        paymentAmount,
        installmentsPaid: installmentsToUpdate.map(update => ({
          month: loan.installments[update.index].month,
          amount: update.paymentApplied,
          paid: update.willBePaid
        })),
        loanFullyPaid: allPaid,
        loan,
        ...(excess ? { excessKeptAsCredit: excess } : {}),
        ...(creditAmount ? { creditUsed: creditAmount } : {}),
        ...(retainedAmount ? { retainedUsed: retainedAmount } : {}),
      };
    });

    // Respond only after the commit has landed.
    res.json(body);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    }
    res.status(500).json({
      error: 'Failed to process loan payment',
      details: err.message,
      username,
      amount
    });
  } finally {
    if (session) await session.endSession();
  }
};

exports.payout = async (req, res) => {
  const { userId, username, amount, note } = req.body;
  try {
    const paymentAmount = Number(amount);
    if (amount === undefined || amount === null || amount === '' || !Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return res.status(400).json({ error: 'Amount must be a number above 0' });
    }

    // The payout form sends `username`; other callers may send `userId`. Either way the
    // member must belong to this group (the Transaction needs one).
    let member;
    if (username) {
      member = await GroupMember.findOne({ name: username, ...req.groupScope, active: true, deletedAt: null });
    } else if (userId && mongoose.isValidObjectId(userId)) {
      member = await GroupMember.findOne({ _id: userId, ...req.groupScope, deletedAt: null });
    }
    if (!member) return res.status(400).json({ error: 'Member not found' });

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await updateBankBalance(-paymentAmount, req.groupId, session);
        await logTransaction({ userId: member._id, type: 'payout', amount: paymentAmount, note, groupId: req.groupId }, session);
      });
    } finally {
      await session.endSession();
    }
    res.json({ message: 'Payout recorded', amount: paymentAmount });
  } catch (err) {
    res.status(500).json({ error: 'Failed to record payout', details: err.message });
  }
};

exports.fine = async (req, res) => {
  const { username, amount, note } = req.body;
  try {
    const member = await GroupMember.findOne({ name: username, ...req.groupScope, active: true, deletedAt: null });
    if (!member) return res.status(400).json({ error: 'Member not found' });
    const fine = await Fine.create({
      ...req.groupScope,
      userId: member._id,
      username,
      amount,
      note,
      issuedBy: req.memberId,
    });
    res.json({ message: 'Fine/Penalty issued', fine });
  } catch (err) {
    res.status(500).json({ error: 'Failed to issue fine/penalty', details: err.message });
  }
};

exports.payFine = async (req, res) => {
  const { fineId } = req.body;
  try {
    let receivedAt;
    try {
      receivedAt = parseReceivedAt(req.body.receivedAt);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }

    let creditAmount;
    try {
      creditAmount = parseCreditAmount(req.body.creditAmount);
      if (creditAmount > 0) assertCreditRole(req);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }

    // One transaction: the fine is re-read inside it (so two simultaneous payments of the
    // same fine cannot both succeed), and the fine, its Transaction and the bank balance
    // commit together. The response is sent after the commit.
    const session = await mongoose.startSession();
    let fine;
    try {
      await session.withTransaction(async () => {
        fine = await Fine.findOne({ _id: fineId, ...req.groupScope }).session(session);
        if (!fine) throw Object.assign(new Error('Fine not found'), { status: 404 });
        if (fine.cancelled) throw Object.assign(new Error('Fine has been cancelled'), { status: 400 });
        if (fine.paid) throw Object.assign(new Error('Fine already paid'), { status: 400 });
        // Credit may part-fund the fine, but the fine is always paid in full.
        if (creditAmount > fine.amount + EPS) throw Object.assign(new Error('Credit used cannot be more than the fine'), { status: 400 });
        const cashAmount = creditAmount > 0 ? round2(fine.amount - creditAmount) : fine.amount;
        const recordReceivedAt = cashAmount > 0 ? receivedAt : undefined;
        fine.paid = true;
        fine.paidAt = new Date();
        if (recordReceivedAt) fine.receivedAt = recordReceivedAt;
        const transaction = await logTransaction({
          userId: fine.userId,
          type: 'fine',
          amount: fine.amount,
          note: fine.note || 'Fine payment',
          groupId: req.groupId,
          receivedAt: recordReceivedAt,
        }, session);
        fine.paymentTransactionId = transaction?._id;
        await fine.save({ session });
        if (creditAmount > 0) {
          await spendCredit({
            groupScope: req.groupScope, groupId: req.groupId, userId: fine.userId, amount: creditAmount, kind: 'applied_fine',
            sourceType: 'fine', sourceId: fine._id, transactionId: transaction._id, recordedBy: req.memberId, session,
          });
          await logTransaction({
            userId: fine.userId, type: 'credit_applied', amount: -creditAmount, referenceId: fine._id,
            note: `K${creditAmount} of credit used for a fine.`, groupId: req.groupId,
          }, session);
        }
        await updateBankBalance(cashAmount, req.groupId, session);
      });
    } finally {
      await session.endSession();
    }
    res.json({ message: 'Fine paid successfully', fine });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to pay fine', details: err.message });
  }
};

exports.getUnpaidFines = async (req, res) => {
  try {
    const fines = await Fine.find({ ...req.groupScope, paid: false, cancelled: { $ne: true } })
      .populate('userId', 'name');
    res.json(fines);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch unpaid fines' });
  }
};

exports.deleteAllFines = async (req, res) => {
  try {
    await Fine.deleteMany({ ...req.groupScope });
    res.json({ message: 'All fines deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete fines' });
  }
};

// Get all fines — officers/admin see all; members see only their own
exports.getAllFines = async (req, res) => {
  try {
    let query = { ...req.groupScope, archived: { $ne: true } };
    if (req.role === 'member') {
      query.userId = req.memberId;
    }
    const fines = await Fine.find(query)
      .populate('userId', 'name')
      .populate('issuedBy', 'name')
      .sort({ issuedAt: -1 });
    res.json(fines);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch fines', details: err.message });
  }
};

// Edit a fine — only allowed when unpaid and not cancelled
exports.editFine = async (req, res) => {
  const { fineId } = req.params;
  const { amount, note } = req.body;
  try {
    const fine = await Fine.findOne({ _id: fineId, ...req.groupScope });
    if (!fine) return res.status(404).json({ error: 'Fine not found' });
    if (fine.paid) return res.status(400).json({ error: 'Cannot edit a paid fine' });
    if (fine.cancelled) return res.status(400).json({ error: 'Cannot edit a cancelled fine' });
    if (amount !== undefined) fine.amount = Number(amount);
    if (note !== undefined) fine.note = note;
    await fine.save();
    res.json({ message: 'Fine updated successfully', fine });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update fine', details: err.message });
  }
};

// Undoes a paid fine's money: the credit that funded part of it goes back to the
// member and the bank only gives back the cash part.
async function reverseFinePayment(req, fine, note, session) {
  const restored = await restoreApplied({
    groupScope: req.groupScope, groupId: req.groupId, match: { sourceType: 'fine', sourceId: fine._id },
    recordedBy: req.memberId, note, session,
  });
  await updateBankBalance(restored ? -round2(fine.amount - restored) : -fine.amount, req.groupId, session);
  await logTransaction({
    userId: fine.userId, type: 'fine', amount: -fine.amount, referenceId: fine._id, note, groupId: req.groupId,
  }, session);
  if (restored) {
    await logTransaction({
      userId: fine.userId, type: 'credit_applied', amount: restored, referenceId: fine._id,
      note: `K${restored} of credit returned: fine payment reversed.`, groupId: req.groupId,
    }, session);
  }
}

// Void/cancel a fine — keeps audit trail; reverses bank balance if fine was already paid
exports.voidFine = async (req, res) => {
  const { fineId } = req.params;
  const { cancelReason } = req.body;
  if (!cancelReason || !cancelReason.trim()) {
    return res.status(400).json({ error: 'A cancel reason is required to void a fine' });
  }

  const session = await mongoose.startSession();
  try {
    let fine;
    await session.withTransaction(async () => {
      fine = await Fine.findOne({ _id: fineId, ...req.groupScope }).session(session);
      if (!fine) throw Object.assign(new Error('Fine not found'), { status: 404 });
      if (fine.cancelled) throw Object.assign(new Error('Fine is already cancelled'), { status: 400 });

      if (fine.paid) {
        await reverseFinePayment(req, fine, `Fine voided: ${cancelReason}. Original amount K${fine.amount} reversed.`, session);
      }

      fine.cancelled = true;
      fine.cancelledAt = new Date();
      fine.cancelReason = cancelReason.trim();
      await fine.save({ session });
    });
    // After the commit, so a client that re-reads straight away sees the change.
    res.json({ message: 'Fine voided successfully', fine });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Failed to void fine', details: err.message });
  } finally {
    await session.endSession();
  }
};

// Permanently delete a fine — reverses bank balance if fine was paid
exports.deleteFine = async (req, res) => {
  const { fineId } = req.params;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const fine = await Fine.findOne({ _id: fineId, ...req.groupScope }).session(session);
      if (!fine) throw Object.assign(new Error('Fine not found'), { status: 404 });

      if (fine.paid && !fine.cancelled) {
        await reverseFinePayment(req, fine, `Fine permanently deleted - payment of K${fine.amount} reversed.`, session);
      }

      await Fine.findByIdAndDelete(fineId).session(session);
    });
    res.json({ message: 'Fine deleted successfully' });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Failed to delete fine', details: err.message });
  } finally {
    await session.endSession();
  }
};
