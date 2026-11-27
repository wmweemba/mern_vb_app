const mongoose = require('mongoose');
const { Schema } = mongoose;

// Append-only ledger of money a member has with the group that is not yet a saving,
// loan payment or fine (docs/plan_member_credit.md section 3). A member's balance is
// the sum of their unarchived rows; rows are never edited or deleted. A correction is
// a new 'reversal' row pointing at the one it undoes.
const memberCreditSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'GroupMember', required: true },
  amount: { type: Number, required: true }, // signed
  kind: {
    type: String,
    required: true,
    enum: ['overpayment', 'deposit', 'applied_saving', 'applied_loan', 'applied_fine', 'refund', 'reversal'],
  },
  purpose: { type: String, enum: ['general', 'future_savings', 'retained_loan'], default: 'general' },
  forMonth: { type: Number },
  // 'retained_loan' rows are loan money the member left with the group: they always carry
  // sourceType 'loan' + that loan's sourceId, and are never part of general credit.
  sourceType: { type: String, enum: ['saving', 'loan', 'fine'] },
  sourceId: { type: Schema.Types.ObjectId },
  installmentMonth: { type: Number },
  // Applied rows: the Transaction of the record the credit paid for. Money in/out rows
  // (deposit, overpayment, refund, and their reversals): their member_credit Transaction.
  transactionId: { type: Schema.Types.ObjectId, ref: 'Transaction' },
  receivedAt: { type: Date },
  note: { type: String },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  reversalOf: { type: Schema.Types.ObjectId, ref: 'MemberCredit' },
  cycleNumber: { type: Number },
  cycleEndDate: { type: Date },
  archived: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

memberCreditSchema.index({ groupId: 1, userId: 1, archived: 1 });
// A row can be reversed once.
memberCreditSchema.index({ reversalOf: 1 }, { unique: true, partialFilterExpression: { reversalOf: { $exists: true } } });

module.exports = mongoose.model('MemberCredit', memberCreditSchema);
