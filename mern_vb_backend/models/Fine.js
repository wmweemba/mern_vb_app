const mongoose = require('mongoose');

const fineSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
  username: { type: String, required: true },
  amount: { type: Number, required: true },
  note: { type: String },
  issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
  issuedAt: { type: Date, default: Date.now },
  paid: { type: Boolean, default: false },
  paidAt: { type: Date },
  receivedAt: { type: Date }, // when the fine payment actually arrived (optional)
  paymentTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction' },
  cancelled: { type: Boolean, default: false },
  cancelledAt: { type: Date },
  cancelReason: { type: String },
  loanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Loan', default: null },
  installmentMonth: { type: Number, default: null },
  cycleNumber: { type: Number },
  cycleEndDate: { type: Date },
  archived: { type: Boolean, default: false }
});

module.exports = mongoose.model('Fine', fineSchema); 