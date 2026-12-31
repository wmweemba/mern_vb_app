/**
 * Seeds the Kamesha demo group from the fixture written by scripts/extractKameshaWorkbook.js
 * (docs/plan_kamesha_phase_f.md, F2). The fixture holds real member data: it lives on Drive and is
 * never committed. This script refuses a production database, with no override flag.
 *
 *   node scripts/seedGroupFromFixture.js --groupId <id> --file <fixture.json>            # dry run
 *   node scripts/seedGroupFromFixture.js --groupId <id> --file <fixture.json> --apply
 *   node scripts/seedGroupFromFixture.js --groupId <id> --file <fixture.json> --wipe --apply
 *   node scripts/seedGroupFromFixture.js --create-test-group --file <fixture.json> --apply
 *       -> makes a "ZZZ_TEST Kamesha ..." group (no Clerk logins) on a dev database and seeds it
 *
 * Everything is written in ONE MongoDB transaction through the app's own helpers: disburseScheduledLoan,
 * updateBankBalance, logTransaction, ensureFund/updateFundBalance, memberCredit, applyArrearsAddOn.
 * History is copied from the sheet, not recalculated. November has no review and no forced loans.
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const { isProductionUri, printTarget } = require('./utils/productionGuard');
const { groupScopedModels } = require('./utils/groupScopedModels');
const { buildPlan, GAP_LIMIT } = require('./utils/kameshaPlan');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n) => `K${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KEEP_ON_WIPE = new Set(['GroupMember', 'GroupSettings', 'BankBalance', 'GroupFund', 'ContributionType']);
const ADMIN_FUND_KEY = 'admin_fund';
const KIND_TEXT = {
  late_savings: 'late savings', missed_savings: 'savings not paid', late_instalment: 'late loan instalment',
  missed_instalment: 'loan instalment not paid', arrears_interest: 'interest on the previous balance',
};

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const next = argv[i + 1];
    a[argv[i].slice(2)] = next && !next.startsWith('--') ? next : true;
    if (a[argv[i].slice(2)] !== true) i++;
  }
  return a;
}

/** Fixture member -> existing GroupMember: exact name, else a unique match on first name. Never guesses. */
function matchMembers(fixtureNames, existing) {
  const norm = (s) => String(s || '').trim().toLowerCase();
  const map = new Map();
  const problems = [];
  for (const name of fixtureNames) {
    const exact = existing.filter((m) => norm(m.name) === norm(name));
    if (exact.length === 1) { map.set(name, exact[0]); continue; }
    if (exact.length > 1) { problems.push(`"${name}" matches ${exact.length} members exactly`); continue; }
    const first = norm(name).split(/\s+/)[0];
    const hits = existing.filter((m) => norm(m.name) === first || norm(m.name).split(/\s+/)[0] === first);
    // only role accounts (those with a login) are matched loosely, so a profile is never merged by accident
    const roleHits = hits.filter((m) => m.clerkUserId);
    if (roleHits.length === 1 && fixtureNames.filter((n) => norm(n).split(/\s+/)[0] === first).length === 1) map.set(name, roleHits[0]);
  }
  return { map, problems };
}

async function createTestGroup(fx, models) {
  const { Group, GroupMember, GroupSettings, BankBalance } = models;
  const { ensureFund, SOCIAL_FUND_KEY, APP_SUBSCRIPTION_KEY } = require('../controllers/fundController');
  const ContributionType = require('../models/ContributionType');
  const stamp = Date.now().toString(36);
  const name = `ZZZ_TEST Kamesha ${stamp}`;
  const group = await Group.create({ name, slug: `zzz-test-kamesha-${stamp}`, clerkAdminId: `zzz_test_${stamp}`, trialExpiresAt: new Date(Date.now() + 15 * 864e5), isPaid: false });
  const roles = [['William Mweemba', 'admin'], ['Uche Iluba Otiono', 'loan_officer'], ['Theresa Chibulu', 'treasurer']];
  for (const [n, role] of roles) {
    await GroupMember.create({ clerkUserId: `zzz_test_${stamp}_${role}`, groupId: group._id, role, name: n, isVerified: true });
  }
  await GroupSettings.create({ groupId: group._id, groupName: name, ...baseSettings(fx) });
  await BankBalance.create({ groupId: group._id, balance: 0 });
  const social = await ensureFund(group._id, SOCIAL_FUND_KEY, 'Social Fund', { isDefault: true });
  await ensureFund(group._id, APP_SUBSCRIPTION_KEY, 'App Subscription Fund', { active: false, isDefault: true, resetsOnCycle: false });
  await ContributionType.create([
    { groupId: group._id, name: 'Admin Fee', fundId: null, affectsMainBalance: true, isDefault: true, active: true },
    { groupId: group._id, name: 'Social Fund', fundId: social._id, affectsMainBalance: false, isDefault: true, active: true },
  ]);
  return group;
}

function baseSettings(fx) {
  const s = fx.group.settings;
  const { policies, ...rest } = s;
  const { loanMode, ...fields } = rest; // loanMode is descriptive, not a GroupSettings field
  void loanMode;
  return {
    ...fields,
    defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15, overdueFineAmount: 1000, earlyPaymentCharge: 200,
    partialPaymentFineAmount: 0, savingsShortfallFine: 500, profitSharingMethod: 'proportional', templateKey: 'village_bank',
    policies: { loanAccrual: 'scheduled_reducing', arrears: 'none', concurrentLoans: 'unlimited', interestObligation: 'none', cycleEnd: 'shareout_proportional', exit: 'settle_and_refund', ...policies },
  };
}

function printPlan(plan, fx, matched, creating) {
  const by = {};
  for (const o of plan.ops) by[o.kind] = (by[o.kind] || 0) + 1;
  console.log('\n   Operations:', Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', '));
  console.log(`   Roster: ${fx.members.length} in the fixture, ${matched} matched to existing logins, ${fx.members.length - matched} profiles ${creating ? 'will be created' : 'to create'}`);
  console.log(`\n   Bank before the two later receipts (excluding the opening balance): ${money(plan.projectedBeforeLater)}`);
  console.log(`   Agreed balance (O4): ${money(plan.target)}`);
  console.log(`   Gap, posted first as "Cycle 1 carry-over (opening balance agreed for the demo)": ${money(plan.gap)}  ${plan.gapOk ? 'OK' : `OVER K${GAP_LIMIT}: needs --accept-gap`}`);
  console.log(`   Later receipts posted after the check: ${money(plan.laterCash)}  -> final ${money(plan.target + plan.laterCash)}`);
  const counts = {};
  for (const i of plan.issues) counts[i.kind] = (counts[i.kind] || 0) + 1;
  console.log('   Notes from planning:', Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ') || 'none');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || (!args.groupId && !args['create-test-group'])) {
    console.error('Usage: node scripts/seedGroupFromFixture.js (--groupId <id> | --create-test-group) --file <fixture.json> [--wipe] [--apply]');
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI;
  printTarget(uri, args.apply ? (args.wipe ? 'WIPE + SEED (writes)' : 'SEED (writes)') : 'DRY RUN (no writes)');
  // No override flag, by design: Kamesha demo data must never reach production.
  if (isProductionUri(uri)) throw new Error('Refusing to run: this is the production Mongo URI. Kamesha demo data must never reach production.');
  require('./extractKameshaWorkbook').assertOutsideRepo(args.file);
  const fx = JSON.parse(fs.readFileSync(args.file, 'utf8'));

  await mongoose.connect(uri);
  const models = {
    Group: require('../models/Group'), GroupMember: require('../models/GroupMember'), GroupSettings: require('../models/GroupSettings'),
    BankBalance: require('../models/BankBalance'),
  };
  const { Group, GroupMember, GroupSettings, BankBalance } = models;

  let group;
  if (args['create-test-group']) {
    if (!args.apply) { console.log('\n   --create-test-group would create a ZZZ_TEST group first (dry run: nothing created).'); }
    else group = await createTestGroup(fx, models);
  } else {
    group = await Group.findById(args.groupId);
    if (!group) throw new Error(`Group ${args.groupId} not found`);
  }
  if (group && !/^ZZZ_TEST|kamesha/i.test(group.name)) throw new Error(`Refusing: group "${group.name}" is not a ZZZ_TEST or Kamesha group`);

  const plan = buildPlan(fx);
  const existing = group ? await GroupMember.find({ groupId: group._id, deletedAt: null }) : [];
  const roleOnly = existing.filter((m) => m.clerkUserId);
  const { map: matched, problems } = matchMembers(fx.members.map((m) => m.name), args.wipe ? roleOnly : existing);
  if (problems.length) throw new Error(`Member matching failed: ${problems.join('; ')}`);

  console.log(`\n   Group: ${group ? `${group.name} (${group._id})` : '(to be created)'}`);
  printPlan(plan, fx, matched.size, true);

  // A gap over K5,000 stops the run until William accepts that exact figure: --accept-gap <amount>.
  // William accepted K24,541.79 for the demo on 3 Dec (members left balances in the bank at the end of cycle 1).
  const accepted = args['accept-gap'] !== undefined && args['accept-gap'] !== true && Math.abs(Number(args['accept-gap']) - plan.gap) < 0.01;
  if (!plan.gapOk && !accepted) {
    console.error(`\n   STOP: the gap ${money(plan.gap)} is over K${GAP_LIMIT}. Nothing written. Take it to William; he accepts it with --accept-gap ${plan.gap}.\n`);
    await mongoose.disconnect();
    process.exit(2);
  }
  if (!args.apply) {
    console.log('\n   Dry run: nothing written. Re-run with --apply.\n');
    await mongoose.disconnect();
    return;
  }

  // existing-data guard
  const Loan = require('../models/Loans');
  const Saving = require('../models/Savings');
  if (!args.wipe) {
    const n = (await Loan.countDocuments({ groupId: group._id, archived: { $ne: true } })) + (await Saving.countDocuments({ groupId: group._id, archived: { $ne: true } }));
    if (n > 0) throw new Error('The group already holds current-cycle data. Pass --wipe to clear it and re-seed.');
  }

  const session = await mongoose.startSession();
  let report;
  try {
    const t0 = Date.now();
    await session.withTransaction(async () => {
      report = await execute({ plan, fx, group, args, session });
    }, { maxCommitTimeMS: 120000 });
    console.log(`\n   Committed in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  } finally {
    await session.endSession();
  }
  const bank = await BankBalance.findOne({ groupId: group._id });
  console.log(`\n   Main bank balance now: ${money(bank.balance)}`);
  console.log(`   ${report.lines.join('\n   ')}`);
  console.log(`\n   groupId: ${group._id}\n`);
  void GroupSettings;
  await mongoose.disconnect();
}

async function execute({ plan, fx, group, args, session }) {
  const GroupMember = require('../models/GroupMember');
  const GroupSettings = require('../models/GroupSettings');
  const BankBalance = require('../models/BankBalance');
  const GroupFund = require('../models/GroupFund');
  const ContributionType = require('../models/ContributionType');
  const Contribution = require('../models/Contribution');
  const Saving = require('../models/Savings');
  const Fine = require('../models/Fine');
  const Loan = require('../models/Loans');
  const PenaltyReview = require('../models/PenaltyReview');
  const MemberCredit = require('../models/MemberCredit');
  const { updateBankBalance } = require('../controllers/bankBalanceController');
  const { updateFundBalance, ensureFund } = require('../controllers/fundController');
  const { logTransaction } = require('../controllers/transactionController');
  const { disburseScheduledLoan } = require('../utils/scheduledLoan');
  const { applyArrearsAddOn } = require('../utils/arrearsInterest');
  const { savingsInterestFor } = require('../utils/savingsInterest');
  const { openCycle } = require('../utils/cycleHelpers');
  const { addCreditRow, spendCredit, RETAINED } = require('../utils/memberCredit');
  const P = require('../utils/penaltyReview');
  const groupId = group._id;
  const groupScope = { groupId };

  // wipe
  if (args.wipe) {
    for (const { name, model } of groupScopedModels()) {
      if (KEEP_ON_WIPE.has(name)) continue;
      await model.deleteMany({ groupId }, { session });
    }
    await GroupMember.deleteMany({ groupId, clerkUserId: null }, { session });
    await BankBalance.findOneAndUpdate({ groupId }, { balance: 0 }, { upsert: true, session });
    await GroupFund.updateMany({ groupId }, { balance: 0 }, { session });
    await GroupFund.deleteOne({ groupId, key: ADMIN_FUND_KEY }, { session });
    await ContributionType.updateMany({ groupId, name: 'Admin Fee' }, { fundId: null, affectsMainBalance: true }, { session });
  }

  // settings and cycle
  const settingsDoc = await GroupSettings.findOneAndUpdate({ groupId }, { $set: baseSettings(fx) }, { returnDocument: 'after', upsert: true, session });
  const cycle = await openCycle({ groupId, cycleNumber: fx.group.cycle.number, startDate: P.lusakaInstant(`${fx.group.cycle.startMonth}-01`, '00:00'), cycleLengthMonths: fx.group.cycle.months, settings: settingsDoc, session });
  await BankBalance.findOneAndUpdate({ groupId }, { $setOnInsert: { balance: 0 } }, { upsert: true, session });

  // members
  const existing = await GroupMember.find({ groupId, deletedAt: null }).session(session);
  const { map: matched } = matchMembers(fx.members.map((m) => m.name), existing.filter((m) => m.clerkUserId));
  const members = new Map();
  let created = 0;
  for (const m of fx.members) {
    if (matched.has(m.name)) { members.set(m.name, matched.get(m.name)); continue; }
    const [doc] = await GroupMember.create([{ groupId, name: m.name, role: 'member', isVerified: false }], { session });
    members.set(m.name, doc); created += 1;
  }
  const recordedBy = (existing.find((m) => m.role === 'treasurer') || existing.find((m) => m.role === 'admin') || [...members.values()][0])._id;
  const uid = (name) => members.get(name)._id;

  // Admin Fund (a named fund, through the contribution type, as a treasurer sets it up)
  const adminFund = await ensureFund(groupId, ADMIN_FUND_KEY, 'Admin Fund', { active: true, isDefault: false, resetsOnCycle: false }, session);
  await GroupFund.updateOne({ _id: adminFund._id }, { $set: { active: true } }, { session });
  let adminType = await ContributionType.findOne({ groupId, name: 'Admin Fee' }).collation({ locale: 'en', strength: 2 }).session(session);
  if (adminType) {
    adminType.fundId = adminFund._id; adminType.affectsMainBalance = false; await adminType.save({ session });
  } else {
    [adminType] = await ContributionType.create([{ groupId, name: 'Admin Fee', fundId: adminFund._id, affectsMainBalance: false, isDefault: true, active: true, createdBy: recordedBy }], { session });
  }

  const bank = { delta: 0 };
  const loans = new Map(); // member -> Loan doc
  const fineDocs = new Map(); // fine key -> doc
  const reviewByYm = new Map();
  const spent = { retained: 0 };
  const stat = { savings: 0, instPay: 0, fines: 0, finesPaid: 0, reviews: 0, addons: 0, credits: 0, loans: 0 };
  const cycleEnd = cycle.endDate;

  const opening = plan.gap;
  if (Math.abs(opening) > 0.004) {
    await logTransaction({ userId: recordedBy, type: 'cycle_reset', amount: opening, note: 'Cycle 1 carry-over (opening balance agreed for the demo)', groupId, createdAt: plan.cycleStart }, session);
    bank.delta += opening;
  }

  // Atlas allows a transaction 60 seconds, so the independent writes are batched and the bank change is
  // added up and written once (through updateBankBalance) before the check and at the end.
  const Transaction = require('../models/Transaction');
  const txDocs = [];
  const mkTx = (o) => new Transaction({ ...o, groupId });
  // savings and meeting fines do not depend on anything else
  const savingOps = plan.ops.filter((o) => o.kind === 'saving');
  const savingDocs = savingOps.map((op) => new Saving({ groupId, userId: uid(op.member), amount: op.amount, month: op.cycleMonth, date: op.at, ...(op.receivedAt ? { receivedAt: op.receivedAt } : {}), fine: 0, interestEarned: savingsInterestFor(op.amount, op.cycleMonth, settingsDoc, cycle) }));
  savingOps.forEach((op, i) => {
    txDocs.push(mkTx({ userId: uid(op.member), type: 'saving', amount: op.amount, referenceId: savingDocs[i]._id, note: `Savings of K${op.amount} for month ${op.cycleMonth}.`, createdAt: op.at, receivedAt: op.receivedAt }));
    bank.delta += op.amount;
  });
  await Saving.insertMany(savingDocs, { session });
  stat.savings = savingDocs.length;
  const mfOps = plan.ops.filter((o) => o.kind === 'meetingFine');
  const mfDocs = mfOps.map((op) => new Fine({ groupId, userId: uid(op.member), username: op.member, amount: op.amount, note: op.note, issuedBy: recordedBy, issuedAt: op.at }));
  mfOps.forEach((op, i) => fineDocs.set(op.fineKey, mfDocs[i]));
  await Fine.insertMany(mfDocs, { session });
  stat.fines = mfDocs.length;
  const finePayBulk = plan.ops.filter((o) => o.kind === 'finePay' && !o.later);
  const flushNonLater = async () => {
    for (const op of finePayBulk) {
      const fine = fineDocs.get(op.fineKey);
      if (!fine) throw new Error(`fine ${op.fineKey} was not issued before its payment`);
      const tx = mkTx({ userId: fine.userId, type: 'fine', amount: fine.amount, note: fine.note || 'Fine payment', createdAt: op.at, receivedAt: op.receivedAt });
      txDocs.push(tx);
      fine.paid = true; fine.paidAt = op.at; if (op.receivedAt) fine.receivedAt = op.receivedAt; fine.paymentTransactionId = tx._id;
      bank.delta += fine.amount;
      stat.finesPaid += 1;
    }
    if (finePayBulk.length) {
      await Fine.bulkWrite(finePayBulk.map((op) => { const f = fineDocs.get(op.fineKey); return { updateOne: { filter: { _id: f._id }, update: { $set: { paid: true, paidAt: f.paidAt, ...(f.receivedAt ? { receivedAt: f.receivedAt } : {}), paymentTransactionId: f.paymentTransactionId } } } }; }), { session });
    }
    if (txDocs.length) await Transaction.insertMany(txDocs.splice(0), { session });
    if (bank.delta) { await updateBankBalance(r2(bank.delta), groupId, session); bank.delta = 0; }
  };

  let checkpointDone = false;
  const checkpoint = async () => {
    await flushNonLater();
    const b = await BankBalance.findOne({ groupId }).session(session);
    if (Math.abs(b.balance - plan.target) > 0.005) throw new Error(`Bank balance before the later receipts is ${b.balance}, expected ${plan.target}`);
    checkpointDone = true;
  };

  const tStart = Date.now();
  let opN = 0;
  for (const op of plan.ops) {
    if (process.env.SEED_TIMING && opN % 25 === 0) console.log(`   ... op ${opN}/${plan.ops.length} at ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
    opN += 1;
    if (op.later && !checkpointDone) await checkpoint();

    if (op.kind === 'adminFund') {
      const [c] = await Contribution.create([{ groupId, userId: recordedBy, contributionTypeId: adminType._id, typeName: adminType.name, amount: op.amount, fundId: adminFund._id, fundName: adminFund.name, affectsMainBalance: false, overrodeDefault: false, countsTowardInterestObligation: false, note: 'Opening amount carried from the previous cycle', recordedBy, date: op.at, createdAt: op.at }], { session });
      const tx = await logTransaction({ userId: recordedBy, type: 'fund_credit', amount: op.amount, referenceId: c._id, note: 'Admin Fund opening amount (paid in the previous cycle)', groupId, createdAt: op.at }, session);
      c.transactionId = tx._id; await c.save({ session });
      await updateFundBalance(adminFund._id, op.amount, session);

    } else if (op.kind === 'saving' || op.kind === 'meetingFine' || (op.kind === 'finePay' && !op.later)) {
      // written in bulk above
    } else if (op.kind === 'disburse') {
      const loan = await disburseScheduledLoan({ groupScope, groupId, userId: uid(op.member), amount: op.amount, durationMonths: op.termMonths, interestRate: settingsDoc.interestRate, settings: settingsDoc, createdAt: op.at, retainedAmount: op.kept, recordedBy, session });
      loans.set(op.member, loan); stat.loans += 1;

    } else if (op.kind === 'instPay') {
      const loan = loans.get(op.member);
      if (!loan) throw new Error(`${op.member}: payment with no loan`);
      await applyInstalmentPayment({ loan, op, userId: uid(op.member), groupId, groupScope, recordedBy, session, deps: { logTransaction, updateBankBalance: async (amt) => { bank.delta += amt; }, spendCredit, RETAINED } });
      stat.instPay += 1;

    } else if (op.kind === 'review') {
      await applyReview({ op, plan, loans, fineDocs, reviewByYm, uid, groupId, groupScope, recordedBy, cycle, session, stat, models: { Fine, PenaltyReview }, P, applyArrearsAddOn, cycleEnd });

    } else if (op.kind === 'finePay') {
      const fine = fineDocs.get(op.fineKey);
      if (!fine) throw new Error(`fine ${op.fineKey} was not issued before its payment`);
      fine.paid = true; fine.paidAt = op.at; if (op.receivedAt) fine.receivedAt = op.receivedAt;
      const tx = await logTransaction({ userId: fine.userId, type: 'fine', amount: fine.amount, note: fine.note || 'Fine payment', groupId, createdAt: op.at, receivedAt: op.receivedAt }, session);
      fine.paymentTransactionId = tx._id;
      await fine.save({ session });
      bank.delta += fine.amount;
      stat.finesPaid += 1;

    } else if (op.kind === 'credit') {
      const tx = await logTransaction({ userId: uid(op.member), type: 'member_credit', amount: op.amount, note: op.note, groupId, createdAt: op.at, receivedAt: op.receivedAt }, session);
      await addCreditRow({ groupId, userId: uid(op.member), amount: op.amount, kind: op.creditKind, purpose: op.purpose, forMonth: op.forMonth, transactionId: tx._id, receivedAt: op.receivedAt, note: op.note, recordedBy, createdAt: op.at }, session);
      bank.delta += op.amount;
      stat.credits += 1;
    }
  }
  if (!checkpointDone) await checkpoint();
  if (bank.delta) { await updateBankBalance(r2(bank.delta), groupId, session); bank.delta = 0; }
  void MemberCredit; void spent;

  // fines the sheet shows paid but nothing paid (none expected) are reported by the compare script
  const lines = [
    `members: ${fx.members.length} (${created} profiles created, ${fx.members.length - created} existing logins reused)`,
    `savings ${stat.savings}, loans ${stat.loans}, instalment payments ${stat.instPay}, fines ${stat.fines + (stat.reviewFines || 0)} issued / ${stat.finesPaid} paid`,
    `reviews applied ${stat.reviews}, arrears add-ons ${stat.addons}, credit rows ${stat.credits}`,
    `opening balance posted: ${money(opening)}`,
  ];
  return { lines };
}

// Mirrors paymentController.repayment for a scheduled loan, with controlled dates.
async function applyInstalmentPayment({ loan, op, userId, groupId, groupScope, recordedBy, session, deps }) {
  const { applyPayment } = require('../utils/strategies/loanAccrual/scheduledCommon');
  const { round2 } = require('../utils/memberCredit');
  const total = op.amount;
  const retained = op.retained || 0;
  const cash = round2(total - retained);
  const updates = applyPayment(loan, total);
  if (!updates.length) throw new Error(`${op.member}: nothing left to pay on the loan for K${total} on ${op.ym}`);
  const applied = round2(updates.reduce((s, u) => s + u.paymentApplied, 0));
  if (Math.abs(applied - total) > 0.005) throw new Error(`${op.member}: K${total} exceeds what the loan still owes (applied K${applied})`);
  let keptLeft = retained;
  const shares = updates.map((u) => { const k = round2(Math.min(keptLeft, u.paymentApplied)); keptLeft = round2(keptLeft - k); return k; });
  updates.forEach((u, i) => {
    const inst = loan.installments[u.index];
    inst.paidAmount = u.newPaidAmount;
    inst.payments.push({ amount: u.paymentApplied, ...(cash > 0 && op.receivedAt ? { receivedAt: op.receivedAt } : {}), ...(shares[i] ? { creditAmount: shares[i] } : {}), recordedAt: op.at });
    if (u.willBePaid) { inst.paid = true; inst.paymentDate = op.at; }
  });
  if (loan.installments.every((i) => i.paid)) loan.fullyPaid = true;
  await loan.save({ session });
  await deps.updateBankBalance(cash, groupId, session);
  const tx = await deps.logTransaction({ userId, type: 'loan_payment', amount: total, note: `Payment for ${updates.length} installment(s)`, referenceId: loan._id, groupId, createdAt: op.at, receivedAt: cash > 0 ? op.receivedAt : undefined }, session);
  for (let i = 0; i < updates.length; i++) {
    if (shares[i]) await deps.spendCredit({ retainedLoanId: loan._id, groupScope, groupId, userId, amount: shares[i], kind: 'applied_loan', sourceType: 'loan', sourceId: loan._id, installmentMonth: loan.installments[updates[i].index].month, transactionId: tx._id, recordedBy, session });
  }
  if (retained > 0) await deps.logTransaction({ userId, type: 'credit_applied', amount: -retained, referenceId: loan._id, note: `K${retained} paid from money kept in the bank.`, groupId, createdAt: op.at }, session);
}

async function applyReview({ op, plan, loans, fineDocs, reviewByYm, uid, groupId, groupScope, recordedBy, cycle, session, stat, models, P, applyArrearsAddOn }) {
  const { Fine, PenaltyReview } = models;
  const meetingText = new Date(`${op.meetingYmd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const lines = [];
  for (const l of op.lines) {
    const line = {
      memberId: uid(l.member), username: l.member, kind: l.kind, loanId: null, installmentMonth: l.installmentMonth ?? null,
      basis: l.basis || {}, proposedAmount: l.amount, decision: 'approved', finalAmount: l.amount, decidedBy: recordedBy, decidedAt: op.at,
    };
    if (l.loanMember) line.loanId = loans.get(l.loanMember)._id;
    if (l.type === 'addon') {
      const loan = loans.get(l.loanMember);
      const inst = loan.installments.find((i) => i.month === l.installmentMonth);
      applyArrearsAddOn(inst, l.amount);
      await loan.save({ session });
      line.appliedTo = { loanId: loan._id, installmentMonth: inst.month };
      stat.addons += 1;
    } else {
      const [fine] = await Fine.create([{
        groupId, userId: uid(l.member), username: l.member, amount: l.amount,
        note: `Penalty review, ${meetingText} meeting: ${KIND_TEXT[l.kind]}`, issuedBy: recordedBy, issuedAt: op.at,
        loanId: line.loanId, installmentMonth: line.installmentMonth, cycleNumber: cycle.cycleNumber, cycleEndDate: cycle.endDate,
      }], { session });
      fineDocs.set(l.fineKey, fine);
      line.fineId = fine._id;
      stat.reviewFines = (stat.reviewFines || 0) + 1;
    }
    lines.push(line);
  }
  const [rev] = await PenaltyReview.create([{
    groupId, cycleNumber: cycle.cycleNumber, meetingDate: P.lusakaInstant(op.meetingYmd, '00:00'), status: 'applied', lines,
    createdBy: recordedBy, appliedBy: recordedBy, appliedAt: op.at,
  }], { session });
  reviewByYm.set(op.ym, rev); stat.reviews += 1;
}

if (require.main === module) {
  main().catch((err) => { console.error('\n❌', err.message, '\n'); process.exit(1); });
}

module.exports = { matchMembers, baseSettings };
