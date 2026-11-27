# Brief: Kamesha Phase D (threshold, forced loans, loans kept in the bank)

**Status:** brief written 2026-11-27 (Opus) for a Sonnet build. Opus reviews before merge.
**Read first:** `CLAUDE.md`; `.claude/rules/financial-logic.md`, `payments-corrections.md`, `group-rules.md`, `frontend.md`; `docs/plan_kamesha_demo.md` sections 2.1, 2.7, 4 (Phase D) and 8 (O3, O4); `docs/plan_kamesha_threshold.md` section 2; `docs/plan_member_credit.md` sections 3 and 5; `UI_SPEC.md` §6.8, §6.15, §6.18, §9.6.
**Build rules:** work only on your own branch. Do not push, merge or touch `main`. Commit with conventional commits and **no Co-Authored-By lines**. Do not edit `docs/build/lipila-subscription-collection/plan.md`. Keep `tests/setupLoopback.js`.

---

## Part 1: loans kept in the bank (plan 2.7)

A loan can be left, in whole or part, with the group. It is recorded as a normal disbursement plus a ring-fenced member credit tied to that loan. The bank moves by cash only.

### Backend

1. **`MemberCredit.purpose`** gains `'retained_loan'`. A retained row always has `sourceType: 'loan'` and `sourceId` = the loan.
2. **Balances split** (`utils/memberCredit.js`):
   - `getBalance` (general credit) leaves out `retained_loan` rows. Every existing caller keeps its meaning: general credit never includes kept money.
   - New `getRetainedBalance(groupScope, loanId, session)`: sum of unarchived `retained_loan` rows with that `sourceId`.
   - `spendCredit` takes a pool: general (today's behaviour) or `{ retainedLoanId }`. Applied rows from the retained pool carry `purpose: 'retained_loan'` and the loan's `sourceId`. Keep the member lock and the re-read inside the transaction.
   - `restoreApplied` already copies `purpose` and `sourceId`; check a reversed instalment returns kept money to the same loan.
3. **Recording, `createLoan`:** optional `retainedAmount` (number, 0 to `amount`, 2 decimals; absent means 0 and nothing changes). Scheduled loans only: refuse with 400 for a revolving group. Inside the existing transaction, after the `loan` transaction: `member_credit` +retained (`referenceId` = loan) and a credit row `kind: 'deposit'`, `purpose: 'retained_loan'`, `transactionId` linked. `updateBankBalance` by −(amount − retained), once.
   - Extract the scheduled-loan disbursement (build loan, `loan` transaction, retained rows, bank) into one helper that takes a session, so forced loans (Part 2) use exactly the same path.
4. **Paying from kept money, `POST /payment/repayment`:** new optional `retainedAmount`, separate from `creditAmount`. Draws only from that loan's kept balance (400 if above it). Not subject to the fines-first rule. The instalment gets the full amount (cash + credit + kept); `payments[].creditAmount` holds the credit-funded part (general + kept). Transactions: `loan_payment` at the full amount, `credit_applied` −kept (its own row, note "paid from money kept in the bank"). Bank moves by cash only. A payment entirely from kept money (cash 0) is allowed. `receivedAt` is the cash part's, as today. The overpayment check counts the full amount.
5. **Paying out kept money, `POST /member-credit/refund`:** accepts `purpose: 'retained_loan'` and `loanId`. Writes `member_credit` −amount and a `refund` row in that pool. Allowed while fines are unpaid. Refused above the kept balance.
6. **Reversing a credit row:** `POST /member-credit/:id/reverse` refuses (409) a `retained_loan` deposit: "Pay out the kept money, or delete the loan".
7. **`deleteLoan`** on an untouched loan with kept money: in the same transaction, a `reversal` row for the kept deposit and `member_credit` −kept. The bank gets back amount − kept. Refuse (409) if any kept money was already used or paid out.
8. **`updateLoan`:** refuse an amount change while the loan has kept money (400).
9. **Cycle end:** the existing refusal already counts kept money. Its message and `members` list name kept money separately, for example "Patricia Mwale K2,000 kept for loan of K4,000".
10. **Read endpoints:** loan list and member loan responses include `retainedBalance` per loan. `GET /member-credit/me` and the officer balances return kept money as its own field, per loan, not inside the credit balance.

### Frontend

- **Add Loan form:** "Keep in bank" amount (officers only), default 0, with "K6,000 paid out, K4,000 kept" under it.
- **Loan payment** (`ManagePaymentModal`): when the loan has kept money, show "Kept in bank K2,000" and a "From kept money" field, defaulting to the principal still due on the next unpaid instalment, capped at the kept balance. The summary line reads "K2,000 from kept money + K400 received". Nothing appears for loans without kept money.
- **Loans page:** kept balance on the loan card or row. **Member Dashboard:** "Loan money kept in bank" on its own line, never inside "Credit". **Credit drawer and credit report:** label the pool "Kept for loan". Add "Pay out kept money" beside the existing payout.

## Part 2: threshold and forced loans (plan 2.1, Phase D)

### Calculation (`utils/threshold.js`, pure, no database)

- Input: members `[{ userId, name, borrowed }]` (excluded members already removed), pot `P`, rounding step `s`.
- Sort by `borrowed`. For `k` from all members down to 1: `T = (P + sum of the k smallest) / k`; take the first `k` where `T ≥ b_k` and (k = n or `T ≤ b_(k+1)`). `exactT` = that `T`, rounded to 2 decimals for display only.
- `T = ceil(exactT / s) × s`, with a small tolerance so a `T` that is already a whole step does not go up (for example `Math.ceil(exactT / s - 1e-9) * s`).
- Forced loan per member = `max(0, T − borrowed)` to 2 decimals; interest = forced × group interest rate. Return `exactT`, `T`, members, totals, and over-lend = total forced − P.
- 400 for `P ≤ 0`, no members, or `s ≤ 0`.
- **Golden test (must pass exactly):** November 2026, `P = 125,790.13`, `s = 1`, borrowed: Chansa 20,000; Katongo 13,700; Uche 6,000; Idah 50,000; Sampa 15,000; Florence 15,000; Leocrisia 30,000; Veronique 4,000; Patricia Mwale 4,000; William 20,000; Mpanga 60,000; Oliver 20,000; Farai 10,000; Chilala 20,000; Brenda 30,000; Edna 5,000; Naomi 4,000; Theresa 15,000; Patricia Ngandu 50,000; Aimee 4,000. Expect exact 20,099.34, `T` 20,100, 15 members forced, total K125,800, interest K12,580 at 10%, over-lend K9.87. Uche 14,100; Veronique, Patricia Mwale, Naomi and Aimee 16,100 each; Edna 15,100; Farai 10,100; Katongo 6,400; Sampa, Florence and Theresa 5,100; Chansa, William, Oliver and Chilala 100. Also test: `P` large enough that everyone is forced, `T` exactly on a step, step 100, a single member, ties in `borrowed`.

### Model: rewrite `models/Threshold.js`

`groupId`, `cycleNumber`, `status: 'draft' | 'issued'`, `pot`, `noteLines: [{ label, amount }]`, `roundingStep`, `interestRate`, `exactThreshold`, `threshold`, `members: [{ userId, name, borrowed, excluded, forcedAmount, retainedAmount, interest, loanId }]`, `totals { forced, interest, overLend, retained }`, `createdBy`, `updatedAt`, `issuedBy`, `issuedAt`. Unique index on `{ groupId, cycleNumber }`. Old documents (old shape, no `cycleNumber`) are ignored by every new query.

### Endpoints (new `routes/threshold.js`, mounted at `/api/threshold`)

All need `policies.forcedBorrowing === 'threshold'` (otherwise 404 "Forced borrowing is not turned on for this group") and a scheduled-loan group. Roles: `admin`, `treasurer`, `loan_officer` for everything (Theresa is treasurer and runs it at the demo). Use `requireRole([...])` with an **array**, or the router's variadic helper; see group-rules Phase 3 note 7. Every query uses `req.groupScope`.

1. `GET /api/threshold/inputs`: current open cycle, each active member with `borrowed` (sum of `amount` of the member's unarchived loans in this group, all loans including repaid ones), and prefills for the note lines: bank balance (`BankBalance`), retained loans (total kept money across members), future savings (`future_savings` credit), overpayments (other general credit). Also the current draft or issued threshold for this cycle, if any.
2. `POST /api/threshold/preview`: `{ pot, excludedUserIds, noteLines }` returns the calculation. Writes nothing.
3. `PUT /api/threshold`: saves or replaces this cycle's **draft** (`{ pot, excludedUserIds, noteLines, retained: { userId: amount } }`). It recomputes on the server and never trusts client figures. 409 once issued. **Never** compares the pot with the bank balance (O4).
4. `POST /api/threshold/issue`: one `session.withTransaction`:
   - Re-read the draft inside the transaction. 409 if issued already, so a double tap cannot issue twice.
   - Recompute from current borrowing. If any member's `forcedAmount` differs from the draft, refuse with 409 "Borrowing changed since this was saved: review and save again".
   - Cash check: the total cash part (forced − kept) must be ≤ the app's bank balance, otherwise 409 with both figures. This is the only bank comparison.
   - For each forced member, create a loan through the Part 1 helper: `durationMonths: 1`, the group interest rate, `forced: true`, `thresholdId`, and that member's kept amount. **Skip the savings-multiple loan limit** and the term-by-amount table for forced loans.
   - Set `status: 'issued'`, `loanId` on each member, `issuedBy`, `issuedAt`. Respond after the commit.
5. Delete the old `createThreshold`, `getLatestThreshold`, `getThresholdDefaulters`, `exportThresholdDefaulters` and their two routes in `routes/savings.js`. Check nothing in the frontend calls them first.

**`Loan`** gains `forced: { type: Boolean, default: false }` and `thresholdId`. A forced loan can be deleted like any untouched loan; if the threshold is issued, also clear that member's `loanId` in the snapshot and keep `status: 'issued'`. Do not build "un-issue".

### Threshold page (`pages/Thresholds.jsx`, replaces the stub)

- Route visible only to officers in groups with forced borrowing on. A "Threshold" link on the Loans page header for those officers. No sidebar change.
- **Inputs:** "Total available to lend (pot)", typed by the officer, never prefilled from the bank. Note lines, each editable and labelled "for the record": Bank balance, Retained loans, Future savings, Overpayments, plus "Add a line". Prefilled from `/inputs`, and shown as a running sum beside the pot, never forced to equal it.
- **Table:** member, borrowed this cycle, include tick, forced loan, interest, kept in bank (per-member amount input, with a "Keep all" shortcut). Summary cards (§6.4): exact threshold, threshold used, members forced, total forced, total interest, over-lend.
- **Actions:** Save draft, Export (Excel and PDF through `src/lib/export.js`, laid out like Uche's Loan Summary: No., Member, one column per cycle month with that month's loans, Total Loan, Forced loan, Interest Forced Loan, then the footer lines for bank balance, the note lines, balance for forced loans (the pot) and minimum loan amount (`T`)), and **Issue forced loans**. Issuing opens a §6.18 confirmation modal: "Create 15 one-month loans totalling K125,800 (K8,000 kept in bank, K117,800 paid out)?".
- **After issuing:** read-only, with an "Issued" badge (§6.14) and each member's loan linked. Forced loans show a "Forced" badge on the Loans page.
- Use `components/ui/Select.jsx`; no raw `<select>`. Follow UI_SPEC tokens.

## Part 3: tests

Backend (`mern_vb_backend/tests`):
- **Part 1:** every row of the plan 2.7 table, checking bank, transactions, credit and the audit's own `balanceEffect` (import from `scripts/auditBankBalance.js`) against the bank over a mixed history. Kept money refused for fines, savings, another loan and above its balance. General `creditAmount` cannot draw on kept money, and kept money is not in general balances. Instalment reversal returns kept money to the same loan, with the bank moving by cash only. Delete restores only the cash part. Reversing a kept deposit is refused. Amount edit refused. Cycle end refused, naming kept money. Nothing changes when `retainedAmount` is not sent (the existing suites must pass unchanged).
- **Part 2:** the golden test. Preview writes nothing. Save never checks the pot against the bank. Issue creates the right loans with `forced: true`, 1 month, 10%, skips the loan limit, writes transactions and moves the bank by cash only. Issue twice gives 409 and a single set of loans. Borrowing changed gives 409. Cash short gives 409. Rollback: force a failure on the last loan and check nothing was written. 404 when the policy is off. Members get 403. Another group's threshold is invisible.
- Frontend: the threshold calculation display and export row builder (unit tests next to `src/__tests__/memberCredit.test.js`).

## Done means

- `cd mern_vb_backend && pnpm test` and `cd mern-vb-frontend && pnpm test` pass, and `pnpm build` passes in the frontend.
- `node scripts/auditBankBalance.js --all` run against your local `.env` database, with the output in your report. A gap over K1 on a group you touched stops the work.
- The console.log sweep from CLAUDE.md is clean.
- The report lists files changed, every decision you made that the brief did not cover, and anything you could not verify. Do not update CHANGELOG.md or CLAUDE.md; Opus does that at merge.
