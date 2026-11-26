# Plan: atomic loans, and member credit

**Status:** 2026-11-25 (Opus). William's answers are in section 2. Built by Sonnet on `claude/kamesha-phase-ab-8f9a1a`, reviewed by Opus before merge.
**Why:** a payment above what a member owes credits the bank with all of it, but nothing records that the extra belongs to the member. Members also save ahead ("future savings"). Both are deductions from Kamesha's pot.

## 1. Part A: loan writes are all-or-nothing

- `createLoan` (scheduled, revolving new, revolving top-up) and `updateLoan`: one `session.withTransaction` each. Build the document inside the callback (a retry must start clean), re-read the open revolving loan and the member's savings inside it, respond after commit. Same status codes, response shapes and role rules.
- `updateLoan`: malformed id is a 404; refuse archived loans (400); `amount`, `durationMonths` and `interestRate` must be valid numbers above 0 when sent (interest rate may be 0). Keep numeric and string inputs comparing equal, so an unchanged value is not treated as a change. No other behaviour change.
- Link each disbursement transaction to its revolving entry with `transactionId` (`payments-corrections.md` note 8).
- Tests: rollback when the save, log or balance step fails, for each path; two simultaneous first revolving loans must not leave two open loans.

## 2. William's answers

1. A new cycle starts at zero. Unused credit is **paid out** at cycle end. Members may save ahead at any point from month 1 to 6; the loan officer or treasurer enters it as future savings.
2. Credit earns **no interest** until it is marked as a saving for a specific month.
3. Credit **clears fines and penalties first**, then overdue instalments, before it becomes a saving or a loan payment.
4. **Admin, treasurer and loan officer** record, apply and refund credit (admin added 2026-11-25: the treasurer usually signs the group up and is its admin).
5. **Late-fee waivers** (penalty review, Phase C): admin, treasurer or loan officer.

## 3. Part B: the ledger

Model `MemberCredit`, append-only: `groupId`, `userId`, `amount` (signed), `kind`, `purpose` ('general' | 'future_savings'), `forMonth` (optional), `sourceType`/`sourceId` (saving, loan, fine), `installmentMonth`, `transactionId`, `receivedAt`, `note`, `recordedBy`, `reversalOf`, `cycleNumber`, `cycleEndDate`, `archived`, `createdAt`.

Kinds: `overpayment` (+), `deposit` (+), `applied_saving`, `applied_loan`, `applied_fine`, `refund` (all −), `reversal` (either sign). Balance = sum of the member's unarchived rows. Every spend re-reads the sum **and** writes a per-member guard document (or bumps a version on `GroupMember`) inside the transaction, so two simultaneous spends conflict and the balance can never go below zero. Money to 2 decimals.

### Bank and transactions

Two new `Transaction` types, added to the enum and as explicit cases in `balanceEffect()` in **every** audit script that has one:

| Event | Transactions | Bank |
|---|---|---|
| Overpayment of 400 on 2,400 owed (2,800 received) | `loan_payment` +2,400, `member_credit` +400 | +2,800 |
| Future savings 1,000 left early | `member_credit` +1,000 | +1,000 |
| Saving of 1,000 from 400 credit + 600 cash | `saving` +1,000, `credit_applied` −400 | +600 |
| Loan payment or fine part-funded by credit | `loan_payment` / `fine` at the full amount, `credit_applied` −credit | +cash only |
| Refund 400 | `member_credit` −400 | −400 |

Both types' effect is their signed amount. So savings, loan and fine totals stay true, and cash nets out. Check every consumer that sums transactions or lists type labels (reports, cycle collections, interest obligation, exports, dashboard, transaction page filter) and make each one correct for both types.

### Rules

- **Overpayment:** a loan payment above the total outstanding on that loan is refused with 409 and `{ excess }` unless `keepExcessAsCredit: true`. Any officer recording the payment may confirm it. Revolving loans already refuse an overpayment or not: check, and give them the same rule.
- **Fines first:** applying credit to a saving is refused while the member has an unpaid, uncancelled, unarchived fine, or an instalment past due (scheduled loans: unpaid and `createdAt + month` months is past). Applying to a loan is refused only while a fine is unpaid. The error names what to clear. Credit may part-fund a fine with cash for the rest; the fine is then paid in full, never in part. Refunds are refused while a fine is unpaid.
- **Interest:** none on credit. A saving made from credit earns interest exactly as any saving for that month.
- **Arrival time:** the applied record's `receivedAt` is the cash portion's. The credit rows keep their own.
- **Reversals** restore credit in the same transaction: saving reversal, fine void or delete, instalment reversal (record the credit-funded part on each `payments[]` row). A reversal moves the bank by the **cash part only**, and writes `credit_applied` + the credit back. Reversing a deposit or overpayment row is refused if it would make the balance negative. Reversing an instalment does not undo an overpayment row: say so in the response and screen.
- **Savings edits:** changing the amount of a credit-funded saving is refused (reverse and re-enter).
- **Cycle end:** `beginNewCycle` refuses (409, listing members and amounts) while any credit is above zero: pay it out first. Archive credit rows with the cycle. Groups without credit see no change.
- Roles: deposit, apply, refund and credit reversals need `admin`, `treasurer` or `loan_officer` (one shared constant). Members read only their own credit. Scope fails closed.

### Screens (UI_SPEC.md)

- Record Savings, Loan Payment and Fine Payment: when the member has credit and the officer may apply it, show "Credit available K400", an amount to use, and "K400 from credit + K600 received". Nothing appears otherwise.
- Overpayment: on 409, "K400 more than is owed. Keep it as credit?" with Keep and Go back. Nothing is recorded until confirmed.
- Operations: "Future Savings" (deposit) and "Pay Out Credit".
- Member's page: credit balance and history. Member credit report with Excel and PDF from `lib/export.js`.

## 4. Tests

Every table row, checking bank, transactions, credit and the audit total together; every refusal; rollback at each step; simultaneous double spend; each reversal; cycle end; role and group scope; unchanged behaviour with no credit. A test must run the audit's own `balanceEffect` over a mixed history and match the bank.

## 5. Not here

- Loans left in the bank with only interest paid (Kamesha O3). In Phase D this can be a disbursement followed by a no-cash credit of purpose `retained_loan`; do not build it now, but do not block it.
- The threshold page showing credit as a labelled line (Phase D).
