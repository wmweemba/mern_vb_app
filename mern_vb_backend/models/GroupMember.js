const mongoose = require('mongoose');

const groupMemberSchema = new mongoose.Schema({
  clerkUserId: {
    type: String,
    default: null,
    sparse: true,
  },
  groupId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
  },
  role: {
    type: String,
    enum: ['admin', 'treasurer', 'loan_officer', 'member'],
    default: 'member',
    required: true,
  },
  name: { type: String, required: true },
  phone: { type: String },
  email: { type: String },
  active: { type: Boolean, default: true },
  deletedAt: { type: Date, default: null },
  isVerified: { type: Boolean, default: false },
  // Bumped inside transactions so concurrent writes for one member conflict; see
  // utils/memberGuard.js. Carries no meaning of its own.
  writeGuard: { type: Number, default: 0 },
}, { timestamps: true });

// A Clerk user can only be in a group once
groupMemberSchema.index({ clerkUserId: 1, groupId: 1 }, {
  unique: true,
  // Partial indexes reject $ne; $type skips the null (not yet signed up) members.
  partialFilterExpression: { clerkUserId: { $type: 'string' } }
});

// Fast lookup by Clerk ID is covered by the compound index above

module.exports = mongoose.model('GroupMember', groupMemberSchema);
