const mongoose = require('mongoose');

const savingSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
    month: { type: Number, required: true },
    amount: { type: Number, required: true },
    date: { type: Date, default: Date.now },
    // When the money actually arrived (Africa/Lusaka wall time, stored as UTC). Optional;
    // readers fall back to `date`. Never used for cycle/month assignment.
    receivedAt: { type: Date },
    fine: { type: Number, default: 0 },
    interestEarned: { type: Number, default: 0 },
    notes: { type: String, trim: true, maxlength: 1000 },
    cycleNumber: { type: Number },
    cycleEndDate: { type: Date },
    archived: { type: Boolean, default: false },
    cancelled: { type: Boolean, default: false },
    cancelledAt: { type: Date },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember' },
    cancelReason: { type: String }
});

module.exports = mongoose.model('Saving', savingSchema);