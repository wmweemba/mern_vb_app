// Validation + application of the Kamesha-demo rule settings (docs/plan_kamesha_demo.md
// Phase A): policies.{forcedBorrowing,savingsInterest,arrearsInterest},
// thresholdRoundingStep, loanTermByAmount, penaltyRules. Shared by the group
// settings PUT and the super-admin PATCH. Settings only — nothing consumes them yet.

const POLICY_ENUMS = {
  forcedBorrowing: ['none', 'threshold'],
  savingsInterest: ['flat_once', 'time_weighted'],
  arrearsInterest: ['schedule', 'previous_balance'],
};
// Changing these restates existing arithmetic mid-cycle, so they follow the same
// "cycle boundary only" lock as the template switch (groupSettingsController.updateGroupTemplate).
const LOCKED_WHEN_ACTIVE = ['savingsInterest', 'arrearsInterest'];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const bad = (message) => ({ error: message });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNil = (v) => v === null || v === undefined || v === '';

function validatePolicies(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return bad('policies must be an object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (!POLICY_ENUMS[k]) return bad(`policies.${k} cannot be changed here (use the template switch for loan-rule policies)`);
    if (!POLICY_ENUMS[k].includes(v)) return bad(`policies.${k} must be one of: ${POLICY_ENUMS[k].join(', ')}`);
    out[k] = v;
  }
  return { value: out };
}

function validateLoanTermByAmount(input) {
  if (!Array.isArray(input)) return bad('loanTermByAmount must be an array');
  const out = [];
  let prev = 0;
  for (let i = 0; i < input.length; i++) {
    const band = input[i] || {};
    const months = band.months;
    if (!Number.isInteger(months) || months < 1 || months > 12) return bad(`loanTermByAmount[${i}].months must be a whole number from 1 to 12`);
    const openEnded = isNil(band.maxAmount);
    if (openEnded) {
      if (i !== input.length - 1) return bad('Only the last loanTermByAmount band may be open-ended (no maxAmount)');
      out.push({ maxAmount: null, months });
      continue;
    }
    if (!isNum(band.maxAmount) || band.maxAmount <= 0) return bad(`loanTermByAmount[${i}].maxAmount must be a number above 0, or empty for the open-ended top band`);
    if (band.maxAmount <= prev) return bad('loanTermByAmount bands must be in ascending order of maxAmount');
    prev = band.maxAmount;
    out.push({ maxAmount: band.maxAmount, months });
  }
  return { value: out };
}

function validatePenaltyRules(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return bad('penaltyRules must be an object');
  const out = {};
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') return bad('penaltyRules.enabled must be true or false');
    out.enabled = input.enabled;
  }
  // null clears a rule (it can then not be enabled until set again).
  if (input.meetingRule !== undefined) {
    if (input.meetingRule === null) {
      out.meetingRule = { weekday: null, nth: null };
    } else {
      const m = input.meetingRule || {};
      if (!Number.isInteger(m.weekday) || m.weekday < 0 || m.weekday > 6) return bad('penaltyRules.meetingRule.weekday must be 0 (Sunday) to 6 (Saturday)');
      if (!Number.isInteger(m.nth) || m.nth < 1 || m.nth > 5) return bad('penaltyRules.meetingRule.nth must be 1 to 5');
      out.meetingRule = { weekday: m.weekday, nth: m.nth };
    }
  }
  if (input.paymentDeadline !== undefined) {
    if (input.paymentDeadline === null) {
      out.paymentDeadline = { daysBeforeMeeting: null, time: null };
    } else {
      const d = input.paymentDeadline || {};
      if (!Number.isInteger(d.daysBeforeMeeting) || d.daysBeforeMeeting < 0 || d.daysBeforeMeeting > 6) return bad('penaltyRules.paymentDeadline.daysBeforeMeeting must be a whole number from 0 to 6');
      if (typeof d.time !== 'string' || !HHMM.test(d.time)) return bad('penaltyRules.paymentDeadline.time must be HH:mm');
      out.paymentDeadline = { daysBeforeMeeting: d.daysBeforeMeeting, time: d.time };
    }
  }
  if (input.nonPaymentCutoff !== undefined) {
    if (input.nonPaymentCutoff === null) {
      out.nonPaymentCutoff = { time: null };
    } else {
      const c = input.nonPaymentCutoff || {};
      if (typeof c.time !== 'string' || !HHMM.test(c.time)) return bad('penaltyRules.nonPaymentCutoff.time must be HH:mm');
      out.nonPaymentCutoff = { time: c.time };
    }
  }
  for (const key of ['latePaymentFee', 'missedSavingsFine', 'endOfScheduleFine']) {
    if (input[key] === undefined) continue;
    if (input[key] === null) { out[key] = null; continue; }
    if (!isNum(input[key]) || input[key] < 0) return bad(`penaltyRules.${key} must be a number, 0 or more`);
    out[key] = input[key];
  }
  if (input.missedInstalmentRate !== undefined) {
    const r = input.missedInstalmentRate;
    if (r === null) {
      out.missedInstalmentRate = null;
    } else {
      if (!isNum(r) || r < 0 || r > 100) return bad('penaltyRules.missedInstalmentRate must be a number from 0 to 100');
      out.missedInstalmentRate = r;
    }
  }
  return { value: out };
}

// Validates body and, if valid and not locked, writes onto the settings document
// (without saving). Returns { error, status } on failure, or {} on success.
// `hasActivity`: the group already has transactions in the open cycle.
function applyRuleSettings(settings, body, { hasActivity = false } = {}) {
  if (body.policies !== undefined) {
    const r = validatePolicies(body.policies);
    if (r.error) return { error: r.error, status: 400 };
    for (const [k, v] of Object.entries(r.value)) {
      const current = settings.policies?.[k] ?? POLICY_ENUMS[k][0];
      if (hasActivity && LOCKED_WHEN_ACTIVE.includes(k) && current !== v) {
        return { error: `Cannot change policies.${k} mid-cycle — this group already has transactions in the current cycle. Change it only at a cycle boundary.`, status: 400 };
      }
    }
    for (const [k, v] of Object.entries(r.value)) settings.set(`policies.${k}`, v);
  }
  if (body.thresholdRoundingStep !== undefined) {
    const v = body.thresholdRoundingStep;
    if (!isNum(v) || v <= 0) return { error: 'thresholdRoundingStep must be a number greater than 0', status: 400 };
    settings.thresholdRoundingStep = v;
  }
  if (body.loanTermByAmount !== undefined) {
    const r = validateLoanTermByAmount(body.loanTermByAmount);
    if (r.error) return { error: r.error, status: 400 };
    settings.loanTermByAmount = r.value;
  }
  if (body.penaltyRules !== undefined) {
    const r = validatePenaltyRules(body.penaltyRules);
    if (r.error) return { error: r.error, status: 400 };
    for (const [k, v] of Object.entries(r.value)) settings.set(`penaltyRules.${k}`, v);
    // Enabling requires every rule to be set: there are no built-in amounts.
    const pr = settings.penaltyRules || {};
    if (pr.enabled) {
      const missing = [];
      if (isNil(pr.meetingRule?.weekday) || isNil(pr.meetingRule?.nth)) missing.push('meetingRule');
      if (isNil(pr.paymentDeadline?.daysBeforeMeeting) || isNil(pr.paymentDeadline?.time)) missing.push('paymentDeadline');
      if (isNil(pr.nonPaymentCutoff?.time)) missing.push('nonPaymentCutoff');
      for (const key of ['latePaymentFee', 'missedSavingsFine', 'missedInstalmentRate', 'endOfScheduleFine']) {
        if (isNil(pr[key])) missing.push(key);
      }
      if (missing.length) return { error: `Penalty rules cannot be enabled until these are set: ${missing.join(', ')}`, status: 400 };
    }
  }
  return {};
}

const RULE_KEYS = ['policies', 'thresholdRoundingStep', 'loanTermByAmount', 'penaltyRules'];

module.exports = { applyRuleSettings, validatePolicies, validateLoanTermByAmount, validatePenaltyRules, RULE_KEYS, LOCKED_WHEN_ACTIVE };
