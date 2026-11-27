// What POST /loans reads, built from the Add Loan form. Blank fields are left out so the
// server applies the group's own value (a blank rate sent as '' would be read as 0%).

// Only these roles may set a start date; the server refuses a `createdAt` from others.
export const BACKDATE_ROLES = ['admin', 'treasurer'];

// Today as the date input writes it, in the device's own time zone.
export function todayInput(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function buildLoanPayload({ form, kept, isRevolving, role, today = todayInput() }) {
  const payload = { username: form.username, amount: form.amount };
  // Today is not backdating: leaving it out keeps the real time of day on the loan.
  if (BACKDATE_ROLES.includes(role) && form.startDate && form.startDate !== today) {
    payload.createdAt = form.startDate;
  }
  if (form.notes) payload.notes = form.notes;
  if (isRevolving) return payload;
  if (String(form.interestRate).trim() !== '') payload.interestRate = Number(form.interestRate);
  if (form.duration !== '') payload.duration = form.duration;
  if (Number(kept) > 0) payload.retainedAmount = Number(kept);
  return payload;
}
