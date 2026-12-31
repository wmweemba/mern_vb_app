const mongoose = require('mongoose');
const { getAuth } = require('@clerk/express');
const Group = require('../models/Group');
const GroupMember = require('../models/GroupMember');
const GroupSettings = require('../models/GroupSettings');
const GroupTemplate = require('../models/GroupTemplate');
const BankBalance = require('../models/BankBalance');
const { ensureFund, SOCIAL_FUND_KEY, APP_SUBSCRIPTION_KEY } = require('./fundController');
const ContributionType = require('../models/ContributionType');
const { openCycle } = require('../utils/cycleHelpers');
const { normaliseRef } = require('../utils/signupRef');
const { notifyNewGroup } = require('../utils/notifyNewGroup');
const { sendServerError } = require('../utils/sendServerError');

exports.createGroup = async (req, res) => {
  const { userId: clerkUserId } = getAuth(req);
  const {
    groupName, treasurerName, phone,
    meetingDay, cycleStartDate, cycleLengthMonths,
    interestRate, interestMethod, loanLimitMultiplier,
    lateFineAmount, lateFineType = 'fixed',
    partialPaymentFineAmount,
    templateKey = 'village_bank',
    signupRef,
  } = req.body;

  const ref = normaliseRef(signupRef);

  if (!groupName || !treasurerName) {
    return res.status(400).json({ error: 'groupName and treasurerName are required' });
  }

  const slug = groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

  // Check if user already has a group
  const existingMember = await GroupMember.findOne({ clerkUserId, active: true });
  if (existingMember) {
    return res.status(409).json({ error: 'You are already in a group' });
  }

  // Fallback if the template catalogue hasn't been seeded (e.g. a fresh test DB) —
  // matches the literals this function hardcoded before templates existed, so
  // createGroup never breaks on a missing GroupTemplate document.
  const FALLBACK_TEMPLATE_DEFAULTS = {
    cycleLengthMonths: 6, interestRate: 10, interestMethod: 'reducing',
    defaultLoanDuration: 4, loanLimitMultiplier: 3, latePenaltyRate: 15,
    overdueFineAmount: 1000, earlyPaymentCharge: 200, partialPaymentFineAmount: 0,
    savingsInterestRate: 10, minimumSavingsMonth1: 3000, minimumSavingsMonthly: 1000,
    maximumSavingsFirst3Months: 5000, savingsShortfallFine: 500,
    profitSharingMethod: 'proportional', interestObligationAmount: 0,
  };
  const FALLBACK_TEMPLATE_POLICIES = {
    loanAccrual: 'scheduled_reducing', arrears: 'none', loanLimit: 'savings_multiple',
    concurrentLoans: 'unlimited', interestObligation: 'none',
    cycleEnd: 'shareout_proportional', exit: 'settle_and_refund',
  };

  const template = await GroupTemplate.findOne({ key: templateKey, active: true });
  if (!template && templateKey !== 'village_bank') {
    // Only 'village_bank' has a hardcoded fallback (it matches this function's
    // pre-template literals). Any other requested template must resolve to a real
    // GroupTemplate document — silently substituting village_bank numbers under the
    // requested label would create a group that doesn't match what the admin picked.
    return res.status(400).json({ error: `Unknown or inactive group template "${templateKey}"` });
  }
  const tplDefaults = template ? template.defaults : FALLBACK_TEMPLATE_DEFAULTS;
  const tplPolicies = template ? template.policies : FALLBACK_TEMPLATE_POLICIES;

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const existingGroup = await Group.findOne({ slug }).session(session);
      if (existingGroup) throw Object.assign(new Error('Group name already taken'), { status: 409 });

      // 15-day free trial
      const trialExpiresAt = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

      const [group] = await Group.create([{
        name: groupName, slug, clerkAdminId: clerkUserId,
        trialExpiresAt,
        isPaid: false,
        signupRef: ref,
      }], { session });

      const [member] = await GroupMember.create([{
        clerkUserId,
        groupId: group._id,
        role: 'admin',
        name: treasurerName,
        phone: phone || null,
        isVerified: true,
      }], { session });

      const [groupSettings] = await GroupSettings.create([{
        groupId: group._id,
        groupName,
        meetingDay: meetingDay || null,
        lateFineType: lateFineType || 'fixed',
        cycleLengthMonths: cycleLengthMonths || tplDefaults.cycleLengthMonths,
        interestRate: interestRate || tplDefaults.interestRate,
        interestMethod: interestMethod || tplDefaults.interestMethod,
        defaultLoanDuration: tplDefaults.defaultLoanDuration,
        loanLimitMultiplier: loanLimitMultiplier || tplDefaults.loanLimitMultiplier,
        latePenaltyRate: tplDefaults.latePenaltyRate,
        overdueFineAmount: lateFineAmount || tplDefaults.overdueFineAmount,
        earlyPaymentCharge: tplDefaults.earlyPaymentCharge,
        savingsInterestRate: tplDefaults.savingsInterestRate,
        minimumSavingsMonth1: tplDefaults.minimumSavingsMonth1,
        minimumSavingsMonthly: tplDefaults.minimumSavingsMonthly,
        maximumSavingsFirst3Months: tplDefaults.maximumSavingsFirst3Months,
        savingsShortfallFine: lateFineAmount || tplDefaults.savingsShortfallFine,
        profitSharingMethod: tplDefaults.profitSharingMethod,
        partialPaymentFineAmount: partialPaymentFineAmount || tplDefaults.partialPaymentFineAmount,
        interestObligationAmount: tplDefaults.interestObligationAmount,
        templateKey: template ? template.key : 'village_bank',
        policies: tplPolicies,
      }], { session });

      await BankBalance.create([{ balance: 0, groupId: group._id }], { session });

      // Named funds. The social fund follows the template's feature flag; the app
      // subscription fund is seeded for EVERY group regardless of template, because
      // paying for Chama360 is a platform fact rather than a group-model variation
      // (P-013). It starts inactive so groups that don't collect for it separately
      // never see an empty pot on their dashboard.
      const socialFund = await ensureFund(group._id, SOCIAL_FUND_KEY, 'Social Fund', { isDefault: true }, session);
      await ensureFund(group._id, APP_SUBSCRIPTION_KEY, 'App Subscription Fund', { active: false, isDefault: true, resetsOnCycle: false }, session);

      const defaultContributionTypes = [
        { groupId: group._id, name: 'Admin Fee',   fundId: null,           affectsMainBalance: true,  isDefault: true, active: true },
        { groupId: group._id, name: 'Social Fund', fundId: socialFund._id, affectsMainBalance: false, isDefault: true, active: true },
      ];
      // Interest quota groups (docs/plan_configurable_group_rules.md Phase 3) need a
      // contribution type for members who service their quota in cash instead of
      // through loan interest — this is the workbook's "Added Interest" column.
      if (tplPolicies.interestObligation === 'per_member_quota') {
        defaultContributionTypes.push({
          groupId: group._id, name: 'Interest Top-Up', fundId: null, affectsMainBalance: true,
          countsTowardInterestObligation: true, isDefault: true, active: true,
        });
      }
      await ContributionType.create(defaultContributionTypes, { session, ordered: true });

      // Cycle 1 opens the moment the group does — the admin's chosen (or default,
      // today's) start date plus the template's cycle length. Every subsequent
      // cycle boundary comes from beginNewCycle, never from this path again.
      const cycle1Start = cycleStartDate ? new Date(cycleStartDate) : new Date();
      await openCycle({
        groupId: group._id,
        cycleNumber: 1,
        startDate: cycle1Start,
        cycleLengthMonths: groupSettings.cycleLengthMonths,
        settings: groupSettings,
        session,
      });

      result = {
        group: { id: group._id, name: groupName, slug },
        member: { id: member._id, name: treasurerName, role: 'admin', groupId: group._id },
      };
    });

    res.status(201).json(result);

    notifyNewGroup({
      groupName,
      treasurerName,
      templateKey: template ? template.key : 'village_bank',
      ref,
    }).catch(err => console.error('[createGroup] notifyNewGroup failed:', err));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    sendServerError(res, err, 'Failed to create group');
  } finally {
    session.endSession();
  }
};
