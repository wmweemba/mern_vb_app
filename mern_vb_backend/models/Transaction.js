const mongoose = require('mongoose');
const transactionSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
    type: { type: String, enum: ['loan', 'saving', 'fine', 'payment', 'loan_payment', 'payout', 'cycle_reset', 'contribution', 'social_fund_credit', 'social_fund_debit', 'fund_credit', 'fund_debit', 'member_credit', 'credit_applied'], required: true },
    amount: { type: Number, required: true },
    referenceId: { type: mongoose.Schema.Types.ObjectId },
    note: { type: String },
    receivedAt: { type: Date }, // optional arrival time of the money; see utils/receivedAt.js
    cycleNumber: { type: Number },
    cycleEndDate: { type: Date },
    archived: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now }
  });
  
  module.exports = mongoose.model('Transaction', transactionSchema);