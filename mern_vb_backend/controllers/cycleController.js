const mongoose = require('mongoose');
const { Parser } = require('json2csv');
const Loan = require('../models/Loans');
const Saving = require('../models/Savings');
const Fine = require('../models/Fine');
const Transaction = require('../models/Transaction');
const Contribution = require('../models/Contribution');
const FundExpense = require('../models/FundExpense');
const BankBalance = require('../models/BankBalance');
const GroupFund = require('../models/GroupFund');
const GroupMember = require('../models/GroupMember');
const GroupSettings = require('../models/GroupSettings');
const Cycle = require('../models/Cycle');
const MemberCredit = require('../models/MemberCredit');
const { RETAINED, listRetainedWithLoans } = require('../utils/memberCredit');
const { openCycle, getOpenCycle, computeCycleEndDate, parseCycleStartDate, assertNewCycleNotOver } = require('../utils/cycleHelpers');
const { sendServerError } = require('../utils/sendServerError');

// Begin new cycle - Reset all balances and generate backup reports
exports.beginNewCycle = async (req, res) => {
  const allowedRoles = ['admin', 'treasurer', 'loan_officer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  const { startDate, confirmLaterEntries } = req.body || {};

  const session = await mongoose.startSession();
  try {
    // Read-only — safe to run ahead of the transaction.
    const backupReports = await generateBackupReports(req.groupId);

    let responsePayload;
    await session.withTransaction(async () => {
      // Unused member credit must be paid out before the cycle can close.
      await assertNoCreditOutstanding(req.groupId, session);

      const closedAt = new Date();
      const openCycleDoc = await Cycle.findOne({ groupId: req.groupId, status: 'open' }).session(session);
      const settings = await GroupSettings.findOne({ groupId: req.groupId }).session(session);
      // The old cycle ends where the new one starts: now, or the chosen day.
      let cycleEndDate = closedAt;
      if (startDate !== undefined && startDate !== null) {
        const chosen = parseCycleStartDate(startDate, openCycleDoc?.startDate, closedAt);
        cycleEndDate = chosen.startDate;
        assertNewCycleNotOver(cycleEndDate, settings.cycleLengthMonths, closedAt);
        if (confirmLaterEntries !== true) await assertNoLaterEntries(req.groupId, chosen.dayStart, session);
      }
      // Groups that predate Phase 5 have no Cycle document yet — fall back to the
      // transaction-note count they've always used, so their first reset under
      // this code still numbers correctly instead of restarting at 2.
      const previousCycleNumber = openCycleDoc ? openCycleDoc.cycleNumber : await getCurrentCycleNumber(req.groupId, session);
      const cycleNumber = previousCycleNumber + 1;

      await archiveCurrentCycleData(cycleEndDate, previousCycleNumber, req.groupId, session);
      await resetForNewCycle(req.groupId, session);
      await logCycleResetTransaction(req.memberId, cycleNumber, req.groupId, session);

      if (openCycleDoc) {
        openCycleDoc.status = 'closed';
        openCycleDoc.closedAt = closedAt;
        openCycleDoc.endDate = cycleEndDate;
        await openCycleDoc.save({ session });
      }

      await openCycle({
        groupId: req.groupId,
        cycleNumber,
        startDate: cycleEndDate,
        cycleLengthMonths: settings.cycleLengthMonths,
        settings,
        session,
      });

      responsePayload = {
        message: `New cycle ${cycleNumber} has been successfully initiated`,
        cycleNumber,
        cycleStartDate: cycleEndDate,
        backupReports,
        resetData: {
          loansReset: true,
          savingsReset: true,
          finesCleared: true,
          contributionsReset: true,
          bankBalanceReset: true,
          socialFundBalanceReset: true,
        }
      };
    });

    res.json(responsePayload);

  } catch (error) {
    if (error.body) {
      return res.status(error.status).json(error.body);
    }
    if (error.creditHolders) {
      return res.status(409).json({ error: error.message, details: error.message, members: error.creditHolders });
    }
    if (error.status) {
      return res.status(error.status).json({ error: 'Failed to begin new cycle', details: error.message });
    }
    sendServerError(res, error, 'Failed to begin new cycle');
  } finally {
    session.endSession();
  }
};

// What the reset would archive into the old cycle despite being dated on or after the
// new cycle's first day. Shared by the preview and the reset itself.
async function findLaterEntries(groupId, dayStart, session = null) {
  const scope = { groupId, archived: { $ne: true } };
  const totals = new Map();
  const add = (type, amount) => {
    const entry = totals.get(type) || { type, count: 0, total: 0 };
    entry.count += 1;
    entry.total += amount;
    totals.set(type, entry);
  };

  const transactions = await Transaction.find({ ...scope, type: { $ne: 'cycle_reset' }, createdAt: { $gte: dayStart } })
    .select('type amount referenceId').session(session);
  const countedForSaving = new Map();
  for (const t of transactions) {
    add(t.type, t.amount);
    if (t.type === 'saving' && t.referenceId) {
      const id = String(t.referenceId);
      countedForSaving.set(id, (countedForSaving.get(id) || 0) + t.amount);
    }
  }

  // Editing a saving moves its date but not its Transaction's, so the original amount
  // can sit before the chosen day with only an adjustment after it. Add what is missing.
  const savings = await Saving.find({ ...scope, cancelled: { $ne: true }, date: { $gte: dayStart } })
    .select('amount').session(session);
  for (const s of savings) {
    const counted = countedForSaving.get(String(s._id));
    if (counted === undefined) add('saving', s.amount);
    else totals.get('saving').total += s.amount - counted;
  }

  // An unpaid fine has no Transaction.
  const fines = await Fine.find({ ...scope, paid: { $ne: true }, cancelled: { $ne: true }, issuedAt: { $gte: dayStart } })
    .select('amount').session(session);
  for (const f of fines) add('unpaid_fine', f.amount);

  return [...totals.values()]
    .map(e => ({ ...e, total: +e.total.toFixed(2) }))
    .sort((a, b) => a.type.localeCompare(b.type));
}

async function assertNoLaterEntries(groupId, dayStart, session) {
  const laterEntries = await findLaterEntries(groupId, dayStart, session);
  if (!laterEntries.length) return;
  const message = 'Some entries are dated on or after the new start date and would stay in the old cycle. Confirm to continue.';
  throw Object.assign(new Error(message), { status: 409, body: { error: message, laterEntries } });
}

// Read-only: the dates a new cycle would get and what would stay behind in the old one.
exports.previewNewCycle = async (req, res) => {
  const allowedRoles = ['admin', 'treasurer', 'loan_officer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }
  const groupId = req.groupScope?.groupId;
  if (!groupId) {
    return res.status(403).json({ error: 'Forbidden: no group scope' });
  }

  try {
    const openCycleDoc = await getOpenCycle(groupId);
    const { startDate, dayStart } = parseCycleStartDate(req.query.startDate, openCycleDoc?.startDate);
    const settings = await GroupSettings.findOne({ groupId });
    assertNewCycleNotOver(startDate, settings.cycleLengthMonths);
    res.json({
      startDate,
      endDate: computeCycleEndDate(startDate, settings.cycleLengthMonths),
      laterEntries: await findLaterEntries(groupId, dayStart),
    });
  } catch (error) {
    if (error.body) {
      return res.status(error.status).json(error.body);
    }
    sendServerError(res, error, 'Failed to preview new cycle');
  }
};

async function assertNoCreditOutstanding(groupId, session) {
  const rows = await MemberCredit.find({ groupId, purpose: { $ne: RETAINED }, archived: { $ne: true } }).session(session);
  const totals = new Map();
  for (const r of rows) totals.set(String(r.userId), (totals.get(String(r.userId)) || 0) + r.amount);
  const general = new Map([...totals].filter(([, v]) => v > 0.005));
  const kept = await listRetainedWithLoans({ groupId }, {}, session);
  const ids = [...new Set([...general.keys(), ...kept.map(k => k.userId)])];
  if (!ids.length) return;
  const members = await GroupMember.find({ _id: { $in: ids }, groupId }).select('name').session(session);
  const names = new Map(members.map(m => [String(m._id), m.name]));
  const list = ids.map(userId => ({
    userId,
    name: names.get(userId) || 'Unknown member',
    balance: +(general.get(userId) || 0).toFixed(2),
    retained: kept.filter(k => k.userId === userId).map(({ loanId, loanAmount, balance }) => ({ loanId, loanAmount, balance })),
  })).sort((a, b) => a.name.localeCompare(b.name));
  const money = (v) => `K${Number(v || 0).toLocaleString('en-US')}`;
  const parts = list.flatMap(m => [
    ...(m.balance > 0 ? [`${m.name} K${m.balance}`] : []),
    ...m.retained.map(r => `${m.name} ${money(r.balance)} kept for loan of ${money(r.loanAmount)}`),
  ]);
  const error = new Error(`Pay out member credit before starting a new cycle: ${parts.join(', ')}`);
  error.status = 409;
  error.creditHolders = list;
  throw error;
}

// json2csv throws "Data should not be empty or the \"fields\" option should be
// included" when handed an empty array, which made beginNewCycle fail outright for
// any group missing a whole category. That is not an edge case: the
// grocery_chilimba template sets features.fines=false, so those groups never have
// a single fine and could never close a cycle at all. Passing explicit fields also
// means an empty report is a header row rather than an empty string.
const LOAN_FIELDS = ['Name', 'LoanAmount', 'Month', 'Principal', 'Interest', 'Total', 'PaidAmount', 'Paid', 'PaymentDate', 'LateInterest', 'OverdueFine', 'EarlyPaymentCharge', 'LoanCreatedAt', 'FullyPaid'];
const SAVING_FIELDS = ['Name', 'Month', 'Amount', 'Fine', 'InterestEarned', 'Date'];
const TRANSACTION_FIELDS = ['Name', 'Type', 'Amount', 'Note', 'Date'];
const FINE_FIELDS = ['Name', 'Amount', 'Note', 'IssuedBy', 'IssuedAt', 'Paid', 'PaidAt'];

function toCSV(rows, fields) {
  return new Parser({ fields }).parse(rows || []);
}

// Generate backup reports before reset
async function generateBackupReports(groupId) {
  try {
    const loans = await Loan.find({ groupId }).populate('userId', 'name');
    const loansData = [];

    loans.forEach(loan => {
      loan.installments.forEach(installment => {
        loansData.push({
          Name: loan.userId?.name || '',
          LoanAmount: loan.amount,
          Month: installment.month,
          Principal: installment.principal,
          Interest: installment.interest,
          Total: installment.total,
          PaidAmount: installment.paidAmount,
          Paid: installment.paid,
          PaymentDate: installment.paymentDate ? installment.paymentDate.toISOString().split('T')[0] : '',
          LateInterest: installment.penalties?.lateInterest || 0,
          OverdueFine: installment.penalties?.overdueFine || 0,
          EarlyPaymentCharge: installment.penalties?.earlyPaymentCharge || 0,
          LoanCreatedAt: loan.createdAt.toISOString().split('T')[0],
          FullyPaid: loan.fullyPaid
        });
      });
    });

    const savings = await Saving.find({ groupId }).populate('userId', 'name');
    const savingsData = savings.map(s => ({
      Name: s.userId?.name || '',
      Month: s.month,
      Amount: s.amount,
      Fine: s.fine,
      InterestEarned: s.interestEarned,
      Date: s.date.toISOString().split('T')[0]
    }));

    const transactions = await Transaction.find({ groupId }).populate('userId', 'name').sort({ createdAt: 1 });
    const transactionsData = transactions.map(t => ({
      Name: t.userId?.name || '',
      Type: t.type,
      Amount: t.amount,
      Note: t.note,
      Date: t.createdAt ? t.createdAt.toISOString().split('T')[0] : ''
    }));

    const fines = await Fine.find({ groupId }).populate('userId', 'name').populate('issuedBy', 'name');
    const finesData = fines.map(f => ({
      Name: f.userId?.name || '',
      Amount: f.amount,
      Note: f.note || '',
      IssuedBy: f.issuedBy?.name || '',
      IssuedAt: f.issuedAt.toISOString().split('T')[0],
      Paid: f.paid,
      PaidAt: f.paidAt ? f.paidAt.toISOString().split('T')[0] : ''
    }));

    return {
      loansCSV: toCSV(loansData, LOAN_FIELDS),
      savingsCSV: toCSV(savingsData, SAVING_FIELDS),
      transactionsCSV: toCSV(transactionsData, TRANSACTION_FIELDS),
      finesCSV: toCSV(finesData, FINE_FIELDS),
      reportGeneratedAt: new Date().toISOString()
    };

  } catch (error) {
    throw new Error(`Failed to generate backup reports: ${error.message}`);
  }
}

// Archive current cycle data by adding cycle metadata. Scoped to
// `archived: { $ne: true }` (audit finding #3) — without it, a second reset
// re-stamps every already-archived record from cycle 1 with cycle 2's
// cycleNumber/cycleEndDate, silently rewriting history each time a new cycle
// begins. Contribution and FundExpense (audit finding #4) previously
// weren't touched at all here, so their records never left the "current cycle"
// query scope after a reset.
async function archiveCurrentCycleData(cycleEndDate, cycleNumber, groupId, session) {
  try {
    const filter = { groupId, archived: { $ne: true } };
    const update = { $set: { cycleNumber, cycleEndDate, archived: true } };
    await Loan.updateMany(filter, update, { session });
    await Saving.updateMany(filter, update, { session });
    await Fine.updateMany(filter, update, { session });
    await Transaction.updateMany(filter, update, { session });
    await Contribution.updateMany(filter, update, { session });
    await FundExpense.updateMany(filter, update, { session });
    await MemberCredit.updateMany(filter, update, { session });
  } catch (error) {
    throw new Error(`Failed to archive cycle data: ${error.message}`);
  }
}

// Reset all data for new cycle
async function resetForNewCycle(groupId, session) {
  try {
    const filter = { groupId, archived: { $ne: true } };
    await Loan.deleteMany(filter, { session });
    await Saving.deleteMany(filter, { session });
    await Fine.deleteMany(filter, { session });
    await Contribution.deleteMany(filter, { session });
    await FundExpense.deleteMany(filter, { session });
    await BankBalance.findOneAndUpdate(
      { groupId },
      { balance: 0 },
      { upsert: true, session }
    );
    // Only funds whose money belongs to the cycle. The app subscription pot is
    // seeded resetsOnCycle:false — members pay in one month for the next month's
    // bill, so zeroing it at cycle end would destroy money the group still owes.
    await GroupFund.updateMany(
      { groupId, resetsOnCycle: { $ne: false } },
      { balance: 0 },
      { session }
    );
  } catch (error) {
    throw new Error(`Failed to reset data for new cycle: ${error.message}`);
  }
}

// Get current cycle number for a group — legacy fallback for groups with no
// Cycle document yet (see beginNewCycle). New groups resolve this from Cycle
// directly and never call this function.
async function getCurrentCycleNumber(groupId, session) {
  try {
    const lastTransaction = await Transaction.findOne({
      groupId,
      note: { $regex: /^New cycle \d+ initiated/ }
    }).session(session).sort({ createdAt: -1 });

    if (!lastTransaction) return 1;

    const match = lastTransaction.note.match(/New cycle (\d+) initiated/);
    return match ? parseInt(match[1]) : 1;
  } catch (error) {
    return 1;
  }
}

exports.getCurrentCycleNumber = getCurrentCycleNumber;

// Log cycle reset transaction
async function logCycleResetTransaction(userId, cycleNumber, groupId, session) {
  const transaction = new Transaction({
    userId,
    groupId,
    type: 'cycle_reset',
    amount: 0,
    note: `New cycle ${cycleNumber} initiated - All balances reset to zero`,
    cycleNumber,
    archived: false
  });
  await transaction.save({ session });
}

// Get historical reports (archived data)
exports.getHistoricalReports = async (req, res) => {
  const allowedRoles = ['admin', 'treasurer', 'loan_officer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  try {
    const { cycleNumber, type } = req.query;
    let query = { ...req.groupScope, archived: true };

    if (cycleNumber) {
      query.cycleNumber = parseInt(cycleNumber);
    }

    let data = [];
    let filename = 'historical_report.csv';

    switch (type) {
      case 'loans':
        const loans = await Loan.find(query).populate('userId', 'name');
        loans.forEach(loan => {
          loan.installments.forEach(installment => {
            data.push({
              CycleNumber: loan.cycleNumber || 'N/A',
              Name: loan.userId?.name || '',
              LoanAmount: loan.amount,
              Month: installment.month,
              Principal: installment.principal,
              Interest: installment.interest,
              Total: installment.total,
              PaidAmount: installment.paidAmount,
              Paid: installment.paid,
              PaymentDate: installment.paymentDate ? installment.paymentDate.toISOString().split('T')[0] : '',
              CycleEndDate: loan.cycleEndDate ? loan.cycleEndDate.toISOString().split('T')[0] : ''
            });
          });
        });
        filename = `historical_loans_cycle_${cycleNumber || 'all'}.csv`;
        break;

      case 'savings':
        const savings = await Saving.find(query).populate('userId', 'name');
        data = savings.map(s => ({
          CycleNumber: s.cycleNumber || 'N/A',
          Name: s.userId?.name || '',
          Month: s.month,
          Amount: s.amount,
          Fine: s.fine,
          InterestEarned: s.interestEarned,
          Date: s.date.toISOString().split('T')[0],
          CycleEndDate: s.cycleEndDate ? s.cycleEndDate.toISOString().split('T')[0] : ''
        }));
        filename = `historical_savings_cycle_${cycleNumber || 'all'}.csv`;
        break;

      case 'transactions':
        const transactions = await Transaction.find(query).populate('userId', 'name').sort({ createdAt: 1 });
        data = transactions.map(t => ({
          CycleNumber: t.cycleNumber || 'N/A',
          Name: t.userId?.name || '',
          Type: t.type,
          Amount: t.amount,
          Note: t.note,
          Date: t.createdAt ? t.createdAt.toISOString().split('T')[0] : '',
          CycleEndDate: t.cycleEndDate ? t.cycleEndDate.toISOString().split('T')[0] : ''
        }));
        filename = `historical_transactions_cycle_${cycleNumber || 'all'}.csv`;
        break;

      default:
        return res.status(400).json({ error: 'Invalid report type. Use: loans, savings, or transactions' });
    }

    const parser = new Parser();
    const csv = parser.parse(data);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);

  } catch (error) {
    sendServerError(res, error, 'Failed to generate historical report');
  }
};

// Get available cycles for historical reports
exports.getAvailableCycles = async (req, res) => {
  const allowedRoles = ['admin', 'treasurer', 'loan_officer'];
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  }

  try {
    const cycles = await Transaction.aggregate([
      {
        $match: {
          groupId: req.groupId,
          note: { $regex: /^New cycle \d+ initiated/ },
          archived: true
        }
      },
      {
        $project: {
          cycleNumber: {
            $toInt: {
              $arrayElemAt: [
                {
                  $split: [
                    { $arrayElemAt: [{ $split: ["$note", "cycle "] }, 1] },
                    " initiated"
                  ]
                },
                0
              ]
            }
          },
          createdAt: 1
        }
      },
      { $sort: { cycleNumber: -1 } }
    ]);

    const currentCycle = await getCurrentCycleNumber(req.groupId);

    res.json({
      availableCycles: cycles,
      currentCycle: currentCycle
    });

  } catch (error) {
    sendServerError(res, error, 'Failed to get available cycles');
  }
};

// Get the group's currently open cycle — the authoritative start/end dates and
// the settings snapshot they were opened with. Used by the migration scripts
// (Phase 7) and by anything that needs to validate a date falls within the
// current cycle rather than approximating via `archived: { $ne: true }`.
exports.getCurrentCycle = async (req, res) => {
  try {
    const cycle = await Cycle.findOne({ groupId: req.groupId, status: 'open' });
    if (!cycle) {
      return res.status(404).json({ error: 'No open cycle found for this group' });
    }
    res.json(cycle);
  } catch (error) {
    sendServerError(res, error, 'Failed to fetch current cycle');
  }
};
