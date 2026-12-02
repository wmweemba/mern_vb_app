/**
 * Recomputes `interestEarned` on one group's open-cycle Savings with the group's current
 * savingsInterest rule (docs/plan_kamesha_phase_e.md section 1). Use it after a group switches
 * flat_once <-> time_weighted, so deposits made earlier match the new rule.
 *
 * Touches ONLY `interestEarned`, on non-archived Savings of that one group. No Transaction,
 * no bank balance, no Fine.
 *
 * SAFETY: scripts/ ships to production. This refuses to connect to the production Mongo URI
 * unless --allow-production is given, and writes nothing unless --apply is given.
 *
 * Usage:
 *   node scripts/recomputeSavingsInterest.js --groupId <id>            dry run, lists old and new
 *   node scripts/recomputeSavingsInterest.js --groupId <id> --apply    writes, in one session
 *   (add --allow-production to run against the production database on purpose)
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { isProductionUri, printTarget } = require('./utils/productionGuard');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const next = argv[i + 1];
    args[argv[i].slice(2)] = next && !next.startsWith('--') ? next : true;
    if (args[argv[i].slice(2)] !== true) i++;
  }
  return args;
}

// Returns [{ id, month, amount, old, next }] for every Saving whose value changes; writes
// them only when `apply` is true. Exported so the tests can drive it without a CLI.
async function recompute({ groupId, apply = false }) {
  const Saving = require('../models/Savings');
  const { getSettings } = require('../controllers/groupSettingsController');
  const { getOpenCycle } = require('../utils/cycleHelpers');
  const { savingsInterestFor } = require('../utils/savingsInterest');

  const gid = new mongoose.Types.ObjectId(String(groupId));
  const settings = await getSettings(gid);
  const cycle = await getOpenCycle(gid);
  const savings = await Saving.find({ groupId: gid, archived: { $ne: true } }).sort({ date: 1 });
  const changes = [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      changes.length = 0;
      for (const s of savings) {
        const next = savingsInterestFor(s.amount, s.month, settings, cycle);
        if (Math.abs(next - (s.interestEarned || 0)) < 0.005) continue;
        changes.push({ id: String(s._id), month: s.month, amount: s.amount, old: s.interestEarned || 0, next });
        if (apply) await Saving.updateOne({ _id: s._id, groupId: gid }, { $set: { interestEarned: next } }, { session });
      }
    });
  } finally {
    await session.endSession();
  }
  return { mode: settings.policies?.savingsInterest || 'flat_once', total: savings.length, changes };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.groupId || args.groupId === true || !mongoose.isValidObjectId(args.groupId)) {
    console.error('Usage: node scripts/recomputeSavingsInterest.js --groupId <id> [--apply] [--allow-production]');
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI;
  printTarget(uri, args.apply ? 'APPLY (writes interestEarned)' : 'DRY RUN (no writes)');
  if (isProductionUri(uri) && !args['allow-production']) {
    throw new Error('Refusing to run: this looks like the production Mongo URI. Pass --allow-production to run it there on purpose.');
  }
  await mongoose.connect(uri);
  const r = await recompute({ groupId: args.groupId, apply: !!args.apply });
  console.log(`Rule: ${r.mode}. ${r.total} open-cycle savings, ${r.changes.length} would change.`);
  for (const c of r.changes) console.log(`  ${c.id}  month ${c.month}  K${c.amount}  ${c.old} -> ${c.next}`);
  console.log(args.apply ? 'Applied.' : 'Dry run only. Re-run with --apply to write.');
  await mongoose.disconnect();
}

if (require.main === module) main().catch((err) => { console.error(err.message); process.exit(1); });

module.exports = { recompute };
