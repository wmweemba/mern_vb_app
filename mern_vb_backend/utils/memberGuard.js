const GroupMember = require('../models/GroupMember');

// Per-member write guard. MongoDB transactions only conflict when they write the same
// document: two transactions that each READ "no open loan" (or "credit balance 500")
// and then INSERT would both commit. Bumping this counter on the member first makes
// them collide, so one is retried by withTransaction and re-reads the other's result.
// Call it at the START of the transaction callback, before the reads it protects.
async function lockMember(userId, session) {
  await GroupMember.updateOne({ _id: userId }, { $inc: { writeGuard: 1 } }, { session, timestamps: false });
}

module.exports = { lockMember };
