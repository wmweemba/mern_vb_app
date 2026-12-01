const mongoose = require('mongoose');
const { Schema } = mongoose;

// One forced-borrowing calculation per group per cycle: a draft that can be saved over,
// then frozen once its forced loans are issued (docs/plan_kamesha_phase_d.md Part 2).
// Documents in the pre-Phase-D shape have no cycleNumber; every query filters on it.
const thresholdSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
  cycleNumber: { type: Number, required: true },
  status: { type: String, enum: ['draft', 'issued'], default: 'draft' },
  pot: { type: Number, required: true }, // typed by the officer, never computed
  noteLines: [{ _id: false, label: { type: String, required: true }, amount: { type: Number, required: true } }],
  roundingStep: { type: Number, required: true },
  interestRate: { type: Number, required: true },
  exactThreshold: { type: Number, required: true },
  threshold: { type: Number, required: true },
  members: [{
    _id: false,
    userId: { type: Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    name: { type: String },
    borrowed: { type: Number, default: 0 },
    // This cycle's borrowing by month ('YYYY-MM'), for the export's month columns.
    monthly: [{ _id: false, month: String, amount: Number }],
    excluded: { type: Boolean, default: false },
    forcedAmount: { type: Number, default: 0 },
    retainedAmount: { type: Number, default: 0 },
    interest: { type: Number, default: 0 },
    loanId: { type: Schema.Types.ObjectId, ref: 'Loan', default: null },
  }],
  totals: {
    forced: { type: Number, default: 0 },
    interest: { type: Number, default: 0 },
    overLend: { type: Number, default: 0 },
    retained: { type: Number, default: 0 },
  },
  // Set at issue when the forced loans, kept amounts included, were more than the free
  // cash and an officer confirmed that exact over-lend. Not totals.overLend, which is
  // the amount rounding the threshold up lends above the pot.
  overLendConfirmed: {
    type: new Schema({
      amount: { type: Number, required: true },
      by: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
      at: { type: Date, required: true },
    }, { _id: false }),
    default: undefined,
  },
  createdBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  updatedAt: { type: Date, default: Date.now },
  issuedBy: { type: Schema.Types.ObjectId, ref: 'GroupMember' },
  issuedAt: { type: Date },
});

// Partial, so that old documents without a cycleNumber cannot break the index build.
thresholdSchema.index({ groupId: 1, cycleNumber: 1 }, { unique: true, partialFilterExpression: { cycleNumber: { $exists: true } } });

module.exports = mongoose.model('Threshold', thresholdSchema);
