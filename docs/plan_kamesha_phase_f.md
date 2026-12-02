# Plan: Kamesha Phase F, the demo group built from Uche's workbook

**Status:** approved by William on 2026-12-02. The Sonnet session builds it and stops after F1 for the fixture check.
**Parent:** `docs/plan_kamesha_demo.md`.
- Section 4 Phase F: the outline.
- Section 5: the walkthrough.
- Section 8: the decisions, including O2, O3, O4 and the Phase F inputs.

**Builds on** Phases A to E, all live as of 3.26.0.
**Precedent:** the Grace migration (`scripts/extractGraceWorkbook.js` → JSON artifact → `scripts/importGraceCycle.js`). Phase F copies that split, keeping the extract separate from the import.

---

## 1. Goal

A Kamesha group on the **demo** environment that, before the November meeting, matches Uche's workbook. The accountants can then do the walkthrough in the parent plan's section 5:
- tick off members, savings and loans;
- run the November penalty review;
- run the threshold (pot K125,790.13 → K20,100, 15 forced loans, K125,800);
- issue the forced loans;
- reset, so the next accountant starts fresh.

**Data rule (decision 7, and the handoff).** Real names and figures are used, but only on the demo environment (Atlas plus the demo Clerk instance).
- The fixture lives on Drive and is **never** committed.
- `scripts/` ships to production, so every new script refuses a production URI.

## 2. Sources, all read-only on Drive (`Kamesha Village Banking/2026/Loan Officer Cycle 2/`)

| Source | What it gives |
|---|---|
| `Kamesha fORCED Loans Cycle 2 2026 Speadsheet by UC.xlsx` (Uche's, the agreed source) | Per member: savings by month and interest earned, fines and fine payments, the initial loan schedule, actual loan rows (interest, scheduled payment, payment, penalty, balance), future savings. Also the **Monthly Deposits** month blocks (savings, admin fees, fines, loan payments) and the **Loan Summary** (borrowing per month, the threshold and forced loans). |
| `Bank Statements/Kamesha statement_14th NOV 2026.pdf` (and the November statement) | **November arrival times.** A mobile money reference carries the time: `MP261114.0524` is 14 Nov at 05:24. EFT and branch deposits carry a date only. |
| Parent plan section 8 | The cases that override or supplement the sheet: Edna, Katongo, Patricia Mwale, Idah's K4,000 (O2), the kept loans (O3), the bank figure K150,456.80 (O4). |

Member sheets don't share one layout: the columns move between sheets (Patricia Mwale, Edna and Mpanga all differ). **The extractor must find columns by their header text, not by position.**

## 3. Build: one Sonnet session in three units, with a stop after F1

### F1. Extract: `scripts/extractKameshaWorkbook.js <workbook.xlsx> <statement.pdf|times.json> <out.json>`

The output is a JSON fixture with five parts.

**Group.**
- The settings to apply (section 4).
- Cycle 2: July to December 2026, 6 months.
- The meeting dates, the 2nd Saturday of each month.

**Members.** All 20, with full names from the Dashboard and Loan Summary. Sheet tabs use first names, and `Patricia Nga'ndu` / `Patricia Ngandu` / `Patricia M` need an explicit alias table, as Grace's import had. For each member:
- savings by cycle month, with amount and the sheet's interest earned;
- fines, each with an amount, a month, a note, paid or unpaid, and a kind:
  - `meeting` covers the manual K10, K50 and K300 fines;
  - `late_savings`, `missed_savings` and `missed_instalment` are penalties.
  The kind is read from the sheet's note text and column. Anything it can't classify is reported, and is **not** guessed.
- future savings.

**Loans.** For each loan:
- member, month taken, amount;
- the number of instalments, read from the sheet's printed schedule, **not** from the term table. William's K20,000 runs 3 months and Chilala's K20,000 runs 2.
- the kept-in-bank amount (O3): William K6,666.67, Chilala K10,000, and K2,000 each for Veronique, Patricia Mwale, Naomi and Aimee;
- per past month: actual interest, payment and penalty.

**November payments**, each with its arrival time from the statement where there is one, otherwise the date only.

**Control totals,** asserted. The extractor exits non-zero if any of these don't reproduce:
- Loan Summary total borrowed: K395,700;
- the threshold pot: 150,456.80 − 24,666.67 = K125,790.13;
- each member's savings total, interest-earned total and loan payment total, against the sheet's own `SUM` cells;
- the sum of kept loans: K24,666.67.

**Corrections applied in code and logged on every run,** as Grace's `CORRECTIONS` list does:
- Idah's November payment of K4,000 is added (it is missing from Uche's sheet), and her K4,000 November penalty is dropped (O2).
- Edna's November instalment is dated on time (William, 2026-11-27).
- Katongo's Saturday payments are timed 05:34 and 13:27.
- Patricia Mwale's K1,950 and Katongo's K3,200 are marked as **later receipts** (O4).

**Stop after F1.** Write the fixture to Drive, never into the repo. Print a summary for Opus and William to check before anything is seeded:
- per member: savings, interest, loans, kept amounts, fines by kind, November payments with times;
- the corrections that were applied;
- anything unclassified.

### F2. Seed: `scripts/seedGroupFromFixture.js --groupId <id> --file <json> [--wipe] [--apply]`

**Safety.**
- A dry run is the default.
- The production guard (`scripts/utils/productionGuard.js`) refuses a production URI with **no override flag**: Kamesha demo data must never reach production.
- Everything is written in **one MongoDB session**, through the real helpers:
  - `utils/scheduledLoan.disburseScheduledLoan` for loans, including the kept-in-bank part;
  - the savings, payment and fine-payment logic as the controllers do it, with `updateBankBalance` and `logTransaction`;
  - member credit through `utils/memberCredit.js`.
  It does not hand-write documents. This is the same rule as Grace's import.

**Order of writes,** month by month (July to November), within each month:
1. savings;
2. instalment payments;
3. fines issued, then fine payments;
4. new loans.

Use the same date conventions throughout:

| Item | Date |
|---|---|
| Past months (July to October), payments that were on time | the Friday before the meeting, 12:00 Lusaka, with `receivedAt` set |
| Past months, payments the sheet penalised as late | the meeting Saturday, 09:00 |
| Past months, payments the sheet penalised as missed | after the meeting, 15:00 |
| November | the extracted arrival times |

**History is copied, not recalculated** (parent plan Phase F).
- **Each loan** is built with the normal schedule.
- **Interest:** for every past month where the sheet's actual interest is above the printed scheduled interest, the difference is applied with `utils/arrearsInterest.applyArrearsAddOn`, so it sits in `penalties.lateInterest` like a reviewed add-on. Where the sheet's interest equals the schedule, nothing is added.
- **Penalties** become Fines with `loanId` and `installmentMonth`, paid or unpaid as the sheet shows.
- **Past meetings (July to October)** each get an **applied `PenaltyReview`** whose lines point to the seeded penalty fines. Those meetings are then frozen (409 on a re-run) and can't double-charge, and the history appears on the review page. Manual meeting fines are ordinary Fines and are not review lines.
- **November:** no review and no forced loans. That is the state the walkthrough starts from.

**Bank balance (O4).** After all writes except the two later receipts, the main balance must be exactly **K150,456.80**.
- Any gap is posted first as one `cycle_reset` opening balance labelled "Cycle 1 carry-over (opening balance agreed for the demo)".
- The seed prints the gap. A gap over K5,000 stops the run and goes to William before it's accepted.
- The two later receipts are then posted.

**Future savings and Veronique's K400** are posted as member credit deposits, not as savings.

**Admin fees** go to a separate "Admin Fund" named fund, not the main balance (section 6).

**`--wipe`.**
- **Removes:** everything for the group that the seed wrote: savings, loans, fines, transactions, credits, reviews, thresholds, contributions, funds' rows, and the cycle. It uses `scripts/utils/groupScopedModels.js` and never a hardcoded list.
- **Keeps:** the group, its settings and the three Clerk-linked role members.
- **Afterwards:** it re-seeds, which restores the "before November" state for the next accountant.

### F3. Compare: `scripts/compareKameshaDemo.js --groupId <id> --file <json>`

The script reads the app's figures through the same builders the reports use, and prints app against sheet **per member**:
- savings;
- savings interest earned;
- loan balance;
- interest charged to date;
- penalties, charged and paid;
- fines;
- kept-in-bank money.

It also prints group totals:
- bank balance;
- the threshold pot;
- K20,100, the 15 forced loans and K125,800, previewed without issuing anything.

Every difference is listed as either *explained*, with its reason from a known list, or *unexplained*. **The seed isn't ready until nothing is unexplained.** Known explained differences:
- Idah's re-spread scheduled payment (`plan_kamesha_phase_e.md` 3.6). Her November penalty in the app will not be the sheet's K1,600. The app charges on the printed K13,750, and her K4,000 pays her oldest arrears first, so the November instalment may receive nothing. The compare script reports the actual figure, and William decides whether it's an edit in the review.
- Katongo's, Brenda's and Sampa's hand-typed month after a miss (D1).
- Patricia Mwale's K500 against the accepted K200, which is an edit made in the review.

## 4. Kamesha group settings (seeded with the group)

| Setting | Value |
|---|---|
| Interest rate (loans) | 10%, reducing balance, scheduled loans |
| Savings interest rate | 10%; `policies.savingsInterest = 'time_weighted'` |
| `cycleLengthMonths` | 6 (July to December) |
| Minimum savings | K3,000 in month 1, K1,000 monthly after; maximum K5,000 in the first 3 months |
| `policies.loanLimit` | `'none'` (Phase F decision; Kasonde borrowed K60,000) |
| `policies.forcedBorrowing` | `'threshold'`, rounding step 100 (gives K20,100; the same result with step 1) |
| `policies.arrearsInterest` | `'previous_balance'` |
| `loanTermByAmount` | ≤2,000 → 1, ≤5,000 → 2, ≤19,999 → 3, open → 4 (for new loans; seeded loans use the sheet's own term) |
| `penaltyRules` | on: 2nd Saturday; deadline 1 day before at 23:59; cutoff 14:00; late K200; missed savings K500; missed instalment 15%; overrun K1,000 |

## 5. Demo environment, with William doing the credential steps

1. **Before the redeploy:** in the Coolify demo backend, set `FRONTEND_URL=https://demo.chama360.nxhub.online`. P2's CORS allowlist blocks the demo frontend without it. Also check that the demo backend and frontend point at Atlas and the demo Clerk keys.
2. **Manual redeploy of demo** from `main` (Auto Deploy stays off). Then check:
   - `GET https://api-demo.chama360.nxhub.online/api/health`;
   - a sign-in with an existing demo account.
3. **Create the group and logins** on the demo Clerk instance, with `createThrowawayTestUser.js` run against the **demo** key. Its key must be `sk_test_`; if it isn't, stop and ask, because the guard isn't widened by accident.
   - William: admin.
   - Uche: loan officer.
   - Theresa: treasurer.
   Each login is a username and password set with `--set-password`. Passwords are saved only to a gitignored `.env.kamesha-demo`. William hands them over himself. The other 17 members are profiles without logins.
4. Run the seed with `--apply`, run the compare until it is clean, and run `auditBankBalance.js --group <id>` (it must show K0.00 difference).
5. **Browser walkthrough** at 1280px and 375px by the agent, following parent plan section 5 end to end on the demo URL. Take screenshots. Then reset with `--wipe --apply` and check the compare again.
6. **William's own dry run**, then Uche, then Theresa.

## 6. Decisions (William, 2026-12-02)

Decided by William, 2026-12-02:

- **Admin fees go to a separate named fund.** They are handled like any other group fund: Grace's group has an app-subscription fund, and other groups have a social fund. The seed creates a contribution type "Admin Fee" whose fund is an "Admin Fund" `GroupFund`. It does this through the existing contribution-type and fund mechanism (`contributionTypeController` / `fundController` helpers, `ensureFund`), as a treasurer would set it up in Settings. Each admin fee is posted as a `fund_credit` contribution to that fund, never to the main balance. As a result:
  - the opening-balance carry-over line grows by the admin total;
  - the compare script prints the fund balance, which is K1,110 in William's November notes, alongside the main balance;
  - `auditFunds.js --group <id>` must also reconcile.
- **Past meetings (July to October) are seeded as applied penalty reviews** built from the sheet's penalties (section 3, F2). They are frozen, and November is left for the walkthrough.
- **The plan is approved,** and the Sonnet session starts. It stops after F1 so the fixture can be checked.

## 7. Out of scope

- Payout and share-out (`plan_shareout_calculator.md`).
- December and later.
- Changing any money rule to match a sheet quirk; differences are explained, not forced.
- Running the seed against production, which is not possible by design.
- Committing the fixture or any real member data.
