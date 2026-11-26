// "When did the money arrive?" helpers. The backend reads a time with no offset as
// Africa/Lusaka (UTC+2) wall time whatever the server or device timezone, so the
// default and the limits here are also computed in Lusaka time, not the device's.
//
// The field value is "YYYY-MM-DDTHH:mm" (complete), "YYYY-MM-DDT" (day chosen, time
// still to be entered) or "" (skipped). Only a complete value is ever sent.

const LUSAKA = 'Africa/Lusaka';
const COMPLETE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

// Current Lusaka wall time as "YYYY-MM-DDTHH:mm".
export function nowLusakaInput(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: LUSAKA, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
}

export const lusakaToday = (now = new Date()) => nowLusakaInput(now).slice(0, 10);

// Stored ISO instant -> field value in Lusaka time ('' when absent).
export function isoToLusakaInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : nowLusakaInput(d);
}

export const isCompleteReceivedAt = (value) => COMPLETE.test(value || '');

// Payload fragment: sent only when complete, so a skipped or half-filled field leaves
// receivedAt unset.
export function receivedAtPayload(value) {
  return isCompleteReceivedAt(value) ? { receivedAt: value } : {};
}

// Default for an entry dated `entryDate` ("YYYY-MM-DD"). Dated today: now, unless the
// officer has already entered a time on that day. Backdated: never claim "now" — the
// arrival day is that date and the time is left blank for the officer. No date yet:
// leave the value alone.
export function defaultReceivedAtForDate(entryDate, current = '', now = new Date()) {
  if (!entryDate) return current;
  if ((current || '').slice(0, 10) === entryDate) return current;
  return entryDate === lusakaToday(now) ? nowLusakaInput(now) : `${entryDate}T`;
}

// A day without a time is neither complete nor skipped: block it with this message.
export const RECEIVED_AT_INCOMPLETE_MESSAGE = 'Add the time the money arrived, or clear that field.';
export const receivedAtIncomplete = (value) => !!value && !isCompleteReceivedAt(value);
