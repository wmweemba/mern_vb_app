const { Parser } = require('json2csv');
const Loan = require('../models/Loans');
const Saving = require('../models/Savings');
const Transaction = require('../models/Transaction');
const MemberCredit = require('../models/MemberCredit');
const {
  buildLoansReport,
  buildSavingsReport,
  buildTransactionsReport,
  buildMemberCreditReport,
  TRANSACTION_TYPE_LABELS,
} = require('../utils/reportBuilders');

// Enhanced report controller with cycle support
exports.generateEnhancedReport = async (req, res) => {
  const { reportType, cycleType, cycleNumber } = req.query;

  // Deliberately open to every role, including 'member': every other read path
  // for this same data (GET /loans, /savings, /transactions and their /export
  // routes) already has no role restriction, and groups running this app track
  // finances the same way they did on a shared spreadsheet before — full
  // visibility for every member is the expected, often deliberately
  // transparency-driven behaviour, not an oversight to close off here. Only
  // the write endpoints (createLoan, createSaving, etc.)
  // stay role-gated via allowRoles() on their routes.

  try {
    if (!req.groupScope) {
      return res.status(403).json({ error: 'Group scope required' });
    }

    let scope;
    let reportTitle = '';

    if (cycleType === 'current') {
      scope = { ...req.groupScope, archived: { $ne: true } };
      reportTitle = 'Current Cycle';
    } else if (cycleType === 'historical' && cycleNumber) {
      const cycleNum = Number(cycleNumber);
      if (!Number.isInteger(cycleNum) || cycleNum <= 0) {
        return res.status(400).json({ error: 'cycleNumber must be a positive integer' });
      }
      scope = { ...req.groupScope, archived: true, cycleNumber: cycleNum };
      reportTitle = `Historical Cycle ${cycleNum}`;
    } else if (cycleType === 'historical') {
      scope = { ...req.groupScope, archived: true };
      reportTitle = 'All Historical Data';
    } else {
      return res.status(400).json({ error: 'Invalid cycle parameters' });
    }

    let built;
    switch (reportType) {
      case 'loans': {
        const loans = await Loan.find(scope).populate('userId', 'name');
        built = buildLoansReport(loans);
        break;
      }
      case 'savings': {
        const savings = await Saving.find(scope).populate('userId', 'name');
        built = buildSavingsReport(savings);
        break;
      }
      case 'credit': {
        // Unlike the other reports, a member sees only their own credit.
        const creditScope = req.role === 'member' ? { ...scope, userId: req.memberId } : scope;
        const rows = await MemberCredit.find(creditScope).populate('userId', 'name');
        const loanIds = rows.filter(r => r.purpose === 'retained_loan').map(r => r.sourceId);
        const loans = loanIds.length
          ? await Loan.find({ ...req.groupScope, _id: { $in: loanIds } }).select('amount') : [];
        built = buildMemberCreditReport(rows, new Map(loans.map(l => [String(l._id), l.amount])));
        break;
      }
      case 'transactions': {
        const { type } = req.query;
        if (type && !Object.keys(TRANSACTION_TYPE_LABELS).includes(type)) {
          return res.status(400).json({ error: 'Invalid transaction type' });
        }
        const transactions = await Transaction.find(scope)
          .populate('userId', 'name')
          .sort({ createdAt: -1 });
        built = buildTransactionsReport(transactions, { type });
        break;
      }
      default:
        return res.status(400).json({ error: 'Invalid report type' });
    }

    const format = req.query.format || 'json';

    if (format === 'csv') {
      const filename = `${reportTitle.toLowerCase().replace(/ /g, '_')}_${reportType}.csv`;
      const parser = new Parser();
      const csv = built.rows.length ? parser.parse(built.rows) : '';
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(csv);
    }

    return res.json({
      reportType,
      cycleType,
      cycleNumber: cycleNumber || null,
      reportTitle,
      ...built,
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to generate report',
      details: error.message
    });
  }
};

// Get available cycles with better formatting
exports.getAvailableCyclesForReports = async (req, res) => {
  // Same reasoning as generateEnhancedReport above — this only powers the
  // cycle-selection step ahead of viewing a report, no different in kind from
  // the reports themselves, so it stays open to every role too.

  try {
    const cycleResetTransactions = await Transaction.find({
      ...req.groupScope,
      type: 'cycle_reset'
    }).sort({ createdAt: -1 });

    const [archivedLoans, archivedSavings, archivedTransactions] = await Promise.all([
      Loan.find({ ...req.groupScope, $or: [{ archived: true }, { cycleNumber: { $exists: true, $ne: null } }] }).sort({ createdAt: -1 }),
      Saving.find({ ...req.groupScope, $or: [{ archived: true }, { cycleNumber: { $exists: true, $ne: null } }] }).sort({ createdAt: -1 }),
      Transaction.find({ ...req.groupScope, $or: [{ archived: true }, { cycleNumber: { $exists: true, $ne: null } }] }).sort({ createdAt: -1 })
    ]);

    const allCycleData = new Map();

    cycleResetTransactions.forEach(transaction => {
      if (transaction.cycleNumber) {
        allCycleData.set(transaction.cycleNumber, {
          cycleNumber: transaction.cycleNumber,
          createdAt: transaction.createdAt,
          note: transaction.note || `Cycle ${transaction.cycleNumber}`,
          source: 'cycle_reset',
          archived: transaction.archived || false
        });
      }
    });

    archivedLoans.forEach(loan => {
      if (loan.cycleNumber && !allCycleData.has(loan.cycleNumber)) {
        allCycleData.set(loan.cycleNumber, {
          cycleNumber: loan.cycleNumber,
          createdAt: loan.createdAt,
          note: `Cycle ${loan.cycleNumber} (from archived loans)`,
          source: 'archived_loans'
        });
      }
    });

    archivedSavings.forEach(saving => {
      if (saving.cycleNumber && !allCycleData.has(saving.cycleNumber)) {
        allCycleData.set(saving.cycleNumber, {
          cycleNumber: saving.cycleNumber,
          createdAt: saving.createdAt,
          note: `Cycle ${saving.cycleNumber} (from archived savings)`,
          source: 'archived_savings'
        });
      }
    });

    archivedTransactions.forEach(transaction => {
      if (transaction.cycleNumber && !allCycleData.has(transaction.cycleNumber)) {
        allCycleData.set(transaction.cycleNumber, {
          cycleNumber: transaction.cycleNumber,
          createdAt: transaction.createdAt,
          note: `Cycle ${transaction.cycleNumber} (from archived transactions)`,
          source: 'archived_transactions'
        });
      }
    });

    if (allCycleData.size === 0 && (archivedLoans.length > 0 || archivedSavings.length > 0 || archivedTransactions.length > 0)) {
      const oldestDates = [];
      if (archivedLoans.length > 0) oldestDates.push(archivedLoans[archivedLoans.length - 1].createdAt);
      if (archivedSavings.length > 0) oldestDates.push(archivedSavings[archivedSavings.length - 1].createdAt);
      if (archivedTransactions.length > 0) oldestDates.push(archivedTransactions[archivedTransactions.length - 1].createdAt);

      const oldestDate = new Date(Math.min(...oldestDates.map(d => d.getTime())));

      allCycleData.set(1, {
        cycleNumber: 1,
        createdAt: oldestDate,
        note: `Historical Data (${archivedLoans.length + archivedSavings.length + archivedTransactions.length} records)`,
        source: 'auto_detected'
      });
    }

    const availableCycles = Array.from(allCycleData.values())
      .filter(cycle => cycle.cycleNumber > 0)
      .sort((a, b) => b.cycleNumber - a.cycleNumber);

    const currentCycle = await getCurrentCycleNumber(req.groupId) + 1;

    res.json({
      availableCycles: availableCycles,
      currentCycle: currentCycle,
      totalHistoricalCycles: availableCycles.length
    });

  } catch (error) {
    res.status(500).json({
      error: 'Failed to get available cycles',
      details: error.message
    });
  }
};

async function getCurrentCycleNumber(groupId) {
  try {
    const lastTransaction = await Transaction.findOne({
      groupId,
      type: 'cycle_reset'
    }).sort({ createdAt: -1 });

    if (!lastTransaction) return 0;

    const match = lastTransaction.note?.match(/New cycle (\d+) initiated/);
    return match ? parseInt(match[1]) : 0;
  } catch (error) {
    return 0;
  }
}
