# Plan: choose the start date in "Begin New Cycle"

Status: planned 2026-12-31, checked against the code the same day (see "Check findings"), built 2026-12-31 on this branch. Not pushed. Branch `fix/cycle-start-date` holds the same-day fix and this plan; build on it. Self-contained: a new session can execute it from this file.

## Why

Support ticket `6b35efc8548a83f62869eb1a` (Grocery Savings Group, 2026-12-31). The treasurer's new cycle should have started on 1 December. "Begin New Cycle" always starts it at the moment of the click, so a 28 December saving was rejected.

Two separate problems:

1. **Same-day rejection (fixed, ship with this).** `resolveEntryDate` compared instants, so an entry dated on the start day was before a mid-morning start. `utils/cycleHelpers.js` now compares Lusaka calendar days, with two tests in `tests/cycleHelpers.test.js`. All 684 backend tests passed.
2. **No start date choice (this plan).**

The affected group's open cycle (number 2) was moved by hand to 2026-12-01 to 2027-06-01 in production, with a one-off script (since deleted). No data work is left for that group.

## The trap

`beginNewCycle` (`controllers/cycleController.js`) archives **every** unarchived Loan, Saving, Fine, Transaction, Contribution, FundExpense and MemberCredit row. It filters on status, not date. A backdated start does **not** carry entries dated after it into the new cycle.

Decision: **warn and require confirmation**. Do not move entries into the new cycle (bank and fund balances are zeroed at reset, so that means rebuilding opening balances). Do not block outright (the treasurer would have no way forward).

## Rules

- `startDate` is optional, `YYYY-MM-DD`. Omitted: behaviour is exactly as today.
- Reject (400) a malformed or impossible date, a future Lusaka day, or a day on or before the open cycle's Lusaka start day. A group with no `Cycle` document only gets the format and future checks.
- A supplied date is stored as `new Date(`${startDate}T00:00:00.000Z`)`.
- That same instant is the new cycle's `startDate` and the closed cycle's `endDate`. `closedAt` stays the real time of the click. The archive stamp `cycleEndDate` also takes the chosen date.
- New `endDate` = `computeCycleEndDate(startDate, cycleLengthMonths)`, unchanged.
- The `cycle_reset` Transaction keeps its real `createdAt`.
- "Later entries" = unarchived `Transaction` rows for the group, type not `cycle_reset`, with `createdAt` on or after the chosen Lusaka day. Entry dates are already passed into `Transaction.createdAt` for backdated records. Check this for payments, fines, fund expenses and member credit while building; where a record's own date can differ from its Transaction's, include that record's date too.
- If later entries exist and `confirmLaterEntries !== true`, respond 409 and change nothing. Run the check inside the reset's existing session.
- The member credit block (`assertNoCreditOutstanding`) is unchanged.

## Check findings (2026-12-31, Opus, before build)

The plan holds. These points settle what it left open:

1. **Unpaid fines have no Transaction.** `paymentController.fine`, the partial-payment fine and the penalty review only create a `Fine`. A fine issued after the chosen date would be archived with no warning. Count unarchived, uncancelled, unpaid fines with `issuedAt` on or after the chosen Lusaka day, as type `unpaid_fine`. Paid fines are already counted through their payment Transaction.
2. **An edited saving can differ from its Transaction.** `updateSaving` moves `Saving.date` but not `Transaction.createdAt`. Also count unarchived, uncancelled savings dated on or after the chosen day whose id is not the `referenceId` of a `saving` Transaction already counted (type `saving`, no double count).
3. Loans, contributions, fund expenses, repayments and member credit: the Transaction date matches or is the only date. Nothing extra to count. Month-end interest accruals are calculated, not entered by a person, so they are not listed.
4. **Day boundary.** The chosen day starts at `lusakaInstant(startDate)` (22:00 UTC the evening before), not at the stored `T00:00:00.000Z` start.
5. The generic error branch in `beginNewCycle` puts the message in `details`. The new 400s and the later-entries 409 must put it in `error`.
6. The modal always sends a date (today by default), so a reset on the day of the last meeting lists that day's entries and asks for the tick. This is intended.
7. If the POST returns 409 with `laterEntries` (something was recorded after the preview), the modal shows the new list, clears the tick and returns to step 1.
8. The modal never clears `isProcessing` after a success, so its Close button does nothing. Fix it with the reset on close.

9. Added after review: a start date is refused (400) when the new cycle would already have ended, and a saving whose date and amount were both edited is listed at its full amount.

## Build units

| Unit | Model | Risk | Owns | Status |
|---|---|---|---|---|
| U1 backend + API tests | sonnet | high (money, archive) | `utils/cycleHelpers.js`, `controllers/cycleController.js`, `routes/cycle.js`, `tests/cycleHelpers.test.js`, `tests/cycleStartDate.test.js` | done |
| U2 modal + frontend tests | sonnet | low | `components/ui/BeginNewCycleModal.jsx`, `src/__tests__/BeginNewCycleModal.test.js` | done |
| U3 changelog | orchestrator (one edit) | low | `CHANGELOG.md` | done |

After U2: browser walkthrough (e2e-tester, sonnet) and branch review (reviewer, opus).

## Backend

- Put date parsing and validation in `utils/cycleHelpers.js`; reuse `lusakaYmd` (already imported from `utils/penaltyReview.js`).
- `GET /api/cycle/begin-new-cycle/preview?startDate=` in `routes/cycle.js` (same middleware chain as the POST, static route first). Same role check as `beginNewCycle`. Uses `req.groupScope` and must fail closed without it. Returns `{ startDate, endDate, laterEntries: [{ type, count, total }] }`.
- `POST /api/cycle/begin-new-cycle` accepts `{ startDate, confirmLaterEntries }`. Return the human message in `error` (the modal reads `error`, not `details`). Keep the credit-holder 409 response shape; give the later-entries 409 its own `laterEntries` key.

## Frontend

`components/ui/BeginNewCycleModal.jsx` is the only modal; `AppShell.jsx`, `Dashboard.jsx` and `OperationsPage.jsx` all mount it. Follow `UI_SPEC.md`.

- Step 1 gets a "New cycle start date" input: `type="date"`, default and `max` = `lusakaToday()` from `lib/receivedAt.js`, with the same input classes as the other forms.
- Show the resulting cycle dates from the preview.
- If `laterEntries` is not empty, list them and require a checkbox: "These stay in the old cycle. I will not enter them again." The button stays disabled until it is ticked.
- Reset the date and checkbox when the modal closes.
- Add one line saying penalty review counts months from this date, so a backdated start can propose missed-savings fines for earlier months.

## Tests

New API tests (copy the setup used around `tests/memberCredit.test.js:577`, which already posts to `begin-new-cycle`):

1. No `startDate`: unchanged result.
2. Valid past date: new cycle start and end, closed cycle end, and archived `cycleEndDate` are correct.
3. Future date, date on or before the current start, `2026-02-30`, junk: 400, nothing changed.
4. Later entries without confirmation: 409, nothing archived, balances untouched.
5. Same with confirmation: succeeds, entries archived under the old cycle.
6. Preview totals match; member role gets 403; another group's entries are not counted.
7. After a backdated reset, a saving dated on the start day and one dated after it are accepted; one dated the day before is rejected.

Frontend: the checkbox gates the button when later entries exist, and the chosen date is sent.

## Verify before any push (push to main deploys production)

1. `cd mern_vb_backend && pnpm test` and `cd mern-vb-frontend && pnpm test`. If a suite fails only in the parallel run, rerun it alone. Do not pipe a full `-i` run through `grep`: one hung for over two hours on 2026-12-31 with no output.
2. `node scripts/auditBankBalance.js --all` against the dev database (cycle reset touches balances).
3. `console.log` sweep and hardcoded-value check (project `CLAUDE.md`).
4. Browser walkthrough with a throwaway `ZZZ_TEST` login (`.claude/rules/test-accounts.md`) at desktop and 375px, including the later-entries path. Delete the test group afterwards.
5. Add a `CHANGELOG.md` entry covering both fixes.

Do not push without William's go-ahead.

## Out of scope

- Editing the start date of an already open cycle.
- Moving entries between cycles.
