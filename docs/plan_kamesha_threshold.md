# Plan: Kamesha threshold and forced loans

**Status:** findings written 2026-11-14 (Opus, with William). Method confirmed against Uche's November 2026 figure on 2026-11-21. Build is in `docs/plan_kamesha_demo.md`. Q2 and Q4 below are answered (pot is typed in; honorary members are included).
**Why:** Kamesha Village Bankers (William's own group, about 20 members) agreed on 2026-11-14 to move to Chama360 for the cycle starting January 2027. Before that, the group's two accountants (Uche and one other) have to see the app reproduce what they currently do in Excel. The threshold is the calculation nobody but Uche understands, so it goes first.
**Sources:** `Kamesha 1st Cycle 2026 Spreadsheet by UC may Forced loans v2.xlsx` ("Forced Loan" sheet), `Kamesha 1st Cycle Payout 2026 Spreadsheet by UC v2-Final.xlsx`, William's November 2026 WhatsApp update, and the constitution (Google Drive, `Kamesha Village Banking/`).

## 1. What the threshold is for

Toward the end of each six-month cycle (May in cycle 1, November in cycle 2), the group wants **every kwacha in the account lent out** for the final month, because idle money earns no interest. Members who borrowed little during the cycle are given a **forced loan**: a real loan, paid out, repaid the next month at 10% interest.

The **threshold** is the borrowing level that everyone is brought up to. Members who already borrowed more than the threshold get no forced loan.

## 2. The calculation (reverse-engineered from Uche's sheet)

### Step 1: the pool to lend out

From the cycle 1 "Forced Loan" sheet (May 2026):

| Line | Cycle 1 (May) | Cycle 2 (Nov, from WhatsApp) |
|---|---|---|
| Amount in the bank | 261,275.86 | 159,156.80 |
| − Book (holding) balance | 150 | 150 |
| − Loans already given but still sitting in the account | 74,706 *(see Q1)* | 27,133 |
| − Admin | 2,000 | 1,110 |
| − Future/advance savings | (inside the 74,706) | 3,000 |
| − Other ring-fenced money | | 400 (Veronique surplus) |
| + Late loan repayments expected | 0 | |
| **= Pool to lend out (P)** | **184,419.86** | **127,363.80** |

### Step 2: the threshold

Let `b_i` be what member *i* has borrowed during the cycle (the "Total Loan" column on Loan Summary: every loan this cycle, summed). The threshold `T` is the number that satisfies:

```
sum over all members of max(0, T − b_i) = P
```

Each member's forced loan is `max(0, T − b_i)`.

**How Uche finds T today:** she types a guess into "Base loan amount" (cell C56) and adjusts it until the forced-loan total (E47) matches the pool (C54). That is the "playing with the figure until it evens out" William described.

**How the app will find T (exact, no guessing):**

1. Sort members by `b_i`, lowest first.
2. For `k` = number of members who will be forced (try from all members downwards), `T = (P + sum of the k smallest b_i) / k`.
3. Take the first `k` where `T` is at or above the k-th smallest borrowing and no higher than the next one.

### Step 3: forced loan terms

- Paid out in the threshold month, repaid in full the next month with 10% interest (cycle 1: Mpanga's K6,442.50 forced loan was charged K644.25).
- Shown on Loan Summary as "Interest Forced Loan" = forced loan × 10%.

## 3. Verification so far

| Test | Uche's T | Exact T | Members forced | Note |
|---|---|---|---|---|
| Cycle 1, May 2026 | 31,442.50 | **31,442.62** | 16 of 20 | Uche's figure lends out K1.86 less than the pool. The formula matches; the gap is rounding. |
| Cycle 2, Nov 2026 (final) | 20,100 | **20,099.34 → 20,100** rounded up | 15 of 20 | Pot 125,790.13 = bank 150,456.80 − 24,666.67. Forced loans K125,800 (K9.87 over-lend, accepted). William's `Threshold Calculator-Kamesha.xlsx` gives the same. **Method confirmed 2026-11-21.** |

The earlier preview figures (20,204.25, then 20,334.92) differed only because the pot was estimated from the WhatsApp lines; the method was right.

**Decided 2026-11-21:** the loan officer types the pot directly (it is made up of the bank balance less retained loans, future savings such as William's K1,000 left for December, and overpayments such as Veronique's K400); the threshold is always rounded up. Build plan: `docs/plan_kamesha_demo.md`.

## 4. Open questions for Uche

1. **Q1.** In May, "Forced loans already given plus advance saving" = April forced loans **÷ 2** + K2,000 (cell C51). Why half? Does it mean half the April forced loans were still sitting in the account, or is it a coincidence of that month?
2. **Q2.** What makes up November's K27,133 "loans left in bank"? Are these loans already counted in each member's Total Loan? **Answered 2026-11-27:** the November figure became K24,666.67, all kept loans (William K6,666.67, Chilala K10,000, four K4,000 loans with K2,000 each left), and yes, kept loans count in Total Loan. Design: `plan_kamesha_demo.md` 2.7.
3. **Q3.** Is `b_i` every loan the member took this cycle, including loans already repaid? (The sheet sums the whole cycle's loans, so we assume yes.)
4. **Q4.** Are honorary members and new members (constitution 8.6: they can't borrow until month 3) included in the threshold count?
5. **Q5.** Can a member decline a forced loan and pay only the 10% interest instead, like Grace Kalele's group's interest quota? Or must the cash be taken? **Answered 2026-11-27:** a forced loan can be left in the bank, with the interest paid in cash and the principal settled from the kept money (`plan_kamesha_demo.md` 2.7).
6. **Q6.** The Loan Summary heading "Borrowed K26,836 and Above" and the "Interest on Forced Loan 2" column look left over from an earlier cycle. Confirm they can be ignored.

## 5. What exists in Chama360 today

- `models/Threshold.js` and `controllers/thresholdController.js` exist, but the formula is **wrong for Kamesha**. It divides the pool equally across all members (`(bank − retained − prepaid interest) / members`), so members who borrowed heavily still count. That gives too low a T.
- The defaulters endpoint (`threshold − total borrowed`, floored at 0) is the right shape for the per-member forced loan.
- `pages/Thresholds.jsx` is a placeholder (`[Threshold Default Report Here]`).
- `docs/plan_configurable_group_rules.md` parks forced borrowing as "group-specific, hard to generalise". The interest quota (Phase 3) is its notional cousin: same obligation, no cash out. Kamesha's version is the same feature with disbursement switched on, so the parked item can now be unparked for this group.

## 6. Proposed build (after the test passes)

Opus writes the full plan once Uche's answers are in. Expected shape:

1. **Threshold calculator (read-only preview).** The treasurer enters or confirms each pool line (bank balance prefilled from `BankBalance`, and the deductions as editable, labelled lines matching Uche's sheet). The app solves T exactly and lists every member's borrowed total, forced loan and 10% interest. Exportable to PDF/Excel in the same layout as Uche's "Forced Loan" sheet so the accountants can tick it off line by line.
2. **Issue forced loans.** One confirmed action creates a 1-month loan for each forced member, inside one session, with `Transaction`s. Same confirmation pattern as Run Month-End Interest (UI_SPEC §6.18).
3. **Fix the model.** Store the pool lines, the solved T and the member list as a frozen snapshot per cycle (derive-don't-store applies to live reports, but a threshold is a decision the group signs off, so freeze it).
4. Settings: `policies.forcedBorrowing: 'none' | 'threshold'` and the threshold month (cycle month 5 by default).

## 7. Related Kamesha gaps (separate plans)

Tracked here so they aren't lost. Each gets its own plan.

- **Missed-payment penalty and rescheduling.** The three sheets (Idah, Mpanga, Patricia Ngandu, cycle 2) use three different methods. Waiting on Uche to name the one rule.
- **Savings interest is time-weighted:** deposit × 10% × months left in the cycle (a July deposit ×5, November ×1, December ×0). The app applies 10% once. This also answers `plan_shareout_calculator.md` D3: savings interest is a guaranteed return paid before the surplus is split.
- **Cycle-end payout:** savings + savings interest − amount owed + equal share of the surplus − amount retained for next cycle. Feeds `plan_shareout_calculator.md`.
- **Repayment term by loan amount** (constitution 8.6: up to K2,000 1 month, up to K5,000 2, up to K19,999 3, K20,000+ 4).
