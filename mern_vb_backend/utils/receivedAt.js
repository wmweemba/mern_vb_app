// "When did the money arrive?" (docs/plan_kamesha_demo.md Phase B).
//
// Entered times are wall-clock times in Africa/Lusaka (UTC+2, no DST) whatever the
// server or device timezone. A string with no offset ("2026-11-14T05:24") is read as
// Lusaka time; a string with an explicit offset or "Z" is honoured as that instant.
// Absent input returns undefined so receivedAt stays unset (readers fall back to
// date/createdAt). receivedAt is informational for penalty bands only: it never
// changes cycle or month assignment.

const LUSAKA_OFFSET = '+02:00';
const FUTURE_SKEW_MS = 60 * 1000; // tolerate small client clock drift

const NAIVE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?)?$/;
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

function fail(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function parseReceivedAt(input, now = new Date()) {
  if (input === undefined || input === null || input === '') return undefined;

  let date;
  if (input instanceof Date) {
    date = input;
  } else if (typeof input === 'string') {
    const s = input.trim();
    const m = NAIVE.exec(s);
    if (m) {
      const [, y, mo, d, h = '00', mi = '00', sec = '00'] = m;
      // Reject impossible calendar values (e.g. 2026-02-30) instead of letting Date roll over.
      const probe = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec));
      if (probe.getUTCFullYear() !== +y || probe.getUTCMonth() !== +mo - 1 || probe.getUTCDate() !== +d
        || probe.getUTCHours() !== +h || probe.getUTCMinutes() !== +mi) {
        throw fail('Invalid received date/time');
      }
      date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}${LUSAKA_OFFSET}`);
    } else if (WITH_OFFSET.test(s)) {
      date = new Date(s);
    } else {
      throw fail('Invalid received date/time');
    }
  } else {
    throw fail('Invalid received date/time');
  }

  if (Number.isNaN(date.getTime())) throw fail('Invalid received date/time');
  if (date.getTime() > now.getTime() + FUTURE_SKEW_MS) throw fail('Received time cannot be in the future');
  return date;
}

module.exports = { parseReceivedAt, LUSAKA_OFFSET };
