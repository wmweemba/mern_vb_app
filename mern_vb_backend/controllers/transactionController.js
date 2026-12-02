const mongoose = require('mongoose');
const GroupMember = require('../models/GroupMember');
const Transaction = require('../models/Transaction');
const { sendServerError } = require('../utils/sendServerError');

exports.getAllTransactions = async (req, res) => {
  try {
    const transactions = await Transaction.find({ ...req.groupScope, archived: { $ne: true } })
      .populate('userId', 'name')
      .sort({ createdAt: -1 });
    res.json(transactions);
  } catch (err) {
    sendServerError(res, err, 'Failed to retrieve transactions');
  }
};

exports.getTransactionsByUser = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(404).json({ error: 'User not found' });
  }
  try {
    const transactions = await Transaction.find({
      userId: req.params.userId,
      ...req.groupScope,
      archived: { $ne: true }
    }).sort({ createdAt: -1 });
    res.json(transactions);
  } catch (err) {
    sendServerError(res, err, 'Failed to retrieve user transactions');
  }
};

exports.logTransaction = async ({ userId, type, amount, referenceId, note, groupId, createdAt, receivedAt }, session = null) => {
  try {
    const transaction = new Transaction({ userId, type, amount, referenceId, note, groupId, ...(createdAt ? { createdAt } : {}), ...(receivedAt ? { receivedAt } : {}) });
    await transaction.save({ session });
    return transaction;
  } catch (err) {
    console.error('Transaction log failed:', err.message);
    throw err; // Re-throw to ensure transaction fails if logging fails
  }
};
