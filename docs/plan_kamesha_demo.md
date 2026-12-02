# Plan: Kamesha demo (forced loans and automatic penalties)

**Status:** draft 2026-11-21 (Opus, with William). No code yet. Phases A and B started 2026-11-25. Open items in section 8 must close before D and F.
**Why:** Kamesha Village Bankers moves to Chama360 from January 2027 if its two accountants, Uche and Theresa, are satisfied the app reproduces their Excel. This plan builds what they need to see and a demo group that mirrors Kamesha's real cycle 2 2026 data, so each of them can run the November threshold, forced loans and penalties in the app and check them against their own sheet.
**Related:** `docs/plan_kamesha_threshold.md` (method and verification), `docs/plan_demo_environment.md` (demo hosting and Clerk), `docs/plan_shareout_calculator.md` (payout, later), `docs/plan_configurable_group_rules.md`.
**Sources:** constitution (`kamesha edited constitution.docx`), Uche's `Kamesha fORCED Loans Cycle 2 2026 Speadsheet by UC.xlsx`, William's `Threshold Calculator-Kamesha.xlsx`, all on Drive under `Kamesha Village Banking/`.

---

## 1. Decisions taken (William, 2026-11-21)

| # | Decision |
|---|---|
| 1 | The loan officer **types in the total available to lend** (the pot). That number drives the threshold. Bank balance and the deductions (retained loans, future savings, overpayments such as Veronique's K400) are shown as optional labelled lines for the record, not computed. |
| 2 | The threshold is **always rounded up**; the small over-lend is accepted. |
| 3 | Penalties follow **what the sheets consistently show**, not Uche's verbal explanation. |
| 4 | Late payment: paid on the Saturday before 14:00 is **late** (K200). Paid after 14:00, or not at all, is **non-payment**: K500 for savings, 15% of the missed scheduled amount for a loan instalment. |
| 5 | **Any one** of admin, treasurer or loan officer approves penalties, and can waive or change each line. |
| 6 | Every savings deposit and loan repayment records **exactly when the money arrived** (date and time). |
| 7 | The Kamesha demo uses **real names and figures**, tied to three new logins (William, Uche, Theresa). Other demos keep the existing demo accounts and fictional data. |

## 2. The rules, as the app will apply them

### 2.1 Threshold and forced loans (verified)

- `b_i` = everything member *i* has borrowed this cycle (all loans, including repaid ones). The pot `P` is typed in.
- Solve `Σ max(0, T − b_i) = P` exactly, then round `T` **up** to the group's rounding step (default K1).
- Forced loan = `max(0, T − b_i)`; a real 1-month loan at the group's interest rate (10%).
- Honorary members are included (Veronique and Theresa both received forced loans in November).
- **November 2026 check:** pot 125,790.13 (bank 150,456.80 − 24,666.67) → exact T 20,099.34 → **20,100**, 15 of 20 members, forced loans K125,800, interest K12,580. Matches Uche's sheet and William's calculator exactly.

### 2.2 Payment timing (constitution 7.5, 7.8, 8.15, 9.3)

Meeting: second Saturday of the month. For each meeting, a payment's `receivedAt` falls in one band:

| Band | When | Consequence |
|---|---|---|
| On time | up to Friday 23:59 before the meeting | none |
| Late | Saturday 00:00 to 13:59 | K200 **per late item**: late savings K200, late loan repayment another K200 (9.2.7) |
| Non-payment | Saturday 14:00 onwards, or not paid | savings: K500 instead of K200 (9.2.3); loan instalment: 15% of the unpaid scheduled amount instead of K200 (9.2.6) |

**What counts as the loan item (William, 2026-11-27).** Lateness is judged on **this month's scheduled instalment** only. Money paid later towards older arrears, which were already penalised in the month they were missed, attracts no new late fee. Katongo is the example: her November instalment was covered by K5,500 on 5 November, so her Saturday payments (towards her October arrears and K822 penalty) carry no fee. Each month's miss is penalised once, in its own month, as on Idah's and Mpanga's sheets.

**Where the times come from.** Bank statements give dates only, but mobile money credits carry the time in their reference: `MP261114.0524` is 14 Nov 2026 at 05:24. EFT and branch deposits have no time; a Saturday credit without a time needs the officer to pick a band.

### 2.3 Missed or short loan instalment (from every sheet)

- Penalty = **15% × (scheduled payment − amount paid by the cutoff)**. Seen on Katongo, Sampa, Brenda, Idah, Mpanga and Patricia Ngandu, with the same formula on each.
- The penalty is owed by the member on top of the loan. **The schedule is not recalculated**: later scheduled payments stay as first set (Katongo, Brenda, Sampa, Patricia Ngandu). Mpanga's sheet, which re-spreads the balance over the remaining months, is the one exception and is not followed.
- **Interest each month = 10% of last month's closing balance, leaving out the penalty added last month** (Uche's formula `(previous balance − previous penalty) × 10%`). Decided 2026-11-21 as the rule most consistent with the sheets:
  - For a loan paid on time it gives exactly the scheduled interest, so every on-time loan in both cycles agrees.
  - After a miss it matches all 7 later months on Idah, Patricia Ngandu and Mpanga.
  - It does **not** match Katongo's, Brenda's and Sampa's month after a miss, where the scheduled interest was typed in by hand: K456.67 vs K1,004.67, K750 vs K1,650, K1,000 vs K1,100.
  - Consequence to explain: a penalty starts earning interest from the second month after it is charged. To confirm with Uche and Theresa at the demo.
- So a scheduled loan in arrears stops following its printed interest; the principal instalments stay as scheduled.

### 2.4 Other charges

- Loan not cleared by the end of its schedule: K1,000 (8.8). Proposed in the review for the month after the last instalment.
- Early full repayment: K200 (8.9). Already a setting (`earlyPaymentCharge`).
- Meeting fines (K50, K300, K10) stay **manual fines**, entered by officers as today.

### 2.5 Savings interest (constitution 7.7, Uche's sheet)

Each deposit earns `deposit × 10% × months left in the cycle`, counting its own month: a July deposit ×5 (for a December payout), November ×1, December ×0. Katongo's July K5,000 earns K2,500. The app today applies 10% once.

### 2.6 Loan term by amount (constitution 8.6 table)

K0–2,000: 1 month. K2,001–5,000: 2. K5,001–19,999: 3. K20,000+: 4. The app sets `durationMonths` from this table when a loan is created; the officer can still change it.

### 2.7 Loans kept in the bank (O3, designed 2026-11-27, Opus)

**What the sheets show (confirmed by William 2026-11-27).** Six November loans were kept in full: William K20,000 (September, K6,666.67 left after November), Chilala K20,000 (October, K10,000 left), and Veronique, Patricia Mwale, Naomi and Aimee K4,000 each (October, K2,000 left each). Together that is the K24,666.67 taken off the bank balance to get the pot, principal only. The sheets record each instalment at its full amount (for example Patricia's K2,400) although only the interest came in as cash. Patricia Mwale borrowed K4,000 in October and left all of it in the bank. Her November instalment is K2,400 (K2,000 principal + K400 interest). She paid the interest in cash and the K2,000 principal came out of the money she had left in the bank, so her cash due was K1,960 (K1,000 savings + K400 interest + K560 penalties). December is the same: K2,000 from the bank, K200 interest in cash. Her K4,000 still counts in "Total Loan" for the threshold, and what is left in the bank is one of the deductions behind the K24,666.67. Her late K360 penalty is 15% of the **whole** K2,400, so the kept money only counts as paid when she pays.

So a kept loan is a normal scheduled loan (same schedule, same reducing interest) whose principal instalments are paid from money the member left with the group instead of from new cash.

**How the app records it: disbursement plus ring-fenced credit.** This is the route member credit section 5 left open, and it keeps every existing total true.

| Event | Transactions | Bank |
|---|---|---|
| K4,000 loan, all kept in the bank | `loan` −4,000, `member_credit` +4,000 (credit row `deposit`, purpose `retained_loan`, `sourceType: 'loan'`, `sourceId` = the loan) | 0 |
| K10,000 loan, K6,000 taken, K4,000 kept | `loan` −10,000, `member_credit` +4,000 | −6,000 |
| November instalment K2,400: K400 cash + K2,000 kept | `loan_payment` +2,400, `credit_applied` −2,000 | +400 |
| Member later takes K1,000 of the kept money out | `member_credit` −1,000 (credit row `refund`, purpose `retained_loan`) | −1,000 |

Why this route and not "only disburse the cash part":
- **Loan totals stay true.** The loan is K4,000 in `loan` transactions, and every instalment is a full `loan_payment`, so `auditBankBalance.js`'s "transaction loan payments vs actual payments" check, cycle collections, interest obligation and reports need no change. Disbursing only the cash part would leave `loan_payment` totals short of the instalments paid.
- **Bank balance stays true.** The app's balance moves only by cash, matching the real account.
- **No new transaction type.** `member_credit` and `credit_applied` are already explicit cases in `balanceEffect()` in `auditBankBalance.js`, `auditCurrentCycle.js` and `fixBalanceCorrection.js`, and the "credit ledger vs credit transactions" check still holds because every retained row has its `member_credit` or `credit_applied` partner.
- **Reversals already work.** Reversing an instalment calls `restoreApplied`, which copies `purpose` and `sourceId` onto the reversal row, so the K2,000 goes back to that loan's kept balance and the bank moves by the cash part only.

**Rules.**
1. **Ring-fenced to its own loan.** Kept money is not general credit. A member's general credit balance leaves out `retained_loan` rows; a loan's kept balance is the sum of `retained_loan` rows with that `sourceId`. Kept money can only (a) pay instalments of that loan or (b) be paid out to the member. It never pays fines, savings or another loan. The "credit clears fines first" rule (member credit section 2.3) does not apply to it, because it is the loan itself, not the member's spare money.
2. **Recording.** `createLoan` takes an optional `retainedAmount` (0 to the loan amount, default 0, so nothing changes for anyone who does not send it). The loan, both transactions and the credit row are written in the loan's existing transaction. Forced loans (Phase D) take the same per-member field.
3. **Paying an instalment.** The repayment form shows "Kept in bank K2,000" for that loan and a field "From kept money" (default: the principal still due on the next instalment, capped at the kept balance). It is applied through the existing credit-funded payment path (`payments[].creditAmount`, `credit_applied`), with a separate `retainedAmount` input so it cannot draw on general credit. A payment can be entirely from kept money (cash 0), for an officer who settles it at the meeting.
4. **Timing for penalties (Phase C).** The instalment's arrival time is the cash part's, as for any credit-funded payment. Kept money does not make an instalment on time by itself, matching Patricia's K360.
5. **Paying out.** "Pay out kept money" uses the existing payout endpoint with purpose `retained_loan` and the loan id. Allowed while fines are unpaid (it is the member's loan cash). Refused above the kept balance.
6. **Delete and edit.** `deleteLoan` on an untouched loan also reverses the kept deposit in the same transaction (reversal credit row + `member_credit` −kept), so the bank gets back only the cash that left. `updateLoan` refuses an amount change while anything is kept.
7. **Cycle end.** Already covered: `beginNewCycle` refuses while any credit is above zero. Its message names kept-loan money separately ("Patricia Mwale K2,000 kept for loan of K4,000").
8. **Screens.** Members never see kept money as "credit". The member's Dashboard and the credit report show it on its own line, "Loan money kept in bank", per loan. The Loans page shows the kept balance on the loan.
9. **Threshold page (Phase D).** The optional "Retained loans" note line is prefilled with the group's total kept balance, "Future savings" with `future_savings` credit, and "Overpayments" with general credit. They stay notes; the pot is still typed (O4). The cash check when issuing forced loans uses each loan's **cash part** (amount − kept), since `createLoan` has no cash check today and Phase D adds one.

**Tests (Sonnet, with the phase that builds it).** Every table row checking bank, transactions, credit and the audit's own `balanceEffect` together; kept money refused for fines, savings, another loan and above its balance; general credit cannot draw on kept money and kept money is not counted in general credit; instalment reversal returns kept money to the same loan; delete restores only the cash part; cycle end refused with a kept balance; nothing changes when `retainedAmount` is not sent.

**Where it is built.** With Phase D, since forced loans and the threshold page are its first users and the seed (Phase F) needs it for Patricia Mwale.

## 3. What exists today

- Scheduled reducing-balance loans with `installments[]` (equal principal, 10% on declining balance) match Kamesha's schedule.
- `installments[].penalties` and `latePenaltyRate`, `overdueFineAmount`, `earlyPaymentCharge` exist in settings, but nothing calculates late penalties.
- `Fine` already supports `loanId` and `installmentMonth`, unpaid/paid, cancel. Fines credit the bank only when paid (non-negotiable, unchanged).
- Savings have a `date` (no time). Loan repayments (`POST /payment/repayment`) record no received date at all, only `createdAt`.
- The threshold controller's formula is wrong for Kamesha, and `pages/Thresholds.jsx` is a stub.
- Month-End Interest (preview, then confirmed run) is the pattern the penalty review copies.

## 4. Build

Each phase is a separate unit. Opus reviews every phase that touches money (A, C, D, E).

### Phase A: settings (small, schema)

Add to `GroupSettings`, all defaulting to today's behaviour so no existing group changes:

- `policies.forcedBorrowing: 'none' | 'threshold'`, `thresholdRoundingStep` (default 1, always rounds up).
- `policies.savingsInterest: 'flat_once' | 'time_weighted'`.
- `loanTermByAmount: [{ maxAmount, months }]` (empty means use `defaultLoanDuration`).
- `penaltyRules`: `enabled`, `meetingRule` (`{ weekday: 6, nth: 2 }`), `paymentDeadline` (`friday_before 23:59`), `nonPaymentCutoff` (`14:00` meeting day), `latePaymentFee` 200, `missedSavingsFine` 500, `missedInstalmentRate` 15, `endOfScheduleFine` 1000.

### Phase B: payment timestamps

- `receivedAt` (date and time) on Savings, loan repayments (installment and Transaction) and fine payments. The UI asks "When did the money arrive?" with a date and time picker defaulting to now.
- Existing records: treat `receivedAt` as missing and fall back to `date`/`createdAt`; no backfill migration.
- `receivedAt` is used for penalty bands only. Cycle and month assignment stay as they are.

### Phase C: penalty review (propose, approve, apply)

1. **Run**: after a meeting, an officer opens *Penalty review* for that meeting date (prefilled from `meetingRule`). The app computes proposed lines for every member from the bands in 2.2 and the rules in 2.3–2.4. One review per group per meeting date, so a re-run refreshes the draft and never doubles up.
2. **Review**: each line shows member, kind (late fee, missed savings, missed instalment, schedule overrun), the basis (scheduled amount, paid, when it arrived) and the proposed amount. Admin, treasurer or loan officer can **approve**, **edit** (new amount plus a required reason) or **waive** (reason required). Every decision records who and when.
3. **Apply**: one confirmed action applies all approved lines inside one MongoDB session. Each becomes an unpaid `Fine` (instalment penalties carry `loanId` and `installmentMonth`). Nothing touches the bank balance until the fine is paid, as today.
4. Members see their own applied penalties.

New model `PenaltyReview { groupId, cycleNumber, meetingDate, status: draft|applied, lines[] }`. Applied reviews are frozen.

### Phase D: threshold and forced loans

1. **Threshold page** (replaces the stub; visible when `forcedBorrowing = 'threshold'`). The loan officer types the pot. Optional labelled lines (bank balance, retained loans, future savings, overpayments) are notes only. The app lists each member's borrowing this cycle, solves T exactly, rounds up, and shows each member's forced loan, its interest and the over-lend. Officers can untick a member to exclude them (for example a new member not yet eligible). PDF/Excel export in the layout of Uche's Loan Summary sheet.
2. **Save** as a frozen snapshot: rewrite `models/Threshold.js` to hold the cycle, pot, note lines, exact and rounded T, and the member list.
3. **Issue forced loans**: one confirmed action creates a 1-month loan (flagged `forced: true`) for each member with a forced amount, inside one session, with `Transaction`s and the bank balance check, the same as a normal disbursement.
4. Retire the old `createThreshold` formula and `getThresholdDefaulters`.

### Phase E: savings interest and loan terms

- Time-weighted savings interest per 2.5 when `policies.savingsInterest = 'time_weighted'`. Shown per member so it can be ticked against the "Interest Earned" column.
- Loan term table per 2.6.
- Arrears interest per 2.3, behind a setting (`policies.arrearsInterest: 'schedule' | 'previous_balance'`, default `'schedule'` = today). Touches `loanCalculator.js` territory: Opus writes this unit's brief, and the financial audit runs before it ships.

### Phase F: the Kamesha demo group

- **Where:** the existing demo environment (`demo.chama360.nxhub.online`, demo Clerk instance, Atlas). Demo has Auto Deploy off, so it is redeployed by hand after phases A–E merge.
- **Accounts:** three demo-Clerk username/password logins, all in the Kamesha group only. Proposed roles: William admin, Uche loan officer, Theresa treasurer (to confirm). The 17 other members are profiles without logins.
- **Data:** a one-off extraction turns Uche's workbook into a JSON fixture kept on Drive, **not in the repo** (real members' finances; `scripts/` ships to production). A new `scripts/seedGroupFromFixture.js --groupId <id> --file <json> [--wipe] --apply` loads it through the real helpers in one session, with the production guard like `seedDemoGroup.js`.
- **History is copied, not recalculated:** every past interest charge and penalty is loaded exactly as the sheet shows it, so the app's balances match the sheet to the ngwee for July to October, plus November interest. November penalties are left for the review. The arrears interest rule (2.3) only applies from December onward.
- **State seeded:** cycle 2 2026, July to October complete (savings, loans, repayments, penalties and fines as charged), and **November payments recorded with their real arrival times, but the November penalty review not yet run and no forced loans issued**. The bank balance must come out at the agreed K150,456.80 (O4); any gap is posted as one labelled opening balance (cycle 1 carry-over) and investigated if it isn't explained.
- **Check before handing over:** `auditBankBalance.js` clean for the group, and a comparison script prints app vs sheet for every member: savings, savings interest, loan balance, penalties. Every difference gets explained or fixed before the accountants see it.
- **Reset:** `--wipe --apply` restores the "before November" state so each accountant can run it fresh.

## 5. The walkthrough for Uche and Theresa

1. Open Members, Savings and Loans and tick them against the sheet.
2. Run the November **penalty review**, compare each line with what the group actually charged (for example Patricia Mwale's K200 + K360), approve, waive or edit, then apply. Edna's two lines (William, 2 Dec): late savings K200 **approved**; late instalment K200 **waived** (reason: "waived at the meeting"). Her instalment still counts as late for the record; only the fine is waived. Patricia Mwale's K500 is edited to K200.
3. Open **Threshold**, enter the pot 125,790.13, and check for K20,100 and the 15 forced loans; export and compare with the Loan Summary sheet.
4. **Issue forced loans**, then check December's schedule and interest for a forced member.
5. Reset, and the next accountant does the same.

## 6. Order of work

1. Done 2026-11-21: D1, D2, roles, and November arrival times (bank statements to 14 Nov plus William's notes on Katongo, Edna and Patricia Mwale).
2. Done (3.23.0): Phase A + B.
3. Done 2026-11-27 (3.24.0, merged to local main): Phase D, with loans kept in the bank (O3). This is the most important one for the accountants, so it went before C.
4. Phase C (Sonnet, Opus review).
5. Phase E (Sonnet).
6. Phase F: fixture, seed, logins, demo redeploy, comparison clean (Opus checks).
7. Dry run with William, then Uche, then Theresa.

Payout (`plan_shareout_calculator.md`) follows after the demo; it is not needed for the walkthrough.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Demo numbers differ from the sheets because of the sheets' own inconsistencies (2.3) | The comparison script lists each difference; William decides per item before the walkthrough, and differences are explained to the accountants up front, not discovered by them. |
| Real member data in the shared Atlas dev database | Accepted by William. Fixture stays out of the repo; the Kamesha logins see only Kamesha. |
| A penalty run applied twice | One review per meeting date; apply is one-shot and frozen. |
| Settings change behaviour for existing groups | Every new setting defaults to today's behaviour. |

## 8. Decisions and open items

- **What the demo must prove (William, 2026-11-25):** that the app's maths is correct. Not every number has to match the group's sheets, so the comparison explains differences rather than forcing them to zero.
- **D1 (decided 2026-11-21, confirmed by William):** Uche's formula (2.3) is the rule for every missed or short payment from now on. Katongo, Brenda and Sampa's hand-typed months are treated as the exceptions. Can still be revisited with the accountants at the demo.
- **D2 (decided 2026-11-21):** K200 per late item; after 14:00 the K500 / 15% replaces it.
- **Waivers (2026-11-25):** any one of admin, treasurer or loan officer may approve, edit or waive any penalty, including late fees.
- **Roles for the demo (agreed):** William admin, Uche loan officer, Theresa treasurer.
- **November 2026 cases for the walkthrough** (meeting Saturday 14 Nov, deadline Friday 13 Nov 23:59):
  - **Edna:** her K1,000 savings arrived on Saturday morning before the meeting, so it was late: K200 ("Late Subscription"), paid. Her K2,750 loan instalment arrived on time (William, 2026-11-27), so the review proposes only the K200 for savings, matching both sheets. The seed records the instalment before Friday 13 Nov 23:59.
  - **Katongo:** K1,000 on 9 Nov (on time), K5,500 on 5 Nov, K2,835 at 05:34 and K3,200 at 13:27 on Saturday (K3,000 of her remaining balance + Edna's K200 penalty). Less K200 for Edna, that is K12,335, matching Katongo's K11,325.33 loan + K1,000 savings + K10 fine. Her November instalment (K5,023.33) was covered on 5 Nov, and the Saturday money cleared October arrears already penalised K822, so the review proposes **no** late fee (2.2). This matches both sheets.
  - **Patricia Mwale:** paid after the meeting. The review proposes K500 + K360; the group accepted K200 + K360 = K560. Cash due K1,960 (K1,000 savings + K400 interest + K560); K1,950 was paid, so K10 is owed. The other K2,000 of the K2,400 instalment was principal left in the bank (see below).
  - **Idah:** paid K4,000 in November, reducing the total owed. Uche's sheet lacks the payment; the K4,000 penalty on both sheets is not seeded (O2).
- **O1 (settled 2026-11-27).** D2 stands: K200 per late item. The apparent differences were facts, not a different rule: Edna's K200 was for her late savings, and Katongo's late money paid arrears already penalised. The late-fee rule is judged on each month's scheduled instalment (2.2). Any remaining difference (Patricia Mwale's K500 savings non-payment accepted as K200) is an edit in the review.
- **O2 (decided 2026-11-25).** Idah's K4,000 November penalty is removed from the seed. The K4,000 payment stays; the review proposes K1,600 (15% of K14,666.67 − K4,000).
- **O3 (decided 2026-11-27). Money left in the bank.** Design in section 2.7, confirmed by William: a normal disbursement plus a ring-fenced `retained_loan` credit tied to the loan; instalment principal is paid from it, interest in cash. Forced loans can be kept in the bank too (threshold plan Q5: yes). The K24,666.67 deduction is **kept loans only**: William K6,666.67, Chilala K10,000, and K2,000 each for Veronique, Patricia Mwale, Naomi and Aimee (William to Sampa, 2026-11-27).
- **Phase F inputs (decided 2026-12-02, William).**
  - **Source workbook:** Uche's `Kamesha fORCED Loans Cycle 2 2026 Speadsheet by UC.xlsx` (17 Nov), not William's later copy (24 Nov).
  - **Loan limit:** the seed sets the Kamesha group's `policies.loanLimit` to `'none'`. Kamesha lends far above 1× savings (Kasonde K60,000).
  - **Order:** William first considered F before C and E (2026-12-02), then reversed it so the seed needs no workarounds. The order stays C, then E, then F.
- **O4 (decided 2026-11-25). Bank balance for the demo: K150,456.80.** This was an agreed figure, not the true bank balance at the time: the chairperson gave a waiver to calculate the forced loans from it, and Uche's sheet uses it. The seed starts there; Katongo's K3,200 and Patricia Mwale's K1,950 are listed as later receipts. Any gap against the seeded payments goes in one labelled opening balance. The pot stays K125,790.13. Because the group can agree a figure, the app must let officers type the pot and never block it for differing from the app's bank balance; issuing the loans is still checked against available cash.
