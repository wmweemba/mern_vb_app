// The one way a scheduled loan leaves the group, used by createLoan and by forced loans
// (docs/plan_kamesha_demo.md 2.7). Everything runs in the caller's transaction.
const Loan = require('../models/Loans');
const { logTransaction } = require('../controllers/transactionController');
const { updateBankBalance } = require('../controllers/bankBalanceController');
const { resolveLoanAccrualStrategy } = require('./strategies/loanAccrual');
const { RETAINED, round2, addCreditRow } = require('./memberCredit');

// `retainedAmount` (already validated, 0 to `amount`) is the part the member leaves in
// the bank: the loan is recorded in full, a ring-fenced credit holds the kept money,
// and the bank moves by the cash part only.
async function disburseScheduledLoan({
  groupScope, groupId, userId, amount, durationMonths, interestRate, settings,
  createdAt, retainedAmount = 0, recordedBy, loanFields = {}, session,
}) {
  const strategy = resolveLoanAccrualStrategy(settings);
  const { schedule } = strategy.onDisburse(amount, durationMonths, interestRate);
  const loan = new Loan({
    ...groupScope,
    userId,
    amount,
    durationMonths,
    interestRate,
    interestMethod: settings.interestMethod,
    installments: schedule,
    createdAt,
    ...loanFields,
  });
  await logTransaction({
    userId,
    type: 'loan',
    amount,
    referenceId: loan._id,
    note: `${loanFields.forced ? 'Forced loan' : 'Loan'} of K${amount} created for ${durationMonths} month(s).`,
    groupId,
    createdAt,
  }, session);
  await loan.save({ session });

  if (retainedAmount > 0) {
    const tx = await logTransaction({
      userId, type: 'member_credit', amount: retainedAmount, referenceId: loan._id,
      note: `K${retainedAmount} of a K${amount} loan kept in the bank.`, groupId, createdAt,
    }, session);
    await addCreditRow({
      groupId, userId, amount: retainedAmount, kind: 'deposit', purpose: RETAINED,
      sourceType: 'loan', sourceId: loan._id, transactionId: tx._id, recordedBy, createdAt,
    }, session);
  }

  await updateBankBalance(retainedAmount > 0 ? -round2(Number(amount) - retainedAmount) : -amount, groupId, session);
  return loan;
}

module.exports = { disburseScheduledLoan };
