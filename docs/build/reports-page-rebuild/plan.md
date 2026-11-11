# Build: reports-page-rebuild

**Goal:** Rebuild `/reports` so that:
- every report looks the same and its Excel/PDF buttons are easy to see;
- "View" opens a full page that works at 375px and on desktop;
- the Loans report shows the true balance and the interest paid to date for every loan.

That last point fixes Simon Peter's ticket: his revolving loans show the original amount instead of the balance, and they are missing from downloads. The same build also cleans up the Savings and Transactions reports.

**Repo:** /Users/williammweemba/Dev_Projects/mern_vb_app · **Branch:** build/reports-page-rebuild · **Base:** main at approval (81a04f2 on 2026-11-11)
**Status:** done (G1, G2 and the live check passed 2026-11-11)

> **Orchestrator note:** this plan was written with the code already read (Opus, 2026-11-11).
> Phase 0 will find it. Skip Phase 1's Explore pass, review the plan, and go straight to
> Checkpoint A. Everything a subagent needs is in §Context and its own unit section.

---

## Context

### Simon's ticket (Grocery Savings Group, `grocery_chilimba` template, revolving loans)

William transcribed this from Simon's voice note on 2026-11-11:
1. "The loan balance on the report and the balance on the loan card don't match." Example: Maluba Siakapa's loan card shows **Outstanding K2,600** (borrowed K3,500 on 30/06/2026, paid K900 principal on 05/11/2026, interest K0 owed). The Loans "Generate & View" report shows **K3,500**.
2. He records the interest part of each repayment separately. This already works: `ManagePaymentModal` has an "Allocate to interest" field, and the ledger records `interest_payment` and `principal_payment` entries. He wants the **report** to show, per loan, the total interest paid to date (all payments, not the last one) and the current balance.

### Root cause (verified in code)

Revolving loans keep their balance in `principalBalance`, `interestOutstanding` and `entries[]`. Their `installments` array is empty. Every loans report reads installments only:

| Path | File | What happens to a revolving loan |
|---|---|---|
| Generate & View | `controllers/enhancedReportsController.js` `generateLoansReportData` (≈line 104) | The no-installments fallback shows `LoanAmount` and `Total` = `loan.amount` (the original K3,500), with Principal and Interest set to 0 and Month set to "N/A" |
| Export Excel | `controllers/loanController.js` `exportLoansReport` (≈line 576), via `GET /loans/export` | `loan.installments.forEach` produces **no rows**, so the loan is missing |
| Download PDF | `mern-vb-frontend/src/pages/Reports.jsx` `generateLoansPDF` (≈line 73), via `GET /loans` | Same, **no rows** |

There's a second problem: View, Excel and PDF each fetch their data from a different place, so they can disagree. This build makes each report's View, Excel and PDF use **one backend builder**.

### Other defects found while reading (fix them in this build)

- **Historical cycle query is wrong.** In `enhancedReportsController.generateEnhancedReport`, the `historical && cycleNumber` branch uses `$or: [{cycleNumber: N}, {archived: true}, {cycleNumber exists}]`. That returns **every archived record from every cycle**, whatever N is. Cycle close (`controllers/cycleController.js` `archiveCurrentCycleData`, line 182) stamps `{ cycleNumber, cycleEndDate, archived: true }`, so the correct filter is `{ ...req.groupScope, archived: true, cycleNumber: N }`.
- **Wrong tenant scope variable.** The controller builds its queries from `req.groupId` instead of `{ ...req.groupScope }` (CLAUDE.md non-negotiable: tenant scope must fail closed). `resolveGroup` sets both, but use `groupScope`.
- **Cancelled savings are counted.** `generateSavingsReportData` doesn't filter `cancelled` (`Saving` has `cancelled`, `cancelledAt`, `cancelledBy`, `cancelReason`). Exclude `cancelled: true`.
- **Username column is always blank.** `GroupMember` has `name`, not `username` (see the `.claude/rules/frontend.md` gotcha). Drop the column everywhere.
- **Transactions show raw type codes** (`loan_payment`, `fund_credit`) and can't be filtered by type.
- **Savings has no per-member totals.** It's one row per deposit only.

### UI problems (from William's and Simon's screenshots)

- Every report is a different shape: an orange Fines banner, inline tables for Interest Obligation and the contribution types, and three-button rows for Loans, Savings and Transactions.
- The Excel/PDF buttons are ghost pills sitting on the beige page background. Their border is nearly invisible. On the newer reports they sit **below** long tables, so Simon scrolled past them.
- `ReportModal` (in `Reports.jsx`) is fixed at `max-w-2xl` and shows 10 columns. You have to scroll sideways on mobile and inside the popup on desktop.

### Decisions agreed with William (2026-11-11). They constrain every unit.

1. **Layout is option A.** Every report is a **uniform card** on `/reports`: title, a one-line description or summary, then **View** (primary), **Excel** and **PDF** (ghost pills with icons). View opens a **full page** at `/reports/:key`. That page has a desktop table whose header stays in place and, below `md`, one card per member. No popups for report data.
2. **The Loans report has one row per loan**, for revolving and scheduled loans alike. The same columns appear in View, Excel and PDF.
3. **"Loan Interest Repaid" is folded into the Loans report.** It is removed from the Interest Obligation card. The Loans **Excel** gets a second sheet, "Payments", listing every interest and principal payment with its date. The PDF shows the summary only.
4. **Period: cycle picker.** Current cycle by default, with past cycles selectable. There's no month-end mode.
5. **Visibility doesn't change.** Members keep group-wide access to Loans, Savings and Transactions; that transparency is deliberate (see the comment at the top of `generateEnhancedReport`). Interest Obligation and contribution-liability stay officer-only, as they are today (`requireRole` on their routes). Don't change any route's roles.
6. **Savings and Transactions cleanup is in scope** (the per-member savings summary, type labels and filter, Username removed).

### Defaults chosen by Opus (William can override at Checkpoint A)

- Loans and Savings PDFs print **landscape**. Transactions prints portrait.
- The cycle picker sits **at the top of the report page** using `components/ui/Select.jsx`. It is stored in the URL (`?cycle=current` or `?cycle=<n>`) so a refresh keeps it. `ReportSelectionModal.jsx` is deleted.
- Excel/PDF on an **index card** always downloads the **current cycle**. Excel/PDF on a **report page** downloads exactly what's on screen (selected cycle and filter).
- Fines keeps its existing `FinesModal` (it's a management screen with void, edit and delete, not just a report). The Fines card is uniform but has **View only**, with no downloads. Fines downloads go in the parking lot.
- `GET /loans/export`, `/savings/export`, `/transactions/export`, `/loans/export/pdf` and `/reports/interest-obligation/loan-interest` stay on the backend, untouched, but the frontend stops calling them. Add a `docs/PARKING_LOT.md` line to retire them later.

### Stack and conventions

- Backend `mern_vb_backend/`: Node, Express 5, Mongoose 8, **CommonJS**, Jest + Supertest. For new controller tests, copy the mock/setup header of `tests/interestObligationController.test.js` (Clerk + `resolveGroup` mocks, in-memory Mongo). If a test writes in a session, use `MongoMemoryReplSet` like `tests/revolvingPaymentReversal.test.js`.
- Frontend `mern-vb-frontend/`: React 19, Vite 7, Tailwind 4 tokens, **ES modules**, Jest + Testing Library (`src/__tests__/`). Icons come from `lucide-react` (already a dependency).
- **`UI_SPEC.md` is mandatory.** Read it before writing JSX and re-read it against the diff before marking a unit done. The relevant sections:
  - §5: no shadows; cards are `bg-surface-card` on the page background, with no border needed.
  - §6.4: stat cards.
  - §6.6: desktop table.
  - §6.7 and §11.2: primary and ghost buttons.
  - §6.8: inputs. Use `components/ui/Select.jsx`, never a raw `<select>`.
  - §6.9: empty state.
  - §8.2 and §8.3: mobile under 768px, tap targets at least 44px.
  - §9.7: Reports, which calls for a period selector, summary stat cards, and "Export buttons (PDF / Excel), ghost pill buttons with icons".
- **Why the buttons were invisible, and the spec-compliant fix:** a ghost pill's 1.5px `--color-border-default` border disappears on the beige `--color-bg-page`. Put every button group **inside a white `bg-surface-card` card**, give the ghost pills a leading icon (`FileSpreadsheet` for Excel, `FileText` for PDF, 18px), and label them "Excel" and "PDF". Put them **in the card header**, never below a table.
- Money comes from the ledger and the stored fields, never hardcoded. No rates are needed in any builder.
- No `console.log`. Use try/catch with proper status codes. Use async/await.
- Express 5 route order: static before dynamic.
- Commits are conventional (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`) with **no Co-Authored-By line** (William's standing rule).
- **Auto Deploy is ON: pushing `main` is a production deploy.** Never push from this build. Rollout is a separate step (see below).

### Commands

```bash
cd mern_vb_backend && pnpm test                     # all backend tests
cd mern_vb_backend && pnpm test -- <pattern>        # one file
cd mern-vb-frontend && pnpm test && pnpm build && pnpm lint
grep -r "console.log" mern_vb_backend/controllers mern_vb_backend/utils mern_vb_backend/routes mern-vb-frontend/src
```

No financial audit is needed. This build is **read-only on money**: no writes to Loan, Saving, Transaction or BankBalance, and none of `loanCalculator.js`, `paymentController.js`, `bankBalanceController.js` or `loanController.js` is changed. If a unit finds it must change one of these, **stop and report**.

---

## Units

| ID | Title | Model | Risk | Depends on | Owns (files) | Status |
|---|---|---|---|---|---|---|
| U1 | Report builders (pure) | sonnet | high | — | `utils/reportBuilders.js` (new), `tests/reportBuilders.test.js` (new) | done |
| U2 | Enhanced report endpoint | sonnet | medium | U1 | `controllers/enhancedReportsController.js`, `tests/enhancedReports.test.js` (new) | done |
| U3 | Frontend export helper | sonnet | low | — | `mern-vb-frontend/src/lib/export.js`, `mern-vb-frontend/src/lib/reportDefinitions.js` (new), `mern-vb-frontend/src/__tests__/exportPdfs.test.js`, `mern-vb-frontend/src/__tests__/reportDefinitions.test.js` (new) | done |
| U4 | Shared report UI components | sonnet | low | — | `mern-vb-frontend/src/components/reports/ReportCard.jsx`, `ResponsiveReportTable.jsx`, `CyclePicker.jsx` (all new), `mern-vb-frontend/src/__tests__/ResponsiveReportTable.test.js` (new) | done |
| U5 | Reports index page | sonnet | low | U3, U4 | `mern-vb-frontend/src/pages/Reports.jsx`, `mern-vb-frontend/src/lib/reportDownloads.js` | done |
| U6 | Report view pages and route | sonnet | medium | U2, U3, U4 | `mern-vb-frontend/src/pages/ReportView.jsx` (new), `mern-vb-frontend/src/App.jsx`; delete `mern-vb-frontend/src/components/ui/ReportSelectionModal.jsx` | done |
| U7 | Docs | haiku | low | U1–U6 | `CHANGELOG.md`, `docs/PARKING_LOT.md`, `.claude/rules/frontend.md` | done |

Order: U1 → U2 → G1. U3 and U4 can run alongside U1 and U2 because they touch no shared files. Then U5 → U6 → G2 → U7.
Estimate: 7 units × ~25 min ≈ 3 h plus gates and E2E. Likely 2 sessions.

All backend paths are relative to `mern_vb_backend/`.

### U1 — Report builders (pure)

- **Brief:** create `utils/reportBuilders.js` with pure functions (no DB, no `req`). Each takes plain loan, saving or transaction objects with `userId` populated as `{ _id, name }` and returns plain data. Export `round2` locally (`+Number(n).toFixed(2)`). **Import** `interestPaidOnLoan` from `controllers/interestObligationController.js` (already exported). Don't copy it; the Interest Obligation report and the Loans report must agree.

  **`buildLoanRow(loan)`** returns:
  ```
  { loanId, memberId, member, loanDate (ISO date), mode ('revolving'|'scheduled'),
    borrowed, capitalised, principalPaid, principalBalance,
    interestCharged, interestPaid, interestOwed, totalOutstanding,
    status ('Paid'|'Active') }
  ```
  - **Revolving** (`loan.accrualMode === 'revolving'`): sum `entries` **by type, including negative reversal entries**. A reversal is stored as a negated entry of the same type, so plain sums net to zero (`.claude/rules/payments-corrections.md`, revolving note 2).
    - `borrowed` = Σ `disbursement`. If there are no entries, fall back to `loan.amount`.
    - `capitalised` = Σ `capitalisation`.
    - `principalPaid` = Σ `principal_payment`.
    - `interestCharged` = Σ `accrual` + Σ `interest_charge`.
    - `interestPaid` = `interestPaidOnLoan(loan)`.
    - `principalBalance` = `loan.principalBalance`.
    - `interestOwed` = `loan.interestOutstanding`.
    - `totalOutstanding` = `principalBalance` + `interestOwed`.
  - **Scheduled:**
    - `borrowed` = `loan.amount`.
    - `capitalised` = 0.
    - For each installment, take the interest-first split, matching `interestPaidOnLoan`: `interestPart` = `paid ? interest : min(paidAmount, interest)`, and `principalPart` = `paid ? principal : max(0, paidAmount − interest)`.
    - `principalPaid` = Σ `principalPart`.
    - `interestPaid` = `interestPaidOnLoan(loan)`.
    - `interestCharged` = Σ `installment.interest`.
    - `principalBalance` = `borrowed − principalPaid`.
    - `interestOwed` = `interestCharged − interestPaid`.
    - `totalOutstanding` = `principalBalance` + `interestOwed`.
    - Penalties are **excluded** (fines are their own report). Say so in a code comment.
  - `status` = `loan.fullyPaid ? 'Paid' : 'Active'`.
  - round2 every money value.

  **`buildLoanPaymentLines(loan)`** returns one line per payment: `{ date, memberId, member, interest, principal, total, note }`.
  - **Revolving:** a payment is the set of entries with the **identical `date`** (`.claude/rules/payments-corrections.md`, revolving note 3). Group `interest_payment` and `principal_payment` entries by `date.getTime()`. **Leave out** entries with `reversedAt` set and entries with `reversalOf` set, the same rule as `interestPaymentLines` (so a reversed payment and its reversal both disappear). `note` is `'In-month interest charged'` when an `interest_charge` entry shares that date, otherwise `''`.
  - **Scheduled:** one line per installment with `principalPart + interestPart > 0`: `date` = `paymentDate`, note `Installment <month>`.

  **`buildLoansReport(loans)`** returns:
  ```
  { rows: buildLoanRow[] sorted by member then loanDate,
    lines: all payment lines sorted by member then date,
    summary: { loanCount, borrowed, principalBalance, interestPaid, totalOutstanding },
    hasCapitalised: rows.some(r => r.capitalised > 0) }
  ```

  **`buildSavingsReport(savings)`**: drop `cancelled === true` first. Then:
  - `rows`: one per member, `{ memberId, member, deposits (count), totalSaved, interestEarned, fines }`, sorted by member.
  - `lines`: one per deposit, `{ date (s.date || s.createdAt), memberId, member, month, amount, fine, interestEarned }`, sorted by member then date.
  - `summary`: `{ memberCount, totalSaved, interestEarned, fines }`.

  **`TRANSACTION_TYPE_LABELS`**, exported, covering every enum value in `models/Transaction.js`:
  ```
  loan: 'Loan disbursed', saving: 'Saving', fine: 'Fine', payment: 'Payment',
  loan_payment: 'Loan repayment', payout: 'Payout', cycle_reset: 'Cycle reset',
  contribution: 'Contribution', social_fund_credit: 'Social fund in',
  social_fund_debit: 'Social fund out', fund_credit: 'Fund in', fund_debit: 'Fund out'
  ```
  Unknown types fall back to the raw code.

  **`buildTransactionsReport(transactions, { type } = {})`**:
  - `rows`: `{ date, memberId, member, type, typeLabel, amount, note }`, newest first, filtered to `type` when given.
  - `summary`: `{ count, net: Σ amount }`.
  - `types`: the distinct types present **before** filtering, each as `{ value, label }`, so the UI can build the filter.

- **Tests, `tests/reportBuilders.test.js`.** Build revolving fixtures **with the real strategy** (`utils/strategies/loanAccrual/revolvingMonthly.js`: `onDisburse`, `accrue`, `applyPayment`, `reversePayment`) on a plain object, not hand-written entries, so the ledger shape is real. Read the top of `revolvingMonthly.js` and `tests/strategies/revolvingMonthly.test.js` for how to call them. Cases:
  1. **Simon's Maluba case.** Disburse 3500. Accrue 350 and pay 350 interest, three times. Charge 350 in-month and pay it. Pay 900 principal. Expected: `borrowed 3500`, `principalPaid 900`, `principalBalance 2600`, `interestPaid 1400`, `interestOwed 0`, `totalOutstanding 2600`.
  2. Payment reversed with `reversePayment`: the totals equal the never-paid state, and the payment is absent from `lines`.
  3. Capitalisation (`accrue` with `capitalise: true` while interest is outstanding): `principalBalance === borrowed + capitalised − principalPaid` and `hasCapitalised === true`.
  4. Top-up (a second `onDisburse`): `borrowed` is the sum of both disbursements.
  5. Scheduled: one paid installment, one partial (`paidAmount` less than interest), one partial (`paidAmount` more than interest), one unpaid. Check `principalPaid`, `interestPaid`, `principalBalance` and `interestOwed` by hand.
  6. **Reconciliation:** for every fixture, Σ `lines.interest` per loan equals `row.interestPaid`, and Σ `lines.principal` equals `row.principalPaid`.
  7. Savings: a cancelled deposit is excluded from rows, lines and summary. Per-member totals are correct.
  8. Transactions: labels apply, the type filter works, and `types` lists types from before the filter.
- **Acceptance:** `cd mern_vb_backend && pnpm test -- reportBuilders` passes. `pnpm test` (full suite) passes.

### U2 — Enhanced report endpoint

- **Brief:** rework `controllers/enhancedReportsController.js` `generateEnhancedReport`.
  - **Scope:**
    - Current cycle: `{ ...req.groupScope, archived: { $ne: true } }`.
    - `historical` with `cycleNumber`: `{ ...req.groupScope, archived: true, cycleNumber: parseInt(cycleNumber, 10) }`. Return 400 if `cycleNumber` isn't a positive integer.
    - `historical` without `cycleNumber`: `{ ...req.groupScope, archived: true }`.
    - If `req.groupScope` is missing, return 403. This mirrors fail-closed scope.
  - **Loans:** `Loan.find(scope).populate('userId', 'name')`, then `buildLoansReport`.
  - **Savings:** `Saving.find(scope).populate('userId', 'name')`, then `buildSavingsReport`.
  - **Transactions:** `Transaction.find(scope).populate('userId', 'name').sort({ createdAt: -1 })`, then `buildTransactionsReport(list, { type: req.query.type })`. Validate `type` against `Object.keys(TRANSACTION_TYPE_LABELS)`; an unknown type returns 400.
  - **JSON response:**
    ```
    { reportType, cycleType, cycleNumber, reportTitle, rows, lines (loans and savings only),
      summary, hasCapitalised (loans only), types (transactions only) }
    ```
    Remove the old `data` and `recordCount` fields. The only consumer is `Reports.jsx`, which U5 and U6 replace.
  - **`format=csv`:** keep it working by CSV-ing `rows`.
  - Delete the old `generateLoansReportData`, `generateSavingsReportData` and `generateTransactionsReportData`.
  - Leave `getAvailableCyclesForReports` alone, but switch its two `groupId: req.groupId` queries to `...req.groupScope`.
  - Keep the "Deliberately open to every role" comment block exactly as it is (decision 5).
- **Tests, new `tests/enhancedReports.test.js`.** Copy the header of `tests/interestObligationController.test.js`. Cases:
  - Seed one revolving loan through the strategy (as in U1 case 1) and one scheduled loan. `GET /api/reports/enhanced?reportType=loans&cycleType=current` returns the expected `rows[].principalBalance` and `interestPaid`.
  - An archived loan with `cycleNumber: 1` and another with `cycleNumber: 2`. `cycleType=historical&cycleNumber=1` returns only the cycle-1 loan (a regression test for the `$or` bug).
  - Another group's data never appears.
  - A member-role request returns 200 (visibility unchanged).
  - `reportType=transactions&type=bogus` returns 400.
  - `reportType=savings` excludes a cancelled saving.
- **Acceptance:** `pnpm test -- enhancedReports` passes. The full backend suite passes, and `reportController.test.js` still passes.

### U3 — Frontend export helper

- **Brief:**
  1. In `src/lib/export.js`, add **`exportTableReport({ title, groupName, subtitle, sheets, format, report, orientation = 'portrait' })`**:
     - `sheets` is `[{ name, columns: [{ key, label, money? }], rows: [{...}], totals?: {[key]: value} }]`.
     - **Excel:** one worksheet per sheet, named `name`. Money values stay **numbers**. If `totals` is given, append a row whose first column reads `Total` with the totals. Filename via the existing `reportFilename(report, groupName, 'xlsx')`.
     - **PDF:** `new jsPDF({ orientation })`. Render **only `sheets[0]`**, with a header block like `exportGroupedReport` (group name, title, `subtitle | Generated <date>`). Use `autoTable(doc, …)` (never `doc.autoTable`; see the existing test). Format money as `K1,234` and right-align it. Totals go in a bold last row. Reuse `formatMoney` and `formatReportDate`. Keep `headStyles.fillColor` consistent with `exportGroupedReport` (`[76, 175, 80]`).
     - Don't change `exportGroupedReport`. The Interest Top-Up and contribution-type downloads still use it.
     - Delete `exportLoansToPDF`, `exportSavingsToPDF` and `exportToPDF` **only if** a grep shows no callers besides `exportPdfs.test.js`; update that test to match.
  2. Create **`src/lib/reportDefinitions.js`**: pure, with no React and no axios. It is the single source of column definitions. It exports `REPORTS`, keyed `loans | savings | transactions`, each with:
     - `title`, `description` (one line, for the index card);
     - `endpointType` (the `reportType` the backend expects);
     - `columns` (main table: `{ key, label, money?, mobilePrimary?, hideOnMobile? }`);
     - `lineColumns` (second sheet, loans and savings);
     - `orientation`;
     - `summaryStats(summary)` returning `[{ label, value }]` for the stat cards.

     Columns:
     - **Loans:** Member, Loan date, Borrowed, Capitalised (include only when `hasCapitalised`; expose a `columnsFor(data)` helper), Principal paid, Principal balance, Interest paid, Interest owed, Total outstanding, Status. Lines: Date, Member, Interest, Principal, Total, Note. Stats: Loans, Borrowed, Principal balance, Interest paid, Total outstanding.
     - **Savings:** Member, Deposits, Total saved, Interest earned, Fines. Lines: Date, Member, Month, Amount, Fine, Interest earned. Stats: Members, Total saved, Interest earned, Fines.
     - **Transactions:** Date, Member, Type (`typeLabel`), Amount, Note. No lines. Stats: Transactions, Net amount. Orientation portrait.

     Also export **`downloadReport(key, data, { groupName, format, cycleLabel })`**. It calls `exportTableReport` with sheet 1 = rows (with totals for money columns) and sheet 2 = lines where defined. Sheet names: "Loans"/"Payments", "Savings"/"Deposits", "Transactions". Subtitle = `cycleLabel`. `report` slug = the key.
- **Tests:**
  - Extend `exportPdfs.test.js`: `exportTableReport` PDF calls `autoTable` once with landscape when asked, and Excel appends **two** sheets for a two-sheet call.
  - New `reportDefinitions.test.js`: `columnsFor` includes Capitalised only when `hasCapitalised`, and `downloadReport('loans', …)` produces a "Payments" sheet.
- **Acceptance:** `cd mern-vb-frontend && pnpm test && pnpm lint` pass.

### U4 — Shared report UI components

Read UI_SPEC §5, §6.4, §6.6, §6.7, §6.9, §8.2, §8.3, §9.7 and §11.2 first.

- **Brief:** create `src/components/reports/`:
  1. **`ReportCard.jsx`**. Props: `{ title, description, summary?, onView?, viewLabel = 'View', onExcel?, onPdf?, busy? }`.
     - Container `bg-surface-card rounded-lg p-4` (no border, no shadow).
     - Title `text-base font-semibold text-text-primary`. Description `text-sm text-text-secondary`. Optional `summary` line `text-sm font-semibold`, coloured by the caller.
     - Action row **under the title block, inside the card**. Use `flex flex-wrap gap-2`. On mobile, View goes full-width on its own row (`w-full sm:w-auto`) with Excel and PDF side by side below it (`flex-1 sm:flex-none`).
     - View uses the §11.2 primary button classes. Excel and PDF use the §11.2 ghost classes plus `inline-flex items-center justify-center gap-2`, a lucide `FileSpreadsheet` or `FileText` icon at `size={18}` with `aria-hidden`, and the labels "Excel" and "PDF".
     - Every button is at least 44px tall (§8.3). Render a button only when its handler is given. While `busy === 'excel' | 'pdf'`, show "Preparing…" on that button and disable all three.
  2. **`ResponsiveReportTable.jsx`**. Props: `{ columns, rows, totals?, emptyText, rowKey }`.
     - **`md` and up:** a §6.6 table inside the card.
       - Headers use the uppercase label style, `sticky top-0 bg-surface-card`.
       - Rows have a bottom border; money cells are right-aligned and formatted `K1,234`.
       - A totals row goes at the bottom.
       - Wrap the table in `overflow-x-auto` as a safety net only. The page width (U6) should make sideways scrolling unnecessary at 1280px.
     - **Below `md`:** a stacked list. Each row is a block whose heading is the `mobilePrimary` column (Member), followed by label/value pairs for every other column without `hideOnMobile`, with money right-aligned. Totals come last as a block.
     - No horizontal scroll at 375px.
     - Empty: the §6.9 dashed empty state with `emptyText`.
  3. **`CyclePicker.jsx`**. Props: `{ value, onChange }`, where `value` is `'current'` or a number string. On mount it fetches `GET /reports/cycles` (response: `{ availableCycles: [{ cycleNumber, … }], currentCycle }`). It renders `components/ui/Select.jsx` with "Current cycle" plus "Cycle N" for each available cycle. If the fetch fails, it shows just "Current cycle"; it never throws. **Port nothing from `ReportSelectionModal`** (it has a `console.error`).
- **Tests:** `ResponsiveReportTable.test.js` renders both layouts (mock `window.matchMedia`, or assert that both the `md:` table and the mobile list are present with the correct visibility classes), money formatting, the totals row, and the empty state.
- **Acceptance:** `pnpm test && pnpm lint && pnpm build` pass.

### U5 — Reports index page

- **Brief:** rewrite `src/pages/Reports.jsx` as an index of `ReportCard`s:
  - **Layout:** `p-4 w-full max-w-5xl mx-auto`. Use the existing page title style. Cards go in `grid grid-cols-1 md:grid-cols-2 gap-3`.
  - **Order and content:**
    1. **Loans**: `REPORTS.loans`. View goes to `/reports/loans`. Excel/PDF fetch `GET /reports/enhanced?reportType=loans&cycleType=current&format=json`, then call `downloadReport`.
    2. **Savings**: same pattern.
    3. **Transactions**: same pattern.
    4. **Interest obligation** (officers only, and only when `target > 0`, as today). Description "Target K{target} per member this cycle". Summary `"{n} of {m} members short"`, in `text-status-overdue-text` when n > 0 and `text-status-paid-text` otherwise. View goes to `/reports/interest-obligation`. Excel/PDF = the existing **Interest Top-Up** download (`downloadInterestTopUp`, unchanged).
    5. **One card per contribution-liability type** (officers only, as today). Summary `"K{Σ outstanding} outstanding"`. View goes to `/reports/contribution/{contributionTypeId}`. Excel/PDF = the existing `downloadContributionType` (unchanged).
    6. **Fines and penalties** (every role). Description as today (officer and member wording). View opens the existing `FinesModal`, unchanged. No downloads.
  - **Delete from this file:** `ReportModal`, `downloadExcelReport`, `generateTransactionPDF`, `generateLoansPDF`, `generateSavingsPDF`, `exportConfigs`, `handleExport`, `handleCycleSelected`, the `ReportSelectionModal` import, and the "Loan Interest Repaid" buttons (decision 3).
  - **`src/lib/reportDownloads.js`:** delete `downloadLoanInterest` (nothing calls it any more). Keep the other two.
  - **Errors:** inline `text-status-overdue-text` message under the grid, as today. No `alert()`.
  - Load the interest-obligation and contribution-liability data once, as today. Don't fetch loans, savings or transactions on page load; static descriptions are fine.
- **Acceptance:**
  - `pnpm test && pnpm lint && pnpm build` pass.
  - A grep for `ReportModal|generateLoansPDF|downloadLoanInterest|loans/export` in `src/` returns nothing.

### U6 — Report view pages and route

- **Brief:**
  1. **`App.jsx`:** add `<Route path="/reports/:reportKey" …>` and `<Route path="/reports/contribution/:typeId" …>`, both inside the same `ProtectedRoute` + `Layout` wrapper as `/reports`. Put the more specific `contribution/:typeId` route **before** `:reportKey`.
  2. **`src/pages/ReportView.jsx`:** one page that handles:
     - **`loans`, `savings`, `transactions`:**
       - Read `?cycle` (default `current`) and, for transactions, `?type`.
       - Fetch `GET /reports/enhanced?reportType=…&cycleType=(current|historical)&cycleNumber=…&type=…&format=json`.
       - **Header:** a back link "← Reports" to `/reports`, the report title, and the subtitle (`reportTitle` from the response). On the right on desktop, or stacked below on mobile: `CyclePicker`, the Type filter for transactions (`Select` built from `types`, with "All types" first), and the Excel/PDF ghost buttons from `ReportCard`'s classes, which call `downloadReport` with the **currently loaded** data. Downloads sit **in the header, above the table**.
       - **Stat cards:** a row from `summaryStats`, using §6.4 standard stat cards in `grid grid-cols-2 md:grid-cols-4 gap-3`.
       - **Table:** `ResponsiveReportTable` inside a `bg-surface-card rounded-lg p-4` card. Loans use `columnsFor(data)`.
       - **Loans also show** a secondary card titled "Payments" with the `lines` table. It is collapsed by default behind a ghost "Show payments ({n})" button, so the balances stay at the top.
       - Changing the cycle or type updates the URL query and refetches.
     - **`interest-obligation`:** fetch `GET /reports/interest-obligation`. Show a stat for the target and a table of Member, Credited, Shortfall, where Shortfall is coloured as today. The header has Excel/PDF = the Interest Top-Up download. No cycle picker (the endpoint is current-cycle only).
     - **`contribution/:typeId`:** fetch `GET /reports/contribution-liability`, then pick the type by id (if it's missing, show the empty state with a back link). Show a stat for the target and a table of Member, Paid, Outstanding. The header has Excel/PDF = `downloadContributionType`.
     - **Unknown key:** an empty state "That report doesn't exist" with a link back.
     - **Page width:** `p-4 w-full max-w-6xl mx-auto`.
     - **Loading:** a simple "Loading…" text. **Error:** an inline `text-status-overdue-text` message.
     - A member-role user opening an officer-only page gets a 403 from the backend. Show "Only officers can view this report."
  3. **Delete** `src/components/ui/ReportSelectionModal.jsx` after confirming that a grep finds no other importers.
- **Acceptance:**
  - `pnpm test && pnpm lint && pnpm build` pass.
  - At a 375px width, no page in `/reports/*` scrolls horizontally. Check with the E2E flows or the dev-server preview.

### U7 — Docs

- **`CHANGELOG.md`:** new entry at the top. Bump the minor version above the current top entry (3.21.0 → 3.22.0). Summarise:
  - the Reports page rebuild (uniform cards, full-page views);
  - the Loans report showing true balances and interest paid for revolving loans (Simon's ticket);
  - the savings per-member summary;
  - transaction labels and filter;
  - the historical-cycle filter fix;
  - the removal of the Loan Interest Repaid download (now Loans Excel → Payments sheet).
- **`docs/PARKING_LOT.md`:**
  - retire the unused backend routes `/loans/export`, `/loans/export/pdf`, `/savings/export`, `/transactions/export`, `/reports/interest-obligation/loan-interest` (and their controller functions and tests) once nothing calls them;
  - Fines Excel/PDF download;
  - decide whether members should see the Interest Obligation and contribution-liability reports group-wide.
- **`.claude/rules/frontend.md`:** add a short "Reports" note:
  - every report is defined once in `lib/reportDefinitions.js`;
  - its View, Excel and PDF all read `GET /reports/enhanced`, built by `utils/reportBuilders.js`;
  - new reports must follow the same pattern, never a per-report fetch and export path;
  - report data never goes in a popup; use `/reports/:key`.

## Gates

| Gate | After | Opus reads | Check |
|---|---|---|---|
| G1 | U1–U2 | `utils/reportBuilders.js` in full; the `git diff` of `enhancedReportsController.js`; run `pnpm test` | Reversal entries net out and are excluded from lines. Scheduled interest-first split matches `interestPaidOnLoan`. Every query is spread from `req.groupScope`. The historical filter is exact. No route roles changed. |
| G2 | U3–U6 | Every frontend diff against UI_SPEC §5, §6.4, §6.6, §6.7, §6.8, §6.9, §8.3, §9.7 and §11.2 | Buttons sit inside white cards with icons, in headers, never below tables. No raw `<select>`. No shadows. Tap targets at least 44px. No `console.log`. No horizontal scroll at 375px. |

## E2E flows

The local stack is `pnpm start` at the repo root (backend :5000 against **dev Atlas**, plus the Vite frontend). **Before creating users, re-check that the backend `.env` `CLERK_SECRET_KEY` is `sk_test_` and `environment_type: development`** (via `GET https://api.clerk.com/v1/instance`; see memory "Local Clerk Key Check").

Seed a login:
`cd mern_vb_backend && node scripts/createThrowawayTestUser.js --group "ZZZ_TEST Reports Rebuild" --template grocery_chilimba`.
Sign in at `/sign-in` with the printed credentials and OTP **424242**.

**Clean up afterwards:** `--delete <clerkUserId> --groupId <id>`, then `node scripts/cleanupOrphanedRecords.js`.

Run every flow at **375px first**, then at desktop width.

1. **Simon's case.**
   - Add a member and a revolving loan of K3,500.
   - Run Month-End Interest, then record a K350 payment with K350 allocated to interest.
   - Record K900 with interest left blank. It goes to principal because K0 interest is owed.
   - Open `/reports`. The Loans card shows View, Excel and PDF inside a white card, with visible icons.
   - Tap View. The member's row shows Borrowed K3,500, Principal paid K900, Principal balance K2,600, Interest paid K350, Total outstanding K2,600. These match the Outstanding figure on the loan card on `/loans`.
   - There's no sideways scroll, and the member's name heads each mobile block.
2. **Downloads match the screen.**
   - On `/reports/loans`, tap Excel. The file has a "Loans" sheet with the same numbers and a "Payments" sheet with two lines (K350 interest and K900 principal).
   - Tap PDF. It's landscape, shows the summary table only, and ends with a totals row.
3. **Reversal.** Reverse the K900 payment on `/loans`, then reload `/reports/loans`. Principal balance is K3,500 and the K900 line is gone from Payments.
4. **Savings.** Record two savings for a member and reverse one. `/reports/savings` shows one deposit and the correct total. The Excel "Deposits" sheet has one line.
5. **Transactions.** `/reports/transactions` shows readable types ("Loan repayment"). Filter by "Loan repayment"; the URL has `?type=loan_payment` and only those rows show. Excel matches the filtered list.
6. **Interest obligation** (set `interestObligationAmount` > 0 in Settings first). The card shows "n of m members short". View opens the full page. Excel and PDF download the Interest Top-Up report. There are no Loan Interest Repaid buttons anywhere.
7. **Member role.** A member-role login sees the Loans, Savings, Transactions and Fines cards and can open the first three. They see no Interest obligation or contribution cards. Opening `/reports/interest-obligation` directly shows "Only officers can view this report."

Note any flow that couldn't run, and why.

## Rollout (post-build, new session; William decides each step)

1. Run the Verification Loop (CLAUDE.md): backend and frontend tests, the console.log sweep, and the hardcoded-values check. The financial audit isn't required (read-only on money), but run `node scripts/auditBankBalance.js --all` anyway as a smoke test.
2. William merges to `main` and pushes. **This is the production deploy.**
3. William checks `https://chama360.nxhub.online/reports/loans` against Maluba Siakapa's loan card in Grocery Savings Group (expected: balance K2,600).
4. The demo environment has Auto Deploy off: redeploy it by hand so `demo.chama360.nxhub.online` matches.
5. Tell Simon: View → Loans shows balances and interest paid to date, and Excel has every payment on the Payments sheet.

## Log

- 2026-11-11: Plan written (Opus) after reading `Reports.jsx`, `enhancedReportsController.js`, `loanController.exportLoansReport`, `interestObligationController.js`, `revolvingMonthly.js`, the `Loans`/`Savings`/`Transaction` models, `export.js`, `reportDownloads.js` and UI_SPEC. Decisions 1–6 confirmed by William in chat.
- 2026-11-11: Built by Sonnet in a separate session (commits fc989ef, 2ec8c46, merged locally as d6f08a9). No E2E evidence was left.
- 2026-11-11: Opus review. G1 PASS: reversals net out and are excluded from lines; the scheduled split matches `interestPaidOnLoan`; every query is spread from `req.groupScope`; the historical filter is exact; no route roles changed. G2 PASS against UI_SPEC (white cards, icon ghost pills in headers, `Select` used, no shadows, 44px targets). Two fixes by Opus: (1) the revolving `borrowed` now falls back to `loan.amount` when the ledger has no disbursement entry (it previously showed K0 for legacy or imported loans); (2) a failed download on the Interest Obligation or contribution pages no longer replaces the page with the error. Backend 335/335 tests and frontend 71/71 pass; build OK; changed files lint clean (`pnpm lint` has 401 problems, all pre-existing in untouched files); console.log sweep clean apart from the pre-existing `assertReplicaSet.js` startup line. Known minor issues left: the Shortfall/Outstanding cells are not coloured red/green on the full page; the desktop table's sticky header has no effect inside the `overflow-x-auto` wrapper.
- 2026-11-11: Sonnet ran E2E on dev; William downloaded the PDF and Excel himself.
- 2026-11-11: Opus live check on dev Atlas (throwaway group `ZZZ_TEST Reports Rebuild`, seeded through the revolving strategy). At 375px: the index cards show icon Excel/PDF; Loans shows Maluba Borrowed K3,500, Principal paid K900, Balance K2,600, Interest paid K1,400, Outstanding K2,600; Mwiza's reversed K500 nets out and is absent from Payments (5 lines); Savings excludes a cancelled K999; the Transactions `?type=loan_payment` filter and labels work; no horizontal scroll on any page. At 1280px: the tables fit their cards and the downloads sit in the header. Test user, group and data deleted; `cleanupOrphanedRecords.js` found no orphans. Cosmetic issues only: the Loan date wraps onto two lines on desktop; the fifth Loans stat card sits alone on its own row.
- 2026-11-11: Cosmetic fixes after the first push (20e1bc2). Date columns are `nowrap`. Stat cards: the desktop column count matches the card count (5 cards = one row at lg, 3+2 at md), and an odd last card spans the full row on mobile. Rechecked in the browser on a fresh throwaway group: at 1280px dates sit on one line and the 5 stats share one row; at 375px the cards fill 2+2 with Total outstanding full width, and there's no horizontal scroll. Test data deleted, no orphans. FE 71/71 tests, build OK, changed files lint clean.
