# Plan: Kamesha Phase E — savings interest, loan term by amount, arrears interest

**Status:** approved by William on 2026-12-02. The Sonnet build is under way.
**Parent:** `docs/plan_kamesha_demo.md`. See sections 2.3, 2.5 and 2.6 for the rules and section 4 Phase E for the outline.
**Already in place:**
- **Settings (Phase A).** `policies.savingsInterest`, `policies.arrearsInterest`, `loanTermByAmount`. They are editable in `GroupRulesDrawer.jsx`, but nothing reads them yet.
- **Penalty review (Phase C, 3.25.0).** `utils/penaltyReview.js`, `PenaltyReview` model, page.
- **Forced loans (Phase D).** Always 1 month.

Every rule is behind a setting. **The defaults keep today's behaviour, so no existing group changes.** This phase touches `loanCalculator.js` territory and loan instalment amounts, so `auditBankBalance.js --all` must be clean before it ships. The new UI also needs a browser walkthrough at desktop and mobile widths before it is merged.

---

## 1. Savings interest, time-weighted (`policies.savingsInterest = 'time_weighted'`)

**Rule (constitution 7.7, Uche's "Interest Earned" column on every member sheet).**
- Formula: `interestEarned = round2(amount × savingsInterestRate% × monthsLeft)`.
- `monthsLeft = max(0, cycleLengthMonths − Saving.month)`.

For Kamesha's July to December cycle (6 months):

| Deposit month | Multiplier |
|---|---|
| July (month 1) | ×5 |
| August | ×4 |
| September | ×3 |
| October | ×2 |
| November | ×1 |
| December | ×0 |

Katongo's July deposit of K5,000 earns K2,500. Idah's deposits total K8,000 and earn K3,300.

`'flat_once'` keeps today's `amount × rate`.

**Code.**
- Add one helper, `utils/savingsInterest.js` → `savingsInterestFor(amount, month, settings)`.
- Use it in both places that set `interestEarned`:
  - `savingsController` create (line ~59);
  - `savingsController` edit (line ~235).
- Nothing else computes it. Reports and cycle-end exports read the stored `interestEarned`.
- `interestEarned` is report-only and never touches the bank balance or Transactions. Confirm this with a grep and say so in the PR.
- **Which cycle length:** check whether `settings.cycleLengthMonths` agrees with the open `Cycle`'s `startDate`/`endDate`.
  - Use the Cycle when it can be read unambiguously, otherwise the setting.
  - Write down which one you used, and why, in the helper's comment.

**Existing savings when a group switches mode.** Add `scripts/recomputeSavingsInterest.js --groupId <id> [--apply]`.
- **Default is a dry run.** It lists each Saving in the open cycle with the old and new `interestEarned`. `--apply` writes them in one session.
- **Production guard.** Copy the guard from `seedDemoGroup.js`: `scripts/` ships to production, so the script must refuse a production run unless it is given an explicit flag.
- **Scope.** It touches only `interestEarned` on the open cycle's non-archived Savings for that one group.

## 2. Loan term by amount (`loanTermByAmount`)

**Rule (constitution 8.6).**

| Loan amount | Term |
|---|---|
| K0 to K2,000 | 1 month |
| K2,001 to K5,000 | 2 months |
| K5,001 to K19,999 | 3 months |
| K20,000 and above | 4 months |

The bands are stored ascending, as `{ maxAmount, months }`. `maxAmount: null` is the open top band.

**Code.**
- **Helper.** `utils/loanTerm.js` → `termForAmount(amount, settings)`. It returns the months of the first band with `amount <= maxAmount`, or `maxAmount === null`. With empty bands it returns `defaultLoanDuration`.
- **Loan creation** (`loanController` line ~475). With no `customDuration`, use `termForAmount`. A duration the officer sends still wins, so gotcha 4 in the financial-logic rules is not regressed.
- **Forced loans are excluded.** They stay 1 month (`FORCED_LOAN_MONTHS`), per 2.1.
- **Frontend Add Loan form.** When the group has bands, prefill the duration from the amount as it is typed. Show the hint "From the group's loan term table". The officer can still change it, and a value the officer typed is never overwritten.
- **Settings validation**, if it isn't already done in Phase A:
  - bands strictly ascending;
  - at most one `null` band, which must be last;
  - months must be whole numbers of 1 or more.

## 3. Arrears interest (`policies.arrearsInterest = 'previous_balance'`)

### 3.1 The rule, checked against the sheets

Uche's formula is `interest(month k) = 10% × (balance after month k−1 − penalty added in month k−1)`. In app terms, at the meeting for calendar month M the next instalment's interest is:

```
base = Σ principal (all instalments)
     + Σ interest (instalments due at or before meeting M, including add-ons already applied)
     − Σ paidAmount (all instalments)
     + Σ unpaid Fines with this loanId that exist before this review is applied
interest(next) = round2(base × interestRate%)
add-on        = max(0, interest(next) − that instalment's scheduled interest)
```

Penalties charged by this meeting's own review are not in the base yet, because they don't exist until it is applied. This is the "leaving out last month's penalty" part of the formula. A penalty starts earning interest from the second meeting after it is charged.

**Hand-checked against the workbook:**

| Member | Meeting | Base | Interest (sheet) | App scheduled interest | Add-on |
|---|---|---|---|---|---|
| Idah (K50,000, 4 months, from July) | Aug, for Sep | 50,000 + 5,000 − 15,000 = 40,000 | 4,000 | 3,750 | 250 |
| Idah | Sep, for Oct | 50,000 + 9,000 − 18,500 + 375 = 40,875 | 4,087.50 | 2,500 | 1,587.50 |
| Idah | Oct, for Nov | 47,037.50 | 4,703.75 | 1,250 | 3,453.75 |
| Patricia Ngandu (K50,000, 4 months) | Sep, for Oct | 50,000 + 8,750 − 17,500 = 41,250 | 4,125 | 2,500 | 1,625 |
| Patricia Ngandu | Oct, for Nov | 50,062.50 − 2,250 = 47,812.50 | 4,781.25 | 1,250 | 3,531.25 |

- **Patricia Ngandu's total interest** comes to 5,000 + 3,750 + 4,125 + 4,781.25 = **17,656.25**, which matches her sheet.
- **A loan paid on time** has base = remaining principal, so interest = scheduled interest and the add-on is 0. No line is proposed.
- **A member who paid principal early** gets a formula below the schedule. The add-on is floored at 0 and the schedule is never reduced (out of scope).

### 3.2 The penalty base stays the printed schedule

Patricia Ngandu's sheet charges 15% of the *printed* schedule: 15,000 in October, not 15,000 plus the extra interest.

So the add-on is stored apart, and Phase C's missed-instalment base becomes `total − penalties.lateInterest`. `utils/penaltyReview.js` line ~135 reads `inst.total` today, so change it there. Then add a test showing that Patricia Ngandu's October penalty stays at K2,250 after an October add-on.

### 3.3 Where it is stored

Use the instalment's existing `penalties.lateInterest` field. It is in the schema but nothing writes it today. `cycleController`'s export already prints it as `LateInterest`.

Applying an add-on `x` to instalment `k`:
- `installments[k].penalties.lateInterest += x`;
- `installments[k].interest += x`;
- `installments[k].total += x`, all to 2 decimals;
- if it was `paid: true`, it becomes `paid: false`.

Because `total` includes the add-on:
- payment allocation (`scheduledCommon.applyPayment`), `outstanding()`, the "owed" figure in `paymentController`, loan lists and reports all pick it up with no change;
- `interest` is the interest actually charged, which is the sheet's "Loan Interest" column.

**There is no bank movement and no Transaction.** Scheduled interest isn't booked until it is paid today, and an add-on is the same.

### 3.4 When it is set: a line in the penalty review

The add-on is decided at the meeting, alongside the penalties, with the same approve, edit and waive controls and the same freeze.

**New line kind `arrears_interest`.** It is proposed in the review for meeting M, when all of these hold:
- the group has `previous_balance`;
- the loan is scheduled and not revolving;
- the loan has an instalment due at meeting M+1;
- the add-on is above K0.005.

| Field | Content |
|---|---|
| `loanId` | the loan |
| `installmentMonth` | the instalment the add-on applies to (M+1) |
| `basis` | principal outstanding, unpaid interest, older unpaid penalties, base, formula interest, scheduled interest |
| `proposedAmount` | the add-on |

**Decisions.**
- Edit means a different add-on amount, 0 or more, with a reason.
- Waive needs a reason and adds nothing.

**Apply.** Inside the same session as the fines, each approved or edited `arrears_interest` line with an amount above 0 updates the instalment as in 3.3. It creates no Fine. Store `appliedTo: { loanId, installmentMonth }` on the line in place of `fineId`.

The confirm dialog and totals must show penalties and interest add-ons separately:

> "Create 5 unpaid fines totalling K3,160 and add K2,250 interest to 2 loans"

**Line key for re-runs.** Use member, kind, loan and instalment, as Phase C does. A re-run after a late payment recomputes the base, and a changed amount resets the decision to pending.

**Other guards.**
- **Loan edits.** Refuse an edit to amount, duration or rate on a loan with any `lateInterest > 0`, with a 400 and a clear message. A schedule rebuild would silently drop the add-ons.
- **Payment reversal.** Reversing a payment leaves add-ons in place. They were decided at a meeting, and a later review does not change them.

### 3.5 Decided (O-E1, William 2026-12-02): no interest after the schedule ends

When a loan passes its last instalment with money still owing, no further interest is charged. The only further charge is the one-off K1,000 overrun fine, already built in Phase C. The review proposes no `arrears_interest` line for a loan that has no instalment due at meeting M+1.

### 3.6 A known difference for Phase F (not built here)

Idah's sheet (from September) and Mpanga's sheet re-spread the remaining principal over the remaining months. The app keeps the printed principal (decision D1). Idah's "scheduled payment" column therefore differs from the app's instalments from September onwards, and her November missed-instalment penalty differs from the sheet's 15% × (14,666.67 − 4,000) = K1,600. The interest column still matches. Phase F's comparison script should list this as an explained difference, not as a bug.

## 4. Tests (Sonnet)

**Savings interest.**
- time-weighted gives Katongo K2,500 and Idah K3,300 in total (×5 down to ×1);
- a December deposit earns 0;
- flat_once is unchanged;
- an edit recomputes;
- the script's dry run writes nothing, and `--apply` writes only `interestEarned`.

**Loan term.**
- each band boundary: 2,000 → 1, 2,001 → 2, 5,000 → 2, 5,001 → 3, 19,999 → 3, 20,000 → 4;
- empty bands → `defaultLoanDuration`;
- a custom duration wins;
- forced loans stay at 1 month;
- validation rejects bands that aren't ascending or have more than one open band;
- frontend: the prefill and the "the officer's value wins" behaviour.

**Arrears interest.**
- the Idah rows (Aug, Sep, Oct) and the Patricia Ngandu rows (Sep, Oct) from the table in 3.1, to the ngwee;
- an on-time loan gets no line;
- an early principal payment gets no line;
- the `schedule` mode never proposes a line;
- a revolving loan is skipped;
- apply updates `interest`, `total` and `lateInterest`, a paid instalment becomes unpaid, and there is no Fine, Transaction or bank change;
- a waiver changes nothing;
- the Phase C penalty base ignores the add-on (Patricia Ngandu's October K2,250);
- a loan edit with an add-on gets a 400;
- a re-run keeps unchanged decisions;
- a loan past its last instalment gets no `arrears_interest` line (O-E1).

**Regression.**
- the full backend and frontend suites, including `loanSavingsController.test.js` and `enhancedReports.test.js`;
- `calculateLoanSchedule` output is unchanged for every existing method.

## 5. Ship checklist

1. Tests pass, and the dev audit `auditBankBalance.js --all` is clean.
2. Browser walkthrough by the coding agent at 1280px and 375px, with a throwaway ZZZ_TEST group. William signs in himself.
   - **Settings drawer:** the three settings.
   - **Add Loan:** the term prefill.
   - **Penalty review:** with an `arrears_interest` line, through apply.
   - **Loan detail:** shows the new interest.
   - **Desktop and mobile screenshots,** then cleanup with `--delete`.
3. Opus reviews the diff. Anything that touches `loanCalculator.js` or payment allocation is read line by line.
4. CHANGELOG under `[Unreleased]`. Merge and push only after William says yes.

## 6. Out of scope

- Re-spreading principal (D1).
- Reducing interest for early payment.
- Arrears interest for revolving loans, which have their own `policies.arrears = 'capitalise'`.
- Savings interest at payout (`plan_shareout_calculator.md`).
- Anything in Phase F.
