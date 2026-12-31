/**
 * checkGroupMemberIndexes.js — READ-ONLY. Lists the indexes on `groupmembers` and
 * any duplicate {clerkUserId, groupId} pairs, which would stop the unique index
 * from being built.
 *
 * Run against production BEFORE deploying the index. Duplicates make the index
 * build fail silently at boot: resolve them first. After the deploy, run it again
 * and confirm clerkUserId_1_groupId_1 is listed.
 *
 * Production (read from stdin, so it need not be deployed first):
 *   ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 \
 *     'docker exec -i $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node -' \
 *     < mern_vb_backend/scripts/checkGroupMemberIndexes.js
 *
 * Local/Atlas: cd mern_vb_backend && node -r dotenv/config scripts/checkGroupMemberIndexes.js
 *
 * Exit code 0: no duplicates. 1: duplicates found, or the check failed.
 */
const mongoose = require('mongoose');

async function main() {
  // No models are loaded, so Mongoose creates no collections or indexes.
  await mongoose.connect(process.env.MONGODB_URI);
  const members = mongoose.connection.db.collection('groupmembers');

  console.log(`Database: ${mongoose.connection.db.databaseName}\n\nIndexes:`);
  for (const i of await members.indexes()) {
    const flags = [i.unique && 'unique', i.sparse && 'sparse',
      i.partialFilterExpression && `partial ${JSON.stringify(i.partialFilterExpression)}`].filter(Boolean);
    console.log(`  ${i.name} ${JSON.stringify(i.key)} ${flags.join(', ')}`);
  }

  const dupes = await members.aggregate([
    { $match: { clerkUserId: { $type: 'string' } } },
    { $group: {
      _id: { clerkUserId: '$clerkUserId', groupId: '$groupId' },
      count: { $sum: 1 },
      records: { $push: { id: '$_id', role: '$role', active: '$active', deletedAt: '$deletedAt', createdAt: '$createdAt' } },
    } },
    { $match: { count: { $gt: 1 } } },
  ]).toArray();

  console.log(`\nDuplicate {clerkUserId, groupId} pairs: ${dupes.length}`);
  for (const d of dupes) {
    console.log(`\n  clerkUserId ${d._id.clerkUserId}, groupId ${d._id.groupId} (${d.count} records)`);
    for (const r of d.records) console.log(`    ${JSON.stringify(r)}`);
  }

  await mongoose.disconnect();
  process.exit(dupes.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error('checkGroupMemberIndexes failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
