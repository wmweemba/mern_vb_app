const Cycle = require('../models/Cycle');
const { lusakaYmd, lusakaInstant } = require('./penaltyReview');

// Freezes the parameters/policies a cycle opened with. Deliberately takes the
// whole settings doc (minus Mongo/document bookkeeping fields) rather than a
// hand-picked subset — a new GroupSettings field should be captured in future
// snapshots without this helper needing an edit every time one is added.
function buildSettingsSnapshot(groupSettings) {
  const obj = typeof groupSettings.toObject === 'function' ? groupSettings.toObject() : { ...groupSettings };
  delete obj._id;
  delete obj.__v;
  delete obj.groupId;
  delete obj.createdAt;
  delete obj.updatedAt;
  return obj;
}

function computeCycleEndDate(startDate, cycleLengthMonths) {
  const end = new Date(startDate);
  end.setMonth(end.getMonth() + Number(cycleLengthMonths));
  return end;
}

// Opens a new Cycle document. Caller is responsible for having closed any prior
// open cycle first (the unique partial index on { groupId, status: 'open' }
// guarantees at most one open cycle even if that discipline is ever broken).
async function openCycle({ groupId, cycleNumber, startDate, cycleLengthMonths, settings, session }) {
  const [cycle] = await Cycle.create([{
    groupId,
    cycleNumber,
    startDate,
    endDate: computeCycleEndDate(startDate, cycleLengthMonths),
    status: 'open',
    settingsSnapshot: buildSettingsSnapshot(settings),
  }], { session });
  return cycle;
}

async function getOpenCycle(groupId, session = null) {
  const query = Cycle.findOne({ groupId, status: 'open' });
  if (session) query.session(session);
  return query;
}

// Validates a treasurer-chosen 'YYYY-MM-DD' start day for a new cycle. Returns the
// instant to store (UTC midnight of that day) and the instant the day begins in Lusaka.
function parseCycleStartDate(value, openCycleStart = null, now = new Date()) {
  const fail = (message) => {
    throw Object.assign(new Error(message), { status: 400, body: { error: message } });
  };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail('Start date must be a date in the form YYYY-MM-DD');
  }
  const startDate = new Date(`${value}T00:00:00.000Z`);
  // Date rolls 2026-02-30 over into March rather than rejecting it.
  if (Number.isNaN(startDate.getTime()) || startDate.toISOString().slice(0, 10) !== value) {
    fail(`${value} is not a real calendar date`);
  }
  if (value > lusakaYmd(now)) fail('Start date cannot be in the future');
  if (openCycleStart) {
    const openDay = lusakaYmd(openCycleStart);
    if (value <= openDay) fail(`Start date must be after the current cycle started (${openDay})`);
  }
  return { startDate, dayStart: lusakaInstant(value) };
}

// A start so old that the new cycle has already ended would refuse every entry dated today.
function assertNewCycleNotOver(startDate, cycleLengthMonths, now = new Date()) {
  const endDay = lusakaYmd(computeCycleEndDate(startDate, cycleLengthMonths));
  if (endDay >= lusakaYmd(now)) return;
  const message = `A cycle starting on that date would already have ended (${endDay}). Choose a later start date`;
  throw Object.assign(new Error(message), { status: 400, body: { error: message } });
}

// Restricts a caller-supplied entry date to the currently open cycle's bounds.
// Returns the resolved Date on success; throws a { status, message } error the
// controller can forward as-is otherwise. Groups without a Cycle document yet
// (pre-Phase-5 groups that haven't opened a fresh cycle) are not restricted —
// there is nothing to validate against, so any date is accepted, matching the
// pre-Phase-5 behaviour for savings' existing `date` field.
async function resolveEntryDate(groupId, requestedDate, session = null) {
  if (!requestedDate) return new Date();

  const date = new Date(requestedDate);
  if (Number.isNaN(date.getTime())) {
    throw Object.assign(new Error('Invalid date'), { status: 400 });
  }

  const cycle = await getOpenCycle(groupId, session);
  if (!cycle) return date;

  // Compare calendar days in Lusaka, not instants: a cycle opened mid-morning
  // starts that whole day, while a picked date arrives as midnight.
  const day = lusakaYmd(date);
  const startDay = lusakaYmd(cycle.startDate);
  const endDay = lusakaYmd(cycle.endDate);
  if (day < startDay || day > endDay) {
    throw Object.assign(
      new Error(`Date must fall within the current cycle (${startDay} – ${endDay})`),
      { status: 400 }
    );
  }
  return date;
}

module.exports = { buildSettingsSnapshot, computeCycleEndDate, openCycle, getOpenCycle, resolveEntryDate, parseCycleStartDate, assertNewCycleNotOver };
