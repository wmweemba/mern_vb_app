/**
 * checkDbUser.js — confirms the app's own MONGODB_URI user can run transactions
 * (commit and rollback) and cannot reach anything outside the app database.
 *
 * Written for the 2026-12 switch from the Mongo root user to a least-privilege
 * app user (docs/plan_security_cleanup.md, P0). Safe on production: it touches
 * only a scratch collection, `zz_txn_probe`, which it drops at the end.
 *
 * Run inside the production backend container, reading the script from stdin so
 * it does not need to be deployed first:
 *   ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 \
 *     'docker exec -i $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node -' \
 *     < mern_vb_backend/scripts/checkDbUser.js
 *
 * Expected after the switch: user is the app user with only readWrite on
 * mern_vb_app, commit kept 1, rollback kept 0, admin read refused.
 */
const mongoose = require('mongoose');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  let failed = false;

  const status = await db.command({ connectionStatus: 1 });
  const users = status.authInfo.authenticatedUsers.map((u) => `${u.user}@${u.db}`);
  const roles = status.authInfo.authenticatedUserRoles.map((r) => `${r.role}@${r.db}`);
  console.log(`Database:  ${db.databaseName}`);
  console.log(`User:      ${users.join(', ') || '(none)'}`);
  console.log(`Roles:     ${roles.join(', ') || '(none)'}`);
  const tooBroad = roles.filter((r) => !r.startsWith('readWrite@'));
  if (tooBroad.length) {
    console.log(`WARNING:   roles beyond readWrite: ${tooBroad.join(', ')}`);
    failed = true;
  }

  const hello = await db.admin().command({ hello: 1 });
  console.log(`Replica:   ${hello.setName || 'NOT A REPLICA SET'}`);
  if (!hello.setName) failed = true;

  const probe = db.collection('zz_txn_probe');
  await probe.insertOne({ setup: true }); // create the collection outside a transaction

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await probe.insertOne({ t: 'commit' }, { session });
    });
    try {
      await session.withTransaction(async () => {
        await probe.insertOne({ t: 'rollback' }, { session });
        throw new Error('deliberate rollback');
      });
    } catch (err) {
      if (err.message !== 'deliberate rollback') throw err;
    }
  } finally {
    await session.endSession();
  }

  const committed = await probe.countDocuments({ t: 'commit' });
  const rolledBack = await probe.countDocuments({ t: 'rollback' });
  console.log(`Commit:    ${committed === 1 ? 'OK' : 'FAILED'} (kept ${committed}, expected 1)`);
  console.log(`Rollback:  ${rolledBack === 0 ? 'OK' : 'FAILED'} (kept ${rolledBack}, expected 0)`);
  if (committed !== 1 || rolledBack !== 0) failed = true;
  await probe.drop();

  try {
    await mongoose.connection.client.db('admin').collection('system.users').findOne({});
    console.log('Admin DB:  READABLE (this user has too much privilege)');
    failed = true;
  } catch (err) {
    console.log(`Admin DB:  refused, as it should be (${err.codeName || err.message})`);
  }

  await mongoose.disconnect();
  console.log(failed ? '\nRESULT: FAIL' : '\nRESULT: PASS');
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error('checkDbUser failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
