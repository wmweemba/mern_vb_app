# Plan: Downloadable interest and membership fee reports

**Source:** Support ticket `6aef2a26ecf920d7fc350e69` (Feature Request), Simon Peter, Grocery Savings Group, 2026-11-07.
**Written:** 2026-11-09. **Risk:** low. Every change is read-only: no schema change, no balance or `Transaction` writes.

## The request, as clarified

Simon's ticket:

> I need to be able to download the interest report both for interest Top-Up for those who didn't borrow and for those who repaid loan interest. I also need to download the membership report.

What William decided and Simon confirmed (WhatsApp, 2026-11-09):

1. **Two separate interest reports**, not one combined table. Clarity matters more than compactness.
2. **Itemised, with totals.** Every payment listed with its date, a subtotal for each member, and a grand total at the end.
3. **"Membership report" means the Membership Fee contributions.** Simon goes to Contributions, filters by *Membership Fee*, and sees how much each member has paid. He wants to download that view.

## What exists today

| Need | Data source | Gap |
|---|---|---|
| Interest Top-Up, itemised | `GET /contributions` already returns every contribution with `date`, `amount`, `typeName`, `countsTowardInterestObligation` (a snapshot taken when it was recorded), `cancelled`, `recordedBy`, `note` | Frontend only: no export |
| Loan interest repaid, itemised | `Loan.entries[]` (`interest_payment`, revolving loans) and `Loan.installments[]` (`paymentDate`, scheduled loans). `interestObligationController.interestPaidOnLoan()` only sums per loan | **New endpoint needed.** No itemised interest list exists |
| Membership Fee, itemised | `GET /contributions` (each payment) plus `GET /reports/contribution-liability` (target and outstanding per member, **including members who have paid nothing**) | Frontend only: no export |

The Reports page shows the Interest Obligation and liability tables but offers no download ([Reports.jsx:393](../mern-vb-frontend/src/pages/Reports.jsx), [Reports.jsx:425](../mern-vb-frontend/src/pages/Reports.jsx)).

## Design

### Shared export helper (`src/lib/export.js`)

The CLAUDE.md rule is that PDF and Excel exports live here. Add:

- `buildGroupedReportRows({ columns, groups, grandTotalLabel })`, a pure function. `groups` is `[{ label, rows, subtotal, extra? }]`. It returns flat rows: each member's lines, then their subtotal row, then a grand-total row at the end. Unit-tested.
- `exportGroupedReport({ title, subtitle, columns, groups, format: 'pdf'|'excel', filename })`.
  - **PDF:** jsPDF with autotable. The header shows the group name, report title, cycle and generated date. Subtotal and grand-total rows are bold.
  - **Excel:** xlsx, one sheet, with the same rows.
- Filenames follow `<report>_<group-slug>_<YYYY-MM-DD>.pdf|xlsx`.

Money values go into Excel as numbers, not `K1,234` strings, so Simon can add them up himself. The PDF shows them formatted as `K1,234`.

### Report 1: Interest Top-Up (frontend only)

- **Rows:** contributions where `countsTowardInterestObligation === true`, `!cancelled` and `!archived` (current cycle). Filtering on the flag, not on the type name, keeps this report consistent with the Interest Obligation report's `creditedFromContributions`.
- **Columns:** Date, Member, Type, Amount, Recorded by, Note.
- **Grouping:** by member, sorted by name. Each member's rows are sorted by date, then a subtotal row. Grand total at the end.
- **Reconciliation:** each member's subtotal must equal their `creditedFromContributions` in `GET /reports/interest-obligation`.

### Report 2: Loan Interest Repaid (new backend endpoint and frontend)

**Endpoint:** `GET /reports/interest-obligation/loan-interest`. It uses the same middleware chain as `/interest-obligation`, with `requireRole(['admin','treasurer','loan_officer'])`. **It must be registered before any dynamic route in `routes/reports.js`** (Express 5 rule).

Add `interestPaymentLines(loan)` to `interestObligationController.js`. It returns `[{ date, amount, source }]`:

- **Revolving:** `interest_payment` entries with `amount > 0`, `!reversalOf` and `!reversedAt`. A reversed payment and its negative reversal entry are both left out. They net to zero, so the per-loan sum still matches `interestPaidOnLoan()`. `source: 'Revolving payment'`.
- **Scheduled:** for each installment, the interest portion is `inst.interest` when `paid`, otherwise `min(paidAmount, interest)` when `paidAmount > 0`. This is the same interest-first rule `interestPaidOnLoan()` uses. `date = inst.paymentDate`. `source: 'Installment <month>'`.

**Response:** `{ rows: [{ memberId, name, loanId, date, amount, source }] }`, covering active members and non-archived loans only. This is the same scope as `buildReport()`.

**Do not refactor `interestPaidOnLoan()`.** Add the new function next to it, plus a test asserting `sum(interestPaymentLines(loan)) === interestPaidOnLoan(loan)` for:

- a revolving loan with a reversed payment;
- a scheduled loan with a partly paid installment;
- a loan with a top-up.

That test is the guard against the two drifting apart.

**Columns:** Date, Member, Source, Amount. Grouped by member, with subtotal and grand total. Each subtotal must equal `creditedFromLoans`.

### Report 3: Membership Fee, or any contribution type (frontend only)

This goes where Simon already looks: the **Contributions page**, Member Contributions tab, when a type filter is selected. Officers see **Export Excel** and **Download PDF** buttons there. The export is built from the filtered list, excluding cancelled contributions.

- It works for any type: Membership Fee, Social Fund, Interest Top-Up and so on. This is no extra effort, and it also gives Simon a second way to pull Report 1.
- **If the selected type is a liability type** (it appears in `GET /reports/contribution-liability`):
  - list every active member, including those who have paid nothing (shown as a subtotal of `K0`);
  - each member's subtotal line shows Paid / Target / Outstanding;
  - the grand total shows total paid, total target and total outstanding (for Grace's group at migration: K2,145 of K6,250).
- **Columns:** Date, Member, Amount, Recorded by, Note.

### Reports page

In the Interest Obligation section, add two pairs of download buttons (Excel and PDF), for **Interest Top-Up** and **Loan Interest Repaid**. In each liability-type section, add one pair that produces the Report 3 export for that type. Style the buttons like the existing export buttons there, following `UI_SPEC.md`. Only officers see them, as today.

## Build context (facts the implementer needs)

### Backend

- **Routes:** `mern_vb_backend/routes/reports.js`. Officer routes use `requireRole([...])`, imported from `middleware/auth`. Copy the chain from line 32: `verifyToken, resolveGroup, checkTrial, requireRole(['admin','treasurer','loan_officer'])`. Register `/interest-obligation/loan-interest` next to the existing `/interest-obligation` routes. There is no dynamic `/:param` route in this file, but keep the new one above any you might add.
- **Controller:** `mern_vb_backend/controllers/interestObligationController.js`. Reuse the member and loan queries in `buildReport()`:
  - members: `{ ...req.groupScope, active: true, deletedAt: null }`, selecting `name`;
  - loans: `{ ...req.groupScope, archived: { $ne: true } }`.
  - Export `interestPaymentLines` the same way `interestPaidOnLoan` is exported, so it can be unit-tested.
  - Leave out loans whose member is not in the active member list, so the report matches `buildReport()`.
- **Tests:** Jest (`cd mern_vb_backend && pnpm test`). Add to the existing `tests/interestObligationController.test.js`, which already tests `interestPaidOnLoan` with plain-object loans (no DB). Use the same style. Reversal shape: the original entry has `amount > 0` and gets `reversedAt` stamped on it. The reversal entry has the same `type`, `amount: -original` and `reversalOf: <original _id>`.

### Frontend

- **Tests:** Jest with `@testing-library/react` (`cd mern-vb-frontend && pnpm test`). Tests go in `src/__tests__/`. Follow `DashboardStatsCard.test.js`. Put the pure `buildGroupedReportRows` tests in `src/__tests__/groupedReportExport.test.js`.
- **Existing export code:**
  - `src/lib/export.js` already imports `xlsx` and `jspdf`.
  - `jspdf-autotable` is installed; `Reports.jsx` imports it as `import autoTable from 'jspdf-autotable'`.
  - Leave the existing PDF functions inside `Reports.jsx` alone. That refactor is out of scope.
- **Group name for headers and filenames:** `user?.groupName` from `useAuth()` (`src/store/auth.jsx`). `TopBar.jsx:37` uses it the same way.
- **Officer check:** `['admin','treasurer','loan_officer'].includes(user?.role)`. That is `isOfficer` in `Reports.jsx:261` and `canRecord` in `Contributions.jsx:69`.
- **`GET /contributions` row shape (populated):**
  - `userId: { _id, name }`
  - `contributionTypeId: { _id, name, affectsMainBalance, fundId }`
  - `recordedBy: { _id, name }`
  - plus `typeName`, `amount`, `date`, `note`, `cancelled`, `countsTowardInterestObligation`, `createdAt`.
  - The endpoint already excludes archived rows. For a `member` role it returns only that member's rows. That doesn't matter here, because only officers see the buttons.
- **`Contributions.jsx`:**
  - The type filter is `typeFilter` (a `contributionTypeId` or a `typeName`). Line 107 is `filtered`, line 111 is `byMember`.
  - Put the export buttons next to the type `Select` (around line 262). Show them only when `typeFilter` is set and the user is an officer.
  - To tell whether the type is a liability type, fetch `GET /reports/contribution-liability`. Each entry has `contributionTypeId`, `name`, `target` and `rows[]` (`memberId`, `name`, `paid`, `target`, `outstanding`). Only fetch it for officers; it returns 403 for members.
- **`GET /reports/interest-obligation`:** returns `{ target, rows: [{ memberId, name, target, creditedFromLoans, creditedFromContributions, credited, shortfall }] }`.
- **UI:** follow `UI_SPEC.md` and `.claude/rules/frontend.md`. Copy the button classes from the existing Reports export buttons (`Reports.jsx` around line 460). Use `components/ui/Select.jsx`, never a raw `<select>`.

### Setting up the test group (S3)

Read `.claude/rules/test-accounts.md` first.

1. Create the group with `cd mern_vb_backend && node scripts/createThrowawayTestUser.js --group "ZZZ_TEST Report Downloads" --role admin --template grocery_chilimba`. This runs against the Atlas dev DB from the local `.env`. Check the Clerk key is `sk_test_` first (see memory: local Clerk key check).
   If the output says `fallback, not seeded`, the template isn't in Atlas. Run `node scripts/seedGroupTemplates.js` and create the group again.
2. The script does **not** seed the "Interest Top-Up" type or the quota amount, so set them up:
   - set `interestObligationAmount` (e.g. 1050) with `PUT /api/group-settings`, where it is on the whitelist, or with a one-off update against Atlas for that group only;
   - in **Settings → Contribution Types**, add "Interest Top-Up" with *counts toward interest obligation* ticked;
   - on "Admin Fee" (or a new "Membership Fee" type), set a per-member target, e.g. 250.
3. Add 3 members. Add:
   - a revolving loan with one interest payment, and one payment that is then reversed;
   - a few Interest Top-Up contributions, one of them reversed;
   - partial and full Membership Fee payments, and one member who pays nothing.
   Run Month-End Interest so the revolving loan has interest to pay.
4. Sign in through `/sign-in` with OTP `424242`. Download every report as both PDF and Excel. Open them, and check each member subtotal against the on-screen Interest Obligation and liability tables.
5. Clean up with `--delete <clerkUserId> --groupId <id>`.

## Out of scope

- Past cycles. These reports cover the current cycle only, like the on-screen tables. A cycle picker can come later if Simon asks.
- Changing the Interest Obligation on-screen table. It stays as it is.
- Any backend PDF route. That is forbidden by CLAUDE.md.

## Open check before building

- **Treasurer Top-Up type (William's check, not a build blocker).** Grace's group has a "Treasurer Top-Up" type next to "Interest Top-Up". Production Mongo can only be reached with `docker exec` on the server, so the implementer can't check this. William checks whether that type has `countsTowardInterestObligation` set. If it is set, it shows up in Report 1. That is correct, because it credits the quota, but Simon should know. The code doesn't change either way, because Report 1 filters on the flag.

## Sessions

| # | Work | Model |
|---|---|---|
| S1 | `interestPaymentLines()` plus the endpoint, the route (before dynamic routes) and backend tests, including the reconciliation test | Sonnet |
| S2 | `export.js` helpers with unit tests; Reports page buttons for Reports 1 and 2; Contributions page export for Report 3 | Sonnet |
| S3 | Headless check with a `ZZZ_TEST` group (see "Setting up the test group" above). Confirm each report's subtotals equal the on-screen figures. Open both PDF and Excel. Run Verification Loop steps 1, 3 and 4. Step 2, the financial audit, is not needed because none of its trigger files change. Clean up the test group | Sonnet |

S1 and S2 can run in parallel. They touch different files. S2 can mock the endpoint until S1 lands. A grocery_chilimba group lends on revolving loans only. The scheduled-loan path is covered by the S1 unit tests, so S3 doesn't need a scheduled loan.

### Hand-off: stop before commit

**Work on a branch `feature/report-downloads`, not `main`. Do not commit to main, push, or reply to the ticket.** A push to `main` is a production deploy, and Opus reviews the work before anything is committed or pushed. When the build is finished, add a `## Build results` section at the end of this file with:

- every file changed;
- test counts, backend and frontend, before and after;
- the result of the console.log sweep;
- what S3 checked by hand, with the figures compared;
- anything you deviated from in this plan, and why;
- anything left unverified.

## Acceptance

- [x] Three reports download as both PDF and Excel. Each one lists items by member, with member subtotals and a grand total.
- [x] Report 1 subtotals equal `creditedFromContributions`. Report 2 subtotals equal `creditedFromLoans`. Report 3 subtotals equal liability `paid`.
- [x] Reversed contributions and reversed loan payments appear in no report.
- [x] Members with nothing paid appear in the Membership Fee export.
- [x] Members (non-officers) cannot reach the new endpoint (403), and the buttons are hidden for them.
- [x] Backend and frontend tests pass. The console.log sweep is clean.

## Build results

**Branch:** `feature/report-downloads` (nothing committed or pushed). S1 and S2 built inline. S3 run 2026-11-09, partly (see below).

**Files changed**
- `mern_vb_backend/controllers/interestObligationController.js`: `interestPaymentLines()` (exported) and `getLoanInterestLines` handler.
- `mern_vb_backend/routes/reports.js`: `GET /interest-obligation/loan-interest`, officer-only, next to the other interest routes.
- `mern_vb_backend/tests/interestObligationController.test.js`: 3 reconciliation tests.
- `mern-vb-frontend/src/lib/export.js`: `buildGroupedReportRows`, `groupLinesByMember`, `reportFilename`, `exportGroupedReport`, `formatReportDate`.
- `mern-vb-frontend/src/lib/reportDownloads.js` (new): builders for the three reports.
- `mern-vb-frontend/src/pages/Reports.jsx`: Excel/PDF buttons for Interest Top-Up, Loan Interest Repaid, and each liability type.
- `mern-vb-frontend/src/pages/Contributions.jsx`: Excel/PDF buttons beside the type filter (officers, type selected).
- `mern-vb-frontend/src/__tests__/groupedReportExport.test.js` (new): 5 tests.

**Tests:** backend 317 → 320 (all 29 suites pass). Frontend 58 → 63 (13 suites pass). `pnpm build` succeeds. The first full backend run had `adminBilling.test.js` fail at Mongo memory-server start-up; it passes alone on a clean tree and in a full re-run, so it's a parallel-load flake.

**console.log sweep:** one hit, `utils/assertReplicaSet.js:32`. It already existed and I didn't touch it.

**Deviations**
- `Reports.jsx` buttons fetch `GET /contributions` on click rather than on page load.
- Report 3 on the Reports page uses the liability entry directly. On the Contributions page it matches the type id against `liability.contributionTypeId`.
- The Excel file has a single `Report` sheet. Subtotal and grand-total labels go in the first column.

**Unverified (S3 not done)**
- No headless run with a `ZZZ_TEST` group, so no PDF or Excel was opened and no subtotal was compared with the on-screen figures. The Playwright MCP failed to connect this session, and S3 writes to Atlas.
- The 403 for non-officers on the new endpoint is by middleware chain only; there's no HTTP test.
- Whether the liability `contributionTypeId` matches `contributionTypeId._id` in the string comparison is untested against real data.
- `pnpm lint` has 351 existing errors (config issues: `global`, `process`). I didn't triage them.

### S3 results (2026-11-09)

Group `ZZZ_TEST Report Downloads` (Atlas dev, Clerk dev instance), seeded by a one-off script: quota K1,050; Interest Top-Up type; Membership Fee type with target K250; members Ann, Ben, Cy (plus the admin); Ann's revolving loan with interest payments K300, K220 (reversed) and K150; Ben's K999 top-up cancelled. Group deleted afterwards (19 documents), servers stopped.

**Method change:** the built-in browser never loaded Clerk's JS, so `/sign-in` could not render and no UI click-through was done. I minted a Clerk session for the throwaway user, called the real API on localhost:5000, and ran the real `reportDownloads.js`/`export.js` code (bundled with esbuild) to write all six files. I read the `.xlsx` files with xlsx and the PDFs with PyMuPDF, and rendered the membership PDF to an image.

| Report | Member subtotal | On-screen / API figure | Match |
|---|---|---|---|
| Interest Top-Up | Ann K500, Ben K500, total K1,000 | `creditedFromContributions` Ann 500, Ben 500 | yes |
| Loan Interest Repaid | Ann K450 (300 + 150), total K450 | `creditedFromLoans` Ann 450 | yes |
| Membership Fee | Ann paid 250, Ben 100, Cy 0, admin 0; grand total paid K350 / target K1,000 / outstanding K650 | liability `paid` / `target` / `outstanding` per member | yes |

- The reversed K220 interest payment and the cancelled K999 top-up appear in no report.
- Cy and the admin, who paid nothing, appear in the Membership Fee export with K0.
- Excel money cells are numbers; PDF shows `K1,234`. PDF layout looked fine.
- The liability `contributionTypeId` is a string equal to the contribution's `contributionTypeId._id`, so the type match works on real data.

**Still unverified:** the Reports-page and Contributions-page buttons were not clicked in a browser (blob download in the pane, button placement, officer-only hiding); the 403 for a non-officer on `/loan-interest` was not exercised over HTTP; no real browser PDF/Excel download (only the same code run in Node). Verification Loop steps 1, 3 and 4 were done earlier (tests, console.log sweep); step 4 (no hardcoded financial values) needs only a glance at the diff, since nothing in it uses a rate or limit.

### S3 browser walkthrough (2026-11-09, supersedes "Still unverified" above)

Run in the built-in browser against a fresh `ZZZ_TEST` group, signed in through the real `/sign-in` form (OTP 424242). The group and both test Clerk users were deleted afterwards.

**Defects found and fixed**
1. **PDF downloads threw `doc.autoTable is not a function`** in the browser. jspdf-autotable v5 no longer attaches to jsPDF, so `export.js` now calls `autoTable(doc, …)`. My earlier Node check had masked this by calling `applyPlugin`. Lines ~27, 54 and 75 of `export.js` (the older `exportLoansToPDF`, `exportSavingsToPDF`, `exportToPDF`) have the same latent bug and are **not touched**; flag for a separate fix.
2. **Multipage PDF layout:** subtotal labels wrapped in the narrow Date column and a subtotal row could split across a page, leaving an orphan label. Subtotal and grand-total labels now span the columns before the money column, and `rowPageBreak: 'avoid'` is set. Checked with synthetic data: 30 members gave 6, 2 and 5 pages, with header rows repeated and no split rows.
3. **UI_SPEC §6.7:** the new buttons were `px-5 py-2 text-sm`. They now use the ghost-button spec (`px-6 py-3`, body size, weight 500, full-pill, hover page background) and the same labelled two-button grid as the existing export sections, with "Export Excel" / "Download PDF" wording, on both Reports and Contributions.

**Verified in the browser (real clicks)**
- Reports page: Interest Top-Up, Loan Interest Repaid and Membership Fee, each as Excel and PDF (six downloads). The `.xlsx` files are byte-identical (SHA-256) to the Node-built files I had already read back; PDF text carries the expected subtotals and totals.
- Contributions page: Membership Fee and Interest Top-Up filters, Excel and PDF. The Membership Fee Excel is byte-identical to the Reports-page one. Interest Top-Up excludes the cancelled K999.
- No export buttons with "All types" selected.
- Member account: no export buttons on Contributions with a type selected; Reports page shows none of the new sections; `GET /reports/interest-obligation/loan-interest` returns 403 `Forbidden: insufficient permissions`.

**Observations, not changed**
- Filenames differ by route: Reports page gives `interest-topup_…`, Contributions page gives `interest-top-up_…` (slug of the type name).
- Contributions-page type filter lists "Admin Fee" and "Social Fund" as exportable types, as designed.

**Tests/build after the fixes:** frontend 63 pass, `pnpm build` succeeds.

### Download-bug fix pass (2026-11-09)

Every download button on the Reports page was clicked in the built-in browser against a fresh `ZZZ_TEST` group (now deleted) seeded with loans, savings and transactions as well as the new report data. 12 of 12 downloads produce a valid file.

**Fixed**
- `src/lib/export.js`: `exportLoansToPDF`, `exportSavingsToPDF` and the generic `exportToPDF` called `doc.autoTable(...)`, which jspdf-autotable v5 no longer provides. They now call `autoTable(doc, …)`. Nothing in the app currently imports them, so this is a latent fix. Guard tests added in `src/__tests__/exportPdfs.test.js` (a jsPDF mock without an `autoTable` method).
- `src/pages/Reports.jsx`: the Loans and Savings "Export Excel" buttons saved the backend's CSV text under an `.xlsx` name (Excel warns about the format/extension mismatch). `downloadExcelReport` now converts the CSV into a real workbook with SheetJS, keeping dates exactly as the backend wrote them and storing plain numbers as numbers. Transactions was saved as `.csv`; its filename is now `transactions_report.xlsx` so all three match. Backend export routes are unchanged.

**Results (browser clicks)**
- Loans, Savings, Transactions: Excel is a real `.xlsx` (PK signature) with the expected rows; PDF has a `%PDF` signature (9,160 / 7,221 / 6,586 bytes).
- The six new-report downloads still match the earlier SHA-256 comparisons (Excel) and PDF text.

**Not checked:** the text inside the three legacy PDFs (only that they are valid PDFs of plausible size); "Generate & View Report" modals (not downloads); the empty-data case for the legacy exports.

Tests: frontend 67 pass (was 63); `pnpm build` passes; console.log sweep unchanged (one pre-existing hit in `utils/assertReplicaSet.js`).

## Review, deploy and close-out (2026-11-09, Opus)

**Status: shipped.** On `main` as `ce5e704` (feature) and `79882dc` (test fix), deployed 15:08 UTC. The ticket was answered by William.

**Review findings**
- **Fixed:** the Loans/Savings/Transactions CSV-to-xlsx converter turned every all-digit string into a number, so a phone-number username like `0974797657` would lose its leading zero. The regex now leaves values with a leading zero as text.
- **Fixed:** `tests/adminBilling.test.js` timed out starting `MongoMemoryReplSet` in a full parallel run (16 failures, also on clean `main`). It now has `jest.setTimeout(120000)`, like the other replica-set suites. Backend 320/320 and frontend 67/67 pass.
- Nothing else changed. The backend lines reconcile with `interestPaidOnLoan` by test, and the officer gating and route order are correct.

**Open check resolved:** in production, Grace's group's "Treasurer Top-Up" has `countsTowardInterestObligation: false`, so it does not appear in Report 1.

**Deploy incident (not caused by this change):** after the deploy, the web app and API returned 502 for about 3 hours.
- **Cause:** Docker restarted on 2026-11-01. Coolify's Traefik proxy, running since 2026-10-20, stayed attached to the old `/var/run/docker.sock`, so it could not discover any container created after that. The new Chama360 containers were healthy but had no routes. Apps that hadn't been redeployed kept their old routes.
- **Fix:** `docker restart coolify-proxy`, with William's approval.
- **Checks:** no stuck Lipila payments.
- **Runbook rule:** after any Docker daemon restart, restart the Coolify proxy.

**Left for William:** download one report in production as a smoke test.
