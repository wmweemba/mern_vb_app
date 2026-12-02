const mongoose = require('mongoose');
const { Schema } = mongoose;

// docs/plan_kamesha_phase_c.md: one review per meeting. A draft is a proposal the officers
// decide line by line; applying turns the approved lines into unpaid Fines. Nothing here
// touches the bank balance.
const lineSchema = new Schema({
  memberId: { type: Schema.Types.ObjectId, ref: 'GroupMember', required: true },
  username: { type: String, required: true },
  kind: { type: String, enum: ['late_savings', 'missed_savings', 'late_instalment', 'missed_instalment', 'schedule_overrun', 'arrears_interest'], required: true },
  loanId: { type: Schema.Types.ObjectId, ref: 'Loan', default: null },
  installmentMonth: { type: Number, default: null },
  basis: {
    due: { type: Number, default: 0 },
    paidByDeadline: { type: Number, default: 0 },
    paidByCutoff: { type: Number, default: 0 },
    lastArrival: { type: Date, default: null },
    timeUnknown: { type: Boolean, default: false },
    // arrears_interest lines only (Phase E): the figures behind the add-on.
    principalTotal: { type: Number },
    interestToDate: { type: Number },
    paidTotal: { type: Number },
    olderUnpaidPenalties: { type: Number },
    base: { type: Number },
    formulaInterest: { type: Number },
    scheduledInterest: { type: Number },
  },
  proposedAmount: { type: Number, required: true },
  decision: { type: String, enum: ['pending', 'approved', 'edited', 'waived'], default: 'pending' },
  finalAmount: { type: Number, default: null },
  reason: { type: String },
  note: { type: String }, // e.g. the basis changed since the officer last decided
  decidedBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  decidedAt: { type: Date },
  fineId: { type: Schema.Types.ObjectId, ref: 'Fine' },
  // arrears_interest lines write no Fine: they add interest to this instalment instead.
  appliedTo: { loanId: { type: Schema.Types.ObjectId, ref: 'Loan' }, installmentMonth: { type: Number } },
});

const penaltyReviewSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
  cycleNumber: { type: Number, required: true },
  meetingDate: { type: Date, required: true }, // Lusaka midnight of the meeting day
  status: { type: String, enum: ['draft', 'applied'], default: 'draft' },
  lines: [lineSchema],
  createdBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  appliedBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  appliedAt: { type: Date },
}, { timestamps: true });

penaltyReviewSchema.index({ groupId: 1, meetingDate: 1 }, { unique: true });

module.exports = mongoose.model('PenaltyReview', penaltyReviewSchema);
