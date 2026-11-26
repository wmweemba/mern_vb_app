# Plan: payment write safety

**Status:** written 2026-11-25 (Opus). Built by Sonnet on `claude/kamesha-phase-ab-8f9a1a`, before Phases A and B merge.
**Why:** found while checking the Kamesha Phase B forms. All of it predates that work, and Phase C (penalties) depends on these paths.

## 1. Savings edits (`savingsController.updateSaving`)

Confirmed on a local test database: a loan officer's request with `{ archived: true, groupId: <other group> }` returned 200 and moved the saving to another group.

- Accept only `amount`, `month`, `date`, `receivedAt` (and `username` only if it is the current member's name). Ignore nothing silently: any other field is a 400, except `notes`, which the form sends and the model does not store (ignored, as today).
- A different member is a 400: "Reverse this entry and record it for the right member." The transaction stays with the original member, so moving only the saving breaks the records.
- `amount` and `month` must be valid numbers (amount > 0; month a whole number, 1 or more). `date`: if the day changed, apply the same role rule and `resolveEntryDate` as `createSaving`; if unchanged, keep the stored date.
- Refuse a cancelled or archived saving (400).
- One `session.withTransaction`: load, change, `updateBankBalance` and adjustment `Transaction` together. Respond only after commit.
- Recalculate `interestEarned` and `fine` only when the amount or month really changed, with the formula unchanged.

## 2. Atomic writes

- `createSaving`, `payFine`, `payout`: one `session.withTransaction` each, passing the session to `updateBankBalance`, `logTransaction` and every save. Response after commit. Validation and lookups return the same status codes as today.
- `payFine`: re-read the fine inside the transaction; refuse paid and cancelled fines.
- `getUnpaidFines` and `getTotalFines` leave out cancelled fines (a voided fine is listed as payable today).
- `voidFine`, `deleteFine`, `reverseInstallmentPayment`: respond after commit, not inside the callback.
- `payout`: validate the amount (> 0) and that `userId` is a member of this group. Check what the form sends first (`username`), and keep the working shape.

## 3. Reversing a part-paid instalment

`reverseInstallmentPayment` currently needs `paid === true`.

- Allow `paid === true` or `paidAmount > 0`. A part-paid reversal takes back exactly `paidAmount`; the `|| installment.total` fallback stays for `paid` rows only.
- Clears `paidAmount`, `paid`, `paymentDate`, `payments`. One negative `loan_payment` transaction for the amount, as today. `fullyPaid` becomes false.
- Refuse archived loans, and revolving loans (they have their own route). Use 404 and 400 in place of a blanket 500.
- An automatic partial-payment fine on that instalment is not voided here: return `linkedFines` (count of live fines with this `loanId` and `installmentMonth`) and show "a fine is linked to this payment; void it separately if needed".
- UI: show the reverse control for part-paid instalments and confirm the exact amount first (UI_SPEC §6.18).

## 4. Forms

- `EditSavingsForm`: follow `UI_SPEC.md` (it has blue and grey buttons, no labels and a second heading). Member is read-only. Show errors beside the buttons.
- `AddSavingsForm`: a day with no time blocks with the same message as the edit form; show errors where they can be seen without scrolling. Same rule in the payment modal for loan and fine payments.
- A loan officer cannot record any saving: the form always sends `date` and the server refuses it from that role. For a loan officer, hide Date and send none.
- `ManagePaymentModal`: limit its height to the screen and scroll inside. Reset its "arrived" value only when opened or after a success.

## 5. Tests

Cover each refusal, the cross-group attempt, rollback when the balance update or transaction log fails (savings, fine, payout), double payment of one fine, paying a cancelled fine, part-paid reversal (balance, transaction, payments cleared, refused when archived), and the loan officer form payload. Then the full Verification Loop.

## 6. William's decisions (2026-11-25)

- **Treasurers may record savings.** Built.
- **First-month minimum:** left as is, so live groups do not change.
- **Savings notes are stored** (up to 1,000 characters) and shown on the entry. Built. Notes typed before this were never saved and cannot be recovered.
- **Overpayments** become member credit: `docs/plan_member_credit.md`.
- **`PUT /loans/repay` removed.** Built.

## 7. Found in review, also built

- Editing a loan with a part-paid instalment rebuilt its schedule and dropped the payment. Now refused.

## 8. Still open

- `createLoan` and `updateLoan` do not run in a transaction. Fix before Phase D issues loans in bulk.
- The old `payout` lowered the bank balance, then failed because the form sends no `userId`. Check production for groups this affected.
- Backend tests fail intermittently, a different test each time, on `main` as well as this branch. Not reproduced in isolation; cause unknown.
