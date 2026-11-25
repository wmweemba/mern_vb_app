// "When did the money arrive?" helpers. The backend reads a time with no offset as
// Africa/Lusaka (UTC+2) wall time whatever the server or device timezone, so the
// default and the `max` here are also computed in Lusaka time, not the device's.

const LUSAKA = 'Africa/Lusaka';

// Current Lusaka wall time as a datetime-local value: "YYYY-MM-DDTHH:mm".
export function nowLusakaInput(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: LUSAKA, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
}

// Value to send: the picker's string as-is (no offset, so the server reads it as
// Lusaka time). Empty means "not provided" and is omitted from the payload.
export function receivedAtPayload(value) {
  return value ? { receivedAt: value } : {};
}
