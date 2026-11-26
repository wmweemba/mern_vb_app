const mongoose = require('mongoose');

const groupSettingsSchema = new mongoose.Schema({
  groupName: { type: String, required: true },
  meetingDay: { type: String, default: null },
  lateFineType: { type: String, enum: ['fixed', 'percentage'], default: 'fixed' },
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },

  // Cycle configuration
  cycleLengthMonths: {
    type: Number,
    required: true,
    enum: [6, 12],
  },

  // Loan configuration
  interestRate: {
    type: Number,
    required: true,
    min: 1,
    max: 50,
  },
  interestMethod: {
    type: String,
    required: true,
    enum: ['reducing', 'flat'],
  },
  defaultLoanDuration: {
    type: Number,
    required: true,
    min: 1,
    max: 12,
  },
  loanLimitMultiplier: {
    type: Number,
    required: true,
    min: 1,
    max: 10,
  },

  // Penalty configuration
  latePenaltyRate: {
    type: Number,
    required: true,
    min: 0,
    max: 100,
  },
  overdueFineAmount: {
    type: Number,
    required: true,
    min: 0,
  },
  earlyPaymentCharge: {
    type: Number,
    required: true,
    min: 0,
  },
  partialPaymentFineAmount: {
    type: Number,
    default: 0,
    min: 0,
  },

  // Savings configuration
  savingsInterestRate: {
    type: Number,
    required: true,
    min: 0,
    max: 50,
  },
  minimumSavingsMonth1: {
    type: Number,
    required: true,
    min: 0,
  },
  minimumSavingsMonthly: {
    type: Number,
    required: true,
    min: 0,
  },
  maximumSavingsFirst3Months: {
    type: Number,
    required: true,
    min: 0,
  },
  savingsShortfallFine: {
    type: Number,
    required: true,
    min: 0,
  },

  // Profit sharing
  profitSharingMethod: {
    type: String,
    required: true,
    enum: ['proportional', 'equal'],
  },

  // Configurable group rules (docs/plan_configurable_group_rules.md Phase 1) —
  // which archetype this group was created from, and the behavioural policy for
  // each seam. Defaults below match 'village_bank', so any group that predates
  // templates keeps its exact current behaviour once backfilled.
  templateKey: { type: String, default: 'village_bank' },
  policies: {
    loanAccrual:        { type: String, enum: ['scheduled_reducing', 'scheduled_flat', 'revolving_monthly', 'term_flat'], default: 'scheduled_reducing' },
    arrears:             { type: String, enum: ['none', 'capitalise'], default: 'none' },
    loanLimit:           { type: String, enum: ['none', 'fixed_cap', 'savings_multiple'], default: 'savings_multiple' },
    concurrentLoans:      { type: String, enum: ['unlimited', 'one_at_a_time'], default: 'unlimited' },
    interestObligation:   { type: String, enum: ['none', 'per_member_quota'], default: 'none' },
    cycleEnd:             { type: String, enum: ['pooled_external', 'shareout_equal', 'shareout_proportional'], default: 'shareout_proportional' },
    exit:                 { type: String, enum: ['settle_and_refund', 'forfeit'], default: 'settle_and_refund' },
    // Kamesha demo plan Phase A (docs/plan_kamesha_demo.md). SETTINGS ONLY — nothing
    // reads these yet; later phases consume them. Defaults preserve today's behaviour.
    // Unlike the policies above these are NOT part of a GroupTemplate: switching
    // template leaves them untouched. Readers must treat a missing value (documents
    // that predate this) as the default.
    forcedBorrowing:      { type: String, enum: ['none', 'threshold'], default: 'none' },
    savingsInterest:      { type: String, enum: ['flat_once', 'time_weighted'], default: 'flat_once' },
    arrearsInterest:      { type: String, enum: ['schedule', 'previous_balance'], default: 'schedule' },
  },
  // Threshold is always rounded UP to a multiple of this step (Phase D). Must be > 0.
  thresholdRoundingStep: { type: Number, default: 1, min: 0, validate: { validator: (v) => v > 0, message: 'thresholdRoundingStep must be greater than 0' } },
  // Loan term by amount (Phase E): ascending bands; maxAmount null = open-ended top
  // band (e.g. K20,000 and above). Empty = use defaultLoanDuration.
  loanTermByAmount: {
    type: [{
      _id: false,
      maxAmount: { type: Number, default: null },
      months: { type: Number, required: true },
    }],
    default: [],
  },
  // Automatic penalties (Phase C). Disabled by default. No group-specific amounts are
  // defaulted: when enabled, the rule fields must be set explicitly by the group.
  // latePaymentFee is charged PER LATE ITEM (late savings and a late loan repayment
  // are two charges).
  penaltyRules: {
    enabled:               { type: Boolean, default: false },
    meetingRule:           { weekday: { type: Number, default: null }, nth: { type: Number, default: null } }, // weekday 0=Sun..6=Sat; nth 1..5 of the month
    paymentDeadline:       { daysBeforeMeeting: { type: Number, default: null }, time: { type: String, default: null } }, // 'HH:mm', Africa/Lusaka
    nonPaymentCutoff:      { time: { type: String, default: null } }, // 'HH:mm' on meeting day, Africa/Lusaka
    latePaymentFee:        { type: Number, default: null },
    missedSavingsFine:     { type: Number, default: null },
    missedInstalmentRate:  { type: Number, default: null }, // percent of the unpaid scheduled amount
    endOfScheduleFine:     { type: Number, default: null },
  },
  interestObligationAmount: { type: Number, default: 0, min: 0 },
  // Shared by loans and per-member liability contribution types (Phase 4/5) — the
  // number of days before cycle end that a balance must be cleared by. Stored now per
  // the plan's §7 answer #5/#10; not yet enforced anywhere, since there's no real
  // cycle end date until Phase 5's Cycle model ships. Default matches Grace's group.
  cycleSettlementDeadlineDays: { type: Number, default: 3, min: 0 },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

groupSettingsSchema.index({ groupId: 1 }, { unique: true });

groupSettingsSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});

module.exports = mongoose.model('GroupSettings', groupSettingsSchema);
